#!/usr/bin/env node
// scripts/manage.mjs — 跨平台生命周期管理器
//
// 用法：node scripts/manage.mjs <command> [options]
//
// 命令：
//   install    注册为后台服务并立即启动
//                Linux   systemd 用户服务（开机自启，会尝试启用 linger）
//                macOS   launchd 用户代理（登录后自启）
//                Windows 启动文件夹里的静默脚本（登录后自启）
//                没有 systemd 的 Linux（WSL / 容器）退化为后台进程，不会自启
//   uninstall  停止服务并取消注册（保留项目文件与数据）
//   start      启动服务
//   stop       停止服务
//   restart    重启服务
//   status     查看运行状态
//   update     更新到最新版本（git pull --ff-only，服务在运行则重启）
//   logs       查看最近日志
//   info       显示安装信息
//
// 选项：
//   --port N    端口（默认 8080；install 用过的端口会记在 logs/service.json）
//   --host IP   绑定地址（默认 0.0.0.0；install 用过的地址同样会被记住）
//
// 设计约束：
//   - 「启动成功」以端口真的能连上为准，不以命令退出码为准；失败时打印原因并返回非 0。
//   - 结束进程前先确认那个 PID 确实是本项目的 serve.mjs，PID 被别的进程复用时拒绝动手。
//   - 安装时若设置了 LNP_DATA_DIR，会写进服务定义，保证自启和手动启动读同一份数据。
//   - LNP_NO_SYSTEMD=1 可强制 Linux 使用后台进程模式。
//   - 文件末尾导出纯函数供 scripts/test/manage.test.mjs 单测；被 import 时不执行命令。

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { arch, homedir, platform, userInfo } from 'node:os';
import { createConnection } from 'node:net';
import { get as httpGet } from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OS = platform();
const ARCH = arch();
const IS_WIN = OS === 'win32';
const IS_MAC = OS === 'darwin';
const IS_LINUX = OS === 'linux';
const APP_NAME = 'local-navigation-page';
const APP_LABEL_ID = `com.${APP_NAME}`;
const APP_LABEL = 'Local Navigation Page';
const DEFAULT_PORT = 8080;
const DEFAULT_HOST = '0.0.0.0';
const MIN_NODE_MAJOR = 18;
const START_TIMEOUT_MS = 8000;
const STOP_TIMEOUT_MS = 5000;
const LAUNCH_DOMAIN = IS_MAC ? `gui/${process.getuid?.()}` : '';

function readVersion() {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
}

const VERSION = readVersion();

// 命令行参数写错时抛出，退出码 2，与「执行失败」区分开
class UsageError extends Error {}

const MANAGER_LABEL = {
  systemd: 'systemd 用户服务（开机自启）',
  launchd: 'launchd 用户代理（登录后自启）',
  windows: '启动文件夹脚本（登录后自启）',
  direct: '后台进程（当前环境没有 systemd，不会自启）',
};

// ================= 输出 =================
const COLORS = { green: 32, red: 31, yellow: 33, cyan: 36, dim: 2 };
const useColor = !process.env.NO_COLOR && (Boolean(process.env.FORCE_COLOR) || Boolean(process.stdout.isTTY));

function log(message = '', color) {
  const code = color && COLORS[color];
  console.log(useColor && code ? `\x1b[${code}m${message}\x1b[0m` : message);
}

// ================= 纯函数（可单测） =================
export function isValidPort(value) {
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

export function parseArgs(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const equals = arg.indexOf('=');
    const name = (equals === -1 ? arg : arg.slice(0, equals)).replace(/^--/, '');
    if (name !== 'port' && name !== 'host') throw new UsageError(`未知参数 ${arg}`);
    let value;
    if (equals === -1) {
      value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} 缺少参数值`);
      index += 1;
    } else value = arg.slice(equals + 1);
    flags[name] = value;
  }
  if (flags.port !== undefined && (!/^\d+$/.test(flags.port) || !isValidPort(Number(flags.port)))) {
    throw new UsageError(`端口无效：${flags.port}（应为 1–65535 的整数）`);
  }
  if (flags.port !== undefined) flags.port = Number(flags.port);
  if (flags.host !== undefined && !/^[\w.:-]+$/.test(flags.host)) throw new UsageError(`绑定地址无效：${flags.host}`);
  return flags;
}

// 优先级：命令行 > install 时保存的值 > 默认值
export function resolveConfig(argv, saved = {}) {
  const explicit = parseArgs(argv);
  const savedPort = isValidPort(saved?.port) ? saved.port : undefined;
  const savedHost = typeof saved?.host === 'string' && saved.host ? saved.host : undefined;
  return {
    port: explicit.port ?? savedPort ?? DEFAULT_PORT,
    host: explicit.host ?? savedHost ?? DEFAULT_HOST,
    explicit,
  };
}

// systemd 把 % 当说明符、把 $ 当环境变量展开，路径里出现这两个字符时必须双写
const escapeSystemd = value => String(value).replace(/[$%]/g, character => character + character);
const escapeXml = value => String(value).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));

export function buildSystemdUnit({ node, serve, port, host, dataDir, logs, root }) {
  const lines = [
    '[Unit]',
    `Description=${APP_LABEL}`,
    'After=network.target',
    '',
    '[Service]',
    'Type=simple',
    `ExecStart="${escapeSystemd(node)}" "${escapeSystemd(serve)}" ${port}`,
    `Environment=SERVE_HOST=${host}`,
  ];
  if (dataDir) lines.push(`Environment="LNP_DATA_DIR=${escapeSystemd(dataDir)}"`);
  lines.push(
    'Restart=on-failure',
    'RestartSec=3',
    `StandardOutput=append:${escapeSystemd(logs)}`,
    `StandardError=append:${escapeSystemd(logs)}`,
    `WorkingDirectory=${escapeSystemd(root)}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    ''
  );
  return lines.join('\n');
}

export function buildLaunchdPlist({ node, serve, port, host, dataDir, logs, root }) {
  const variables = [
    ['SERVE_HOST', host],
    ...(dataDir ? [['LNP_DATA_DIR', dataDir]] : []),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${escapeXml(APP_LABEL_ID)}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${escapeXml(node)}</string>
        <string>${escapeXml(serve)}</string>
        <string>${port}</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
${variables.map(([key, value]) => `        <key>${key}</key>\n        <string>${escapeXml(value)}</string>`).join('\n')}
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <dict>
        <key>SuccessfulExit</key>
        <false/>
    </dict>
    <key>StandardOutPath</key>
    <string>${escapeXml(logs)}</string>
    <key>StandardErrorPath</key>
    <string>${escapeXml(logs)}</string>
    <key>WorkingDirectory</key>
    <string>${escapeXml(root)}</string>
</dict>
</plist>
`;
}

export function buildWindowsVbs({ node, serve, port, host, dataDir, logs, root }) {
    const lines = [
        `' ${APP_LABEL} — 由 scripts/manage.mjs install 生成；删除本文件即可取消登录自启`,
        'Set WshShell = CreateObject("WScript.Shell")',
        `WshShell.CurrentDirectory = "${root}"`,
        `WshShell.Environment("PROCESS")("SERVE_HOST") = "${host}"`,
    ];
    if (dataDir) lines.push(`WshShell.Environment("PROCESS")("LNP_DATA_DIR") = "${dataDir}"`);
    // 以隐藏窗口启动，没有控制台可写：让服务把日志写进文件
    if (logs) lines.push(`WshShell.Environment("PROCESS")("LNP_LOG_FILE") = "${logs}"`);
    lines.push(`WshShell.Run """${node}"" ""${serve}"" ${port}", 0, False`, '');
    return lines.join('\r\n');
}

// WSH 把没有 BOM 的 .vbs 当作系统 ANSI 代码页读取，路径里的中文会变成乱码；
// 必须存成带 BOM 的 UTF-16LE。
export function encodeWindowsScript(text) {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
}

export function parseTasklistCsv(stdout, pid) {
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const cells = line.match(/"([^"]*)"/g);
    if (!cells || cells.length < 2) continue;
    if (cells[1].slice(1, -1) !== String(pid)) continue;
    return cells[0].slice(1, -1).toLowerCase();
  }
  return '';
}

// launchctl list 的输出：PID<TAB>Status<TAB>Label；未运行的已加载作业 PID 为 "-"
export function parseLaunchctlList(stdout, label) {
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const cells = line.trim().split(/\s+/);
    if (cells.length >= 3 && cells[2] === label) {
      const pid = Number(cells[0]);
      return { loaded: true, pid: Number.isInteger(pid) && pid > 0 ? pid : 0 };
    }
  }
  return { loaded: false, pid: 0 };
}

// systemd 单元 / launchd plist 里写死的端口（旧版本安装没有保存过配置时从这里读）
export function parseRegisteredPort(text, kind) {
  const pattern = kind === 'plist'
    ? /<string>\s*(\d+)\s*<\/string>\s*<\/array>/
    : /^ExecStart=.*\s(\d+)\s*$/m;
  const match = String(text || '').match(pattern);
  return match ? Number(match[1]) : undefined;
}

export function tailLines(text, count = 15) {
  return String(text || '').trimEnd().split(/\r?\n/).slice(-count).join('\n');
}

// ================= 路径与配置 =================
function servicePaths() {
  const runtime = {
    dir: join(ROOT, 'logs'),
    logs: join(ROOT, 'logs', 'service.log'),
    pid: join(ROOT, 'logs', 'service.pid'),
    state: join(ROOT, 'logs', 'service.json'),
  };
  if (OS === 'linux') {
    return { ...runtime, unit: join(homedir(), '.config', 'systemd', 'user', `${APP_NAME}.service`) };
  }
  if (IS_MAC) {
    return { ...runtime, plist: join(homedir(), 'Library', 'LaunchAgents', `${APP_LABEL_ID}.plist`) };
  }
  const startupDir = join(homedir(), 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  return { ...runtime, vbs: join(startupDir, `${APP_NAME}-start.vbs`) };
}

function readSavedConfig() {
  const { state } = servicePaths();
  if (!existsSync(state)) return {};
  try {
    const parsed = JSON.parse(readFileSync(state, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

function saveConfig(config) {
  const { dir, state } = servicePaths();
  mkdirSync(dir, { recursive: true });
  writeFileSync(state, JSON.stringify({ port: config.port, host: config.host, dataDir: config.dataDir || '' }, null, 2) + '\n');
}

function definition(config) {
  return {
    node: process.execPath,
    serve: join(ROOT, 'scripts', 'serve.mjs'),
    port: config.port,
    host: config.host,
    dataDir: config.dataDir,
    root: ROOT,
  };
}

function registrationFile() {
  const { unit, plist, vbs } = servicePaths();
  return OS === 'linux' ? unit : IS_MAC ? plist : vbs;
}

function isRegistered() {
  return existsSync(registrationFile());
}

function readRegisteredPort() {
  if (!isRegistered()) return undefined;
  try {
    return parseRegisteredPort(readFileSync(registrationFile(), 'utf8'), IS_MAC ? 'plist' : 'unit');
  } catch { return undefined; }
}

let systemdAvailable;
function serviceManager() {
  if (IS_LINUX) {
    if (systemdAvailable === undefined) {
      systemdAvailable = process.env.LNP_NO_SYSTEMD !== '1' && run('systemctl', ['--user', 'show-environment']).ok;
    }
    return systemdAvailable ? 'systemd' : 'direct';
  }
  return IS_MAC ? 'launchd' : 'direct';
}

function managerLabel() {
  const manager = serviceManager();
  return IS_WIN ? MANAGER_LABEL.windows : MANAGER_LABEL[manager];
}

function currentUserName() {
  try { return userInfo().username; } catch { return process.env.USER || process.env.USERNAME || ''; }
}

function dataDirOf(config) {
  return config.dataDir || join(ROOT, 'HTML', 'data');
}

// ================= 子进程与探测 =================
function run(file, args = [], options = {}) {
  const result = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 20000, ...options });
  if (result.error) return { ok: false, status: -1, stdout: '', stderr: result.error.message };
  return { ok: result.status === 0, status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

function portOpen(host, port, timeout = 400) {
  return new Promise(resolvePromise => {
    const socket = createConnection({ host, port });
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      socket.destroy();
      resolvePromise(value);
    };
    socket.setTimeout(timeout, () => finish(false));
    socket.on('connect', () => finish(true));
    socket.on('error', () => finish(false));
  });
}

// 服务可能只绑在指定地址上，逐个尝试回环地址与绑定地址
function probeHosts(config) {
  return config.host === '0.0.0.0' || config.host === '::' ? ['127.0.0.1', '::1'] : [config.host];
}

async function serviceReachable(config) {
  for (const host of probeHosts(config)) {
    if (await portOpen(host, config.port)) return true;
  }
  return false;
}

// 问端口上的服务「你是谁」：只有 /api/server/status 回报的 PID 与 PID 文件一致，才认定是本服务。
// 仅凭端口能连通会把恰好监听在同一端口的别的程序误认成自己。
function serviceIdentity(config) {
  return new Promise(resolvePromise => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    const tryHost = index => {
      const host = probeHosts(config)[index];
      if (host === undefined) return finish(null);
      // Windows 核对进程命令行时可能超过 HTTP 空闲时间，不复用上一次检查的连接。
      const request = httpGet({ host, port: config.port, path: '/api/server/status?identity=1', agent: false, timeout: 1000 }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; if (body.length > 16384) request.destroy(); });
        response.on('end', () => {
          let parsed = null;
          try { parsed = JSON.parse(body); } catch { /* 不是本服务的应答 */ }
          if (response.statusCode === 200 && Number.isSafeInteger(parsed?.pid) && parsed.pid > 0) finish(parsed);
          else tryHost(index + 1);
        });
        response.on('error', () => tryHost(index + 1));
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => tryHost(index + 1));
    };
    tryHost(0);
  });
}

async function isOurs(status, config) {
  if (!status.running) return false;
  const identity = await serviceIdentity(config);
  return identity?.pid === status.pid;
}

async function waitUntil(probe, timeout = START_TIMEOUT_MS, interval = 250) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() >= deadline) return false;
    await new Promise(resolvePromise => setTimeout(resolvePromise, interval));
  }
}

function commandLineOf(pid) {
  if (IS_WIN) {
    const script = 'try{[Console]::OutputEncoding=[Text.Encoding]::UTF8}catch{};(Get-CimInstance Win32_Process -Filter "ProcessId=' + pid + '").CommandLine';
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]).stdout.trim();
  }
  return run('ps', ['-p', String(pid), '-o', 'args=']).stdout.trim();
}

function includesPath(text, path) {
  const normalizeText = value => (IS_WIN ? value.toLowerCase() : value).replace(/\\/g, '/');
  return normalizeText(text).includes(normalizeText(path));
}

function readPidFile() {
  const { pid: pidFile } = servicePaths();
  if (!existsSync(pidFile)) return 0;
  const pid = Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10);
  return Number.isInteger(pid) && pid > 0 ? pid : 0;
}

function launchdState() {
  return parseLaunchctlList(run('launchctl', ['list']).stdout, APP_LABEL_ID);
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// 后台进程模式下判断服务是否在跑。候选 PID 有两个来源：PID 文件、端口上的服务自己报出的 PID
// （/api/server/status）。登录自启拉起的进程没有 PID 文件，靠后者认领；PID 文件过期时也靠它纠正。
// running 只在「进程存在，且命令行确实是本项目目录下的 serve.mjs」时为 true：
// PID 被别的 node 进程复用时不会被误判，更不会被误杀。
async function isRunning(config, identity) {
  const manager = serviceManager();
  if (manager === 'systemd') {
    const state = run('systemctl', ['--user', 'is-active', APP_NAME]).stdout.trim();
    const pid = Number.parseInt(run('systemctl', ['--user', 'show', APP_NAME, '--property=MainPID', '--value']).stdout, 10);
    return state === 'active' && pid > 0 ? { running: true, pid } : { running: false, state };
  }
  if (manager === 'launchd') {
    const state = launchdState();
    return state.pid > 0 ? { running: true, pid: state.pid } : { running: false, state: state.loaded ? 'loaded' : 'unloaded' };
  }
  const recorded = readPidFile();
  const reported = (identity === undefined && config ? await serviceIdentity(config) : identity)?.pid;
  // 两边一致就不必再查进程命令行（Windows 上那要拉起一次 PowerShell）
  if (recorded && reported === recorded) return { running: true, pid: recorded };

  for (const pid of new Set([recorded, reported].filter(Boolean))) {
    if (!processAlive(pid)) continue;
    const commandLine = await commandLineOf(pid);
    if (!(/serve\.mjs/.test(commandLine) && includesPath(commandLine, ROOT))) continue;
    if (recorded !== pid) writeFileSync(servicePaths().pid, String(pid));
    return { running: true, pid };
  }
  return recorded ? { running: false, state: 'stale-pid', pid: recorded } : { running: false, state: 'no-pid-file' };
}

function killProcess(pid) {
  try { process.kill(pid, 'SIGKILL'); }
  catch (error) { if (error.code !== 'ESRCH') log(`⚠️ 结束进程 ${pid} 失败：${error.message}`, 'yellow'); }
}

function showLogTail() {
  const { logs } = servicePaths();
  if (!existsSync(logs)) return;
  const tail = tailLines(readFileSync(logs, 'utf8'));
  if (tail) log(tail, 'dim');
}

// ================= 启停 =================
// Windows 上不能直接用 spawn 起后台服务。子进程会继承当前进程里所有可继承的句柄——包括调用方
// （一键安装脚本、CI、任何收集输出的程序）用来读输出的管道，于是调用方要等到服务退出才能结束。
// 改走 Start-Process：不带重定向时它经 ShellExecute 创建进程，不继承句柄，还给服务一个独立的
// 隐藏控制台（关掉启动它的终端窗口，服务不会跟着被关）。路径等参数经环境变量传递，命令行里不需要引号。
const WINDOWS_LAUNCHER = [
  "$ErrorActionPreference = 'Stop'",
  "$entry = $env:LNP_SERVE; $port = $env:LNP_PORT; $node = $env:LNP_NODE; $root = $env:LNP_ROOT",
  'Remove-Item Env:LNP_SERVE, Env:LNP_PORT, Env:LNP_NODE, Env:LNP_ROOT -ErrorAction SilentlyContinue',
  "$p = Start-Process -FilePath $node -ArgumentList (('\"' + $entry + '\"'), $port) -WorkingDirectory $root -WindowStyle Hidden -PassThru",
  'Write-Output $p.Id'
].join('\n');

// 经 PowerShell 启动，返回服务进程的 PID
function launchViaPowerShell(config, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LAUNCHER], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        LNP_NODE: process.execPath,
        LNP_SERVE: join(ROOT, 'scripts', 'serve.mjs'),
        LNP_PORT: String(config.port),
        LNP_ROOT: ROOT
      }
    });
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.once('error', reject);
    child.once('exit', code => {
      const pid = Number.parseInt(out.trim(), 10);
      if (code === 0 && pid > 0) resolvePromise(pid);
      else reject(new Error(err.trim() || `启动器退出码 ${code}`));
    });
  });
}

// 退路：直接用 Node 的 spawn（Linux / macOS，以及没有 PowerShell 的环境）。
// 日志直接接到文件描述符上：父进程退出后子进程照常写，不依赖管道。
function launchViaSpawn(config, env) {
  return new Promise((resolvePromise, reject) => {
    const { logs } = servicePaths();
    const logFd = openSync(logs, 'a');
    let child;
    try {
      child = spawn(process.execPath, [join(ROOT, 'scripts', 'serve.mjs'), String(config.port)], {
        cwd: ROOT,
        detached: true,
        stdio: ['ignore', logFd, logFd],
        windowsHide: true,
        env
      });
    } finally {
      closeSync(logFd);
    }
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolvePromise(child.pid); });
  });
}

async function startDetached(config) {
  const { logs, pid: pidFile } = servicePaths();
  mkdirSync(dirname(logs), { recursive: true });
  // 服务以隐藏窗口运行，没有控制台可写：由 serve.mjs 自己把日志写进文件
  const env = { ...process.env, SERVE_HOST: config.host, LNP_LOG_FILE: logs };
  if (config.dataDir) env.LNP_DATA_DIR = config.dataDir;

  let pid;
  try {
    pid = IS_WIN ? await launchViaPowerShell(config, env) : await launchViaSpawn(config, env);
  } catch (error) {
    log(`❌ 无法启动服务：${error.message}`, 'red');
    return false;
  }
  writeFileSync(pidFile, String(pid));
  appendFileSync(logs, `[${new Date().toISOString()}] 启动端口 ${config.port}（PID ${pid}）\n`);
  if (await waitUntil(() => serviceReachable(config))) {
    log(`✅ 服务已运行 (PID: ${pid})`, 'green');
    return true;
  }
  log(`❌ 服务未能监听端口 ${config.port}，最近日志：`, 'red');
  showLogTail();
  rmSync(pidFile, { force: true });
  return false;
}

async function startService(config) {
  const manager = serviceManager();
  const status = await isRunning(config);
  if (status.running && await isOurs(status, config)) {
    log(`✅ 服务已在运行 (PID: ${status.pid})`, 'green');
    return true;
  }
  // 先看目标端口上是谁，再决定动不动现有进程：端口被别的程序占着时，不能把正在跑的服务停掉
  const identity = await serviceIdentity(config);
  if (identity) {
    log(`ℹ️ 端口 ${config.port} 上已经有本服务的另一个实例（PID ${identity.pid}，不是本管理器启动的）`, 'yellow');
    return true;
  }
  if (await serviceReachable(config)) {
    log(`❌ 端口 ${config.port} 已被其它程序占用，未启动。换一个端口：--port 端口号`, 'red');
    return false;
  }
  if (status.state === 'stale-pid') rmSync(servicePaths().pid, { force: true });
  if (status.running) {
    log(`⚠️ 本项目的进程 ${status.pid} 还在，但端口 ${config.port} 上没有应答，先结束它`, 'yellow');
    if (!(await stopService(config))) return false;
  }

  if (manager === 'systemd') {
    const started = run('systemctl', ['--user', 'start', APP_NAME]);
    if (!started.ok) log(started.stderr.trim(), 'dim');
  } else if (manager === 'launchd') {
    if (!isRegistered()) {
      log('❌ 尚未注册 launchd 服务，请先执行 install', 'red');
      return false;
    }
    if (launchdState().loaded) run('launchctl', ['kickstart', `${LAUNCH_DOMAIN}/${APP_LABEL_ID}`]);
    else if (!run('launchctl', ['bootstrap', LAUNCH_DOMAIN, servicePaths().plist]).ok
        && !run('launchctl', ['load', '-w', servicePaths().plist]).ok) {
      log('❌ launchd 加载失败', 'red');
      return false;
    }
  } else {
    const started = await startDetached(config);
    if (started) saveConfig(config);
    return started;
  }

  if (!(await waitUntil(() => serviceReachable(config)))) {
    log(`❌ 服务未能监听端口 ${config.port}`, 'red');
    if (manager === 'systemd') {
      const journal = run('journalctl', ['--user', '--unit', APP_NAME, '--lines', '15', '--no-pager']).stdout.trim();
      if (journal) log(journal, 'dim');
    } else showLogTail();
    return false;
  }
  log(`✅ 服务已运行 (PID: ${(await isRunning(config)).pid})`, 'green');
  return true;
}

async function stopService(config) {
  const manager = serviceManager();
  if (manager === 'systemd') {
    const stopped = run('systemctl', ['--user', 'stop', APP_NAME]);
    if (!stopped.ok) log(`⚠️ systemctl stop 失败：${stopped.stderr.trim()}`, 'yellow');
  } else if (manager === 'launchd') {
    // KeepAlive 的作业直接 stop 会被 launchd 立刻拉起，必须卸载；下次登录时会重新加载
    const stopped = run('launchctl', ['bootout', `${LAUNCH_DOMAIN}/${APP_LABEL_ID}`]);
    if (!stopped.ok) log(`⚠️ launchctl bootout 失败：${stopped.stderr.trim()}`, 'yellow');
  } else {
    const status = await isRunning(config);
    if (status.state === 'stale-pid') rmSync(servicePaths().pid, { force: true });
    if (!status.running) {
      log('ℹ️ 服务未在运行', 'yellow');
      return true;
    }
    killProcess(status.pid);
  }
  if (!(await waitUntil(async () => !(await isRunning(config)).running, STOP_TIMEOUT_MS))) {
    log('❌ 服务未能停止，请手动结束后重试', 'red');
    return false;
  }
  rmSync(servicePaths().pid, { force: true });
  log('✅ 服务已停止', 'green');
  return true;
}

// ================= 安装 =================
function preflight() {
  const major = Number.parseInt(process.versions.node, 10);
  if (major < MIN_NODE_MAJOR) {
    log(`❌ 需要 Node.js ${MIN_NODE_MAJOR}+（当前 ${process.version}）`, 'red');
    process.exit(1);
  }
  log(`✅ Node.js ${process.version}`, 'green');
  for (const relative of ['HTML/index.html', 'scripts/serve.mjs']) {
    if (!existsSync(join(ROOT, relative))) {
      log(`❌ 项目文件不完整（缺少 ${relative}）`, 'red');
      process.exit(1);
    }
  }
}

function printAccess(config) {
  log(`\n🌐 访问: http://127.0.0.1:${config.port}`, 'cyan');
  if (config.dataDir) log(`   数据目录: ${config.dataDir}`, 'dim');
  log('   状态: node scripts/manage.mjs status    更新: node scripts/manage.mjs update', 'dim');
}

// 让服务在「没有登录会话」时也保持运行并在开机时启动；普通用户可能需要 sudo，失败时给出命令
function ensureLinger() {
  const name = currentUserName();
  const enabled = () => {
    for (const key of new Set([name, String(process.getuid?.())].filter(Boolean))) {
      if (existsSync(join('/var/lib/systemd/linger', key))) return true;
    }
    return /Linger=yes/.test(run('loginctl', ['show-user', name, '--property=Linger']).stdout);
  };
  if (enabled()) {
    log('✅ linger 已启用：未登录时也会运行，开机自动启动', 'green');
    return;
  }
  run('loginctl', ['enable-linger']);
  if (enabled()) {
    log('✅ 已启用 linger：未登录时也会运行，开机自动启动', 'green');
    return;
  }
  log('⚠️ 未能启用 linger：退出登录后服务会停止，重启后也不会自动启动', 'yellow');
  log(`   请以管理员身份执行：sudo loginctl enable-linger ${name}`, 'dim');
}

function writeWindowsAutostart(config) {
  const { vbs, logs } = servicePaths();
  mkdirSync(dirname(vbs), { recursive: true });
  writeFileSync(vbs, encodeWindowsScript(buildWindowsVbs({ ...definition(config), logs })));
}

async function cmdInstall(config) {
  log(`\n📦 安装 ${APP_LABEL} v${VERSION}`);
  log(`   系统: ${OS} (${ARCH})   端口: ${config.port}   绑定: ${config.host}`);
  log(`   方式: ${managerLabel()}\n`);
  preflight();

  // 端口被别的程序占着时什么都不动：不停现有服务、不写自启脚本
  const running = await isRunning(config);
  const oursOnPort = running.running && (await isOurs(running, config));
  if (!oursOnPort && (await serviceReachable(config)) && !(await serviceIdentity(config))) {
    log(`❌ 端口 ${config.port} 已被其它程序占用，未安装。换一个端口：--port 端口号`, 'red');
    process.exit(1);
  }
  const manager = serviceManager();
  const { unit, plist, logs } = servicePaths();
  mkdirSync(servicePaths().dir, { recursive: true });
  // 端口或绑定地址可能变了，先停掉旧实例，再按新定义启动
  if (running.running) await stopService(config);

  if (manager === 'systemd') {
    writeFileSync(unit, buildSystemdUnit({ ...definition(config), logs }));
    log('✅ systemd 用户服务已创建', 'green');
    run('systemctl', ['--user', 'daemon-reload']);
    if (!run('systemctl', ['--user', 'enable', APP_NAME]).ok) log('⚠️ 未能设置开机自启（systemctl --user enable 失败）', 'yellow');
    ensureLinger();
  } else if (manager === 'launchd') {
    if (launchdState().loaded) run('launchctl', ['bootout', `${LAUNCH_DOMAIN}/${APP_LABEL_ID}`]);
    writeFileSync(plist, buildLaunchdPlist({ ...definition(config), logs }));
    const lint = run('plutil', ['-lint', plist]);
    if (lint.status !== -1 && !lint.ok) {
      log(`❌ plist 校验失败：${lint.stdout.trim()}${lint.stderr.trim()}`, 'red');
      process.exit(1);
    }
    log('✅ launchd 用户代理已创建', 'green');
  } else if (IS_WIN) {
    writeWindowsAutostart(config);
    log('✅ 登录自启脚本已创建（启动文件夹）', 'green');
  }

  if (!(await startService(config))) process.exit(1);
  saveConfig(config);
  printAccess(config);

  if (manager === 'systemd') {
    log('   管理: systemctl --user {start|stop|status} ' + APP_NAME, 'dim');
  } else if (manager === 'launchd') {
    log('   管理: launchctl {bootstrap|bootout} ' + LAUNCH_DOMAIN, 'dim');
  } else if (IS_WIN) {
    log(`\n💡 局域网访问需要放行端口 ${config.port}（管理员 PowerShell）：`, 'yellow');
    log(`   netsh advfirewall firewall add rule name="${APP_LABEL}" dir=in action=allow protocol=TCP localport=${config.port}\n`, 'dim');
  } else {
    log('\nℹ️ 当前环境没有 systemd，服务以后台进程运行；重启后需要手动 start', 'yellow');
  }
}

async function cmdUninstall(config) {
  log(`\n🗑️ 卸载 ${APP_LABEL}\n`);
  await stopService(config);

  const { unit, plist, vbs, dir } = servicePaths();
  if (serviceManager() === 'systemd' && existsSync(unit)) {
    run('systemctl', ['--user', 'disable', APP_NAME]);
    run('systemctl', ['--user', 'daemon-reload']);
    rmSync(unit);
    log('✅ systemd 服务已移除', 'green');
  } else if (IS_MAC && existsSync(plist)) {
    rmSync(plist);
    log('✅ launchd 服务已移除', 'green');
  } else if (IS_WIN && existsSync(vbs)) {
    rmSync(vbs);
    log('✅ 登录自启脚本已移除', 'green');
  }

  if (IS_WIN) {
    // 删除防火墙规则需要管理员权限；不是管理员就只给命令
    if (run('net', ['session']).ok) {
      if (run('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${APP_LABEL}`]).ok) log('✅ 防火墙规则已移除', 'green');
    } else {
      log('ℹ️ 如添加过防火墙规则，可在管理员 PowerShell 里删除：', 'dim');
      log(`   netsh advfirewall firewall delete rule name="${APP_LABEL}"`, 'dim');
    }
  }

  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
    log('✅ 运行期文件（日志）已清理', 'green');
  }
  log('\n✅ 卸载完成（项目文件和用户数据保留在原目录）', 'green');
  log(`   如需彻底删除: rm -rf ${ROOT}`, 'dim');
}

// ================= 状态 / 日志 / 信息 =================
async function cmdStatus(config) {
  const { logs } = servicePaths();
  // 同一次状态查询使用同一个进程快照，避免 PID 纠正前后两次请求结果不同。
  const identity = await serviceIdentity(config);
  const status = await isRunning(config, identity);
  const responsive = status.running && identity?.pid === status.pid;
  let state;
  if (status.running) state = responsive ? '✅ 运行中' : '⚠️ 进程在，但端口无响应';
  else if (identity) state = '⚠️ 已停止，但端口上已有本服务的另一个实例';
  else if (await serviceReachable(config)) state = '⚠️ 已停止，但端口被其它程序占用';
  else state = '❌ 已停止';

  log(`\n📊 ${APP_LABEL} 状态`);
  log(`   版本: ${VERSION}`);
  log(`   系统: ${OS} (${ARCH})   方式: ${managerLabel()}`);
  log(`   目录: ${ROOT}`);
  log(`   运行: ${state}${status.pid ? ` (PID: ${status.pid})` : ''}`);
  log(`   地址: http://127.0.0.1:${config.port}   绑定: ${config.host}`);
  log(`   数据: ${join(dataDirOf(config), 'links.json')}`);
  log(`   自启: ${isRegistered() ? '✅ 已注册' : '❌ 未注册（运行 install 注册）'}`);
  if (existsSync(logs)) log(`   日志: ${logs} (${(readFileSync(logs).length / 1024).toFixed(1)} KB)`);
  log('');
}

function cmdLogs() {
  const { logs } = servicePaths();
  if (!existsSync(logs)) {
    log('暂无日志', 'yellow');
    return;
  }
  console.log(`\n📋 最近日志 (最后 50 行):\n`);
  console.log(tailLines(readFileSync(logs, 'utf8'), 50));
}

async function cmdInfo(config) {
  log(`\nℹ️ ${APP_LABEL}`);
  log(`   版本: ${VERSION}   Node: ${process.version}`);
  log(`   系统: ${OS} (${ARCH})   方式: ${managerLabel()}`);
  log(`   目录: ${ROOT}`);
  log(`   端口: ${config.port}   绑定: ${config.host}`);
  log(`   数据: ${join(dataDirOf(config), 'links.json')}`);
  log(`   日志: ${servicePaths().logs}\n`);
}

// ================= 更新 =================
async function cmdUpdate(config) {
  log('\n🔄 检查更新...\n');
  if (!existsSync(join(ROOT, '.git'))) {
    log('❌ 当前目录不是 git 仓库，无法自动更新。离线安装请替换文件后执行 restart', 'red');
    process.exit(1);
  }
  const git = args => run('git', args, { cwd: ROOT, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const head = () => git(['rev-parse', 'HEAD']).stdout.trim();
  const headBefore = head();
  const wasRunning = (await isRunning(config)).running;
  const pull = git(['pull', '--ff-only', 'origin', 'main']);
  if (!pull.ok) {
    log('❌ 更新失败：' + (pull.stderr || pull.stdout).trim().split('\n').slice(-5).join('\n   '), 'red');
    log('   目录不是 git clone，或本地文件与上游有冲突时会出现这个错误。', 'dim');
    log('   如果冲突的是 HTML/data/links.json：它是公开示例文件，请先备份自己的数据，', 'dim');
    log('   执行 git checkout -- HTML/data/links.json 后重试。', 'dim');
    process.exit(1);
  }
  if (head() === headBefore) {
    log(`✅ 已是最新版本（v${VERSION}）`, 'green');
    return;
  }
  log(`✅ 已更新到 v${readVersion()}`, 'green');
  if (!wasRunning || !isRegistered()) {
    log('ℹ️ 服务未在运行，未自动重启；执行 start 启动新版本', 'yellow');
    return;
  }
  if (!(await stopService(config)) || !(await startService(config))) process.exit(1);
}

// ================= 主入口 =================
function printHelp() {
  log(`${APP_LABEL} 生命周期管理器 v${VERSION}\n`);
  log('用法: node scripts/manage.mjs <command> [options]');
  log('');
  log('命令:');
  log('  install    注册为后台服务并立即启动');
  log('  uninstall  停止服务并取消注册（保留项目文件与数据）');
  log('  start      启动服务');
  log('  stop       停止服务');
  log('  restart    重启服务');
  log('  status     查看运行状态');
  log('  update     更新到最新版本（git pull，服务在运行则重启）');
  log('  logs       查看最近日志');
  log('  info       显示安装信息');
  log('');
  log('选项:');
  log('  --port N    端口（默认 8080；install 用过的端口会被记住）');
  log('  --host IP   绑定地址（默认 0.0.0.0）');
  log('');
  log('自启方式因系统而异:');
  log('  Linux    systemd 用户服务（没有 systemd 时退化为后台进程，不自启）');
  log('  macOS    launchd 用户代理（登录后自启）');
  log('  Windows  启动文件夹脚本（登录后自启）');
}

// systemd 单元 / launchd plist 的端口在 install 时写死，之后带 --port 启动不会生效；
// Windows 的自启脚本可以顺手改写，保持与手动启动一致。
function applyRegisteredConfig(config) {
  if (serviceManager() === 'direct') return;
  const registered = readRegisteredPort();
  if (registered === undefined) return;
  if (config.explicit.port !== undefined && config.explicit.port !== registered) {
    if (IS_WIN) {
      writeWindowsAutostart(config);
      log(`ℹ️ 登录自启脚本已同步为端口 ${config.port}`, 'dim');
      return;
    }
    log(`⚠️ 端口在 install 时写入服务定义，--port ${config.explicit.port} 不会生效；`, 'yellow');
    log(`   要改端口请执行：node scripts/manage.mjs install --port ${config.explicit.port}`, 'yellow');
  }
  config.port = registered;
}

const COMMANDS = {
  install: cmdInstall,
  uninstall: cmdUninstall,
  start: async config => { if (!(await startService(config))) process.exit(1); },
  stop: async config => { if (!(await stopService(config))) process.exit(1); },
  restart: async config => { if (!(await stopService(config)) || !(await startService(config))) process.exit(1); },
  status: cmdStatus,
  update: cmdUpdate,
  logs: cmdLogs,
  info: cmdInfo,
};

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    process.exit(0);
  }
  const entry = COMMANDS[command];
  if (!entry) {
    log(`❌ 未知命令：${command}\n`, 'red');
    printHelp();
    process.exit(1);
  }
  try {
    const saved = readSavedConfig();
    const config = resolveConfig(argv.slice(1), saved);
    config.dataDir = process.env.LNP_DATA_DIR || (typeof saved.dataDir === 'string' && saved.dataDir) || undefined;
    if (command !== 'install') applyRegisteredConfig(config);
    await entry(config);
  } catch (error) {
    log(`❌ ${error?.message || error}`, 'red');
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}

const isMain = (() => {
  try { return realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url); }
  catch { return false; }
})();
if (isMain) main().catch(error => {
  log(`❌ ${error?.message || error}`, 'red');
  process.exit(1);
});
