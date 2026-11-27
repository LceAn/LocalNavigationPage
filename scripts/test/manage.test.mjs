// scripts/test/manage.test.mjs — 生命周期管理器回归测试
// 覆盖：参数解析、端口记忆、三种服务定义的生成与转义、VBS 编码、
//       后台进程模式下 start / stop / status 的真实行为（含过期 PID 不误杀）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
    parseArgs, resolveConfig, buildSystemdUnit, buildLaunchdPlist, buildWindowsVbs, encodeWindowsScript,
    parseTasklistCsv, parseLaunchctlList, parseRegisteredPort, isValidPort
} from '../manage.mjs';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

// ---------- 参数与配置 ----------
test('parseArgs: --port N 与 --port=N 等价；缺值、未知参数、越界端口都报错', () => {
    assert.deepEqual(parseArgs(['--port', '9000', '--host', '127.0.0.1']), { port: 9000, host: '127.0.0.1' });
    assert.deepEqual(parseArgs(['--port=9000']), { port: 9000 });
    assert.deepEqual(parseArgs([]), {});
    assert.throws(() => parseArgs(['--port']), /缺少参数值/);
    assert.throws(() => parseArgs(['--port', '--host']), /缺少参数值/);
    assert.throws(() => parseArgs(['--offline']), /未知参数/);
    for (const port of ['abc', '0', '70000', '-1', '8080.5']) assert.throws(() => parseArgs(['--port', port]), /端口无效/, port);
    assert.throws(() => parseArgs(['--host', 'a b']), /绑定地址无效/);
    assert.equal(isValidPort(8080), true);
    assert.equal(isValidPort(0), false);
});

test('resolveConfig: 命令行 > install 时保存的值 > 默认值', () => {
    assert.deepEqual(resolveConfig([], {}), { port: 8080, host: '0.0.0.0', explicit: {} });
    // 回归：旧实现不保存端口，装在 9000 的服务 restart 一次就漂回 8080
    const saved = resolveConfig([], { port: 9000, host: '::' });
    assert.equal(saved.port, 9000);
    assert.equal(saved.host, '::');
    assert.equal(resolveConfig(['--port', '7000'], { port: 9000 }).port, 7000);
    assert.equal(resolveConfig([], { port: 'abc', host: '' }).port, 8080, '保存值损坏时退回默认');
});

// ---------- 服务定义 ----------
const definition = {
    node: '/opt/My Node/bin/node',
    serve: '/home/a b/app/scripts/serve.mjs',
    port: 8080,
    host: '0.0.0.0',
    dataDir: '/mnt/data 100%',
    logs: '/home/a b/app/logs/service.log',
    root: '/home/a b/app'
};

test('buildSystemdUnit: 路径加引号（空格不能把 ExecStart 拆开），% 与 $ 转义，数据目录按需写入', () => {
    const unit = buildSystemdUnit(definition);
    // 回归：旧实现不加引号，安装目录带空格时 systemd 把路径拆成两段，服务陷入崩溃重启
    assert.match(unit, /^ExecStart="\/opt\/My Node\/bin\/node" "\/home\/a b\/app\/scripts\/serve\.mjs" 8080$/m);
    assert.match(unit, /^Environment=SERVE_HOST=0\.0\.0\.0$/m);
    assert.match(unit, /^Environment="LNP_DATA_DIR=\/mnt\/data 100%%"$/m);
    assert.match(unit, /^StandardOutput=append:\/home\/a b\/app\/logs\/service\.log$/m);
    assert.match(unit, /^WantedBy=default\.target$/m);
    const plain = buildSystemdUnit({ ...definition, dataDir: undefined });
    assert.doesNotMatch(plain, /LNP_DATA_DIR/);
    assert.equal(parseRegisteredPort(unit, 'unit'), 8080, '已注册的端口能从单元文件里读回来');
});

test('buildLaunchdPlist: XML 转义、崩溃才重启、环境变量含数据目录', () => {
    const plist = buildLaunchdPlist({ ...definition, root: '/Users/a&b/app' });
    assert.match(plist, /<string>com\.local-navigation-page<\/string>/);
    assert.match(plist, /<string>\/Users\/a&amp;b\/app<\/string>/);
    assert.doesNotMatch(plist, /\/Users\/a&b\/app/, '& 必须转义成 &amp;');
    assert.match(plist, /<key>SuccessfulExit<\/key>\s*<false\/>/, 'KeepAlive 不能是无条件 true，否则 stop 后立刻被拉起');
    assert.match(plist, /<key>LNP_DATA_DIR<\/key>\s*<string>\/mnt\/data 100%<\/string>/);
    assert.equal(parseRegisteredPort(plist, 'plist'), 8080);
});

test('buildWindowsVbs: 以带 BOM 的 UTF-16LE 保存，中文路径才不会被 WSH 读成乱码', () => {
    const vbs = buildWindowsVbs({ ...definition, node: 'C:\\Program Files\\nodejs\\node.exe', serve: 'C:\\导航页 测试\\scripts\\serve.mjs', root: 'C:\\导航页 测试', dataDir: undefined });
    assert.match(vbs, /WshShell\.CurrentDirectory = "C:\\导航页 测试"/);
    assert.match(vbs, /WshShell\.Environment\("PROCESS"\)\("SERVE_HOST"\) = "0\.0\.0\.0"/, '自启与手动启动必须绑同一个地址');
    assert.match(vbs, /WshShell\.Run """C:\\Program Files\\nodejs\\node\.exe"" ""C:\\导航页 测试\\scripts\\serve\.mjs"" 8080", 0, False/);
    assert.doesNotMatch(vbs, /LNP_DATA_DIR/);
    assert.match(encodeWindowsScript(vbs).toString('utf16le'), /导航页 测试/);
    // 回归：旧实现按 UTF-8 无 BOM 保存，WSH 用系统 ANSI 代码页读取，中文路径变成乱码后自启脚本报错
    assert.deepEqual([...encodeWindowsScript(vbs).subarray(0, 2)], [0xff, 0xfe]);
});

// ---------- 输出解析 ----------
test('parseTasklistCsv: 按 PID 取进程名，查不到返回空串', () => {
    const csv = '"node.exe","20808","Console","1","45,123 K"\r\n"explorer.exe","1234","Console","1","90,000 K"\r\n';
    assert.equal(parseTasklistCsv(csv, 20808), 'node.exe');
    assert.equal(parseTasklistCsv(csv, 9999), '');
    assert.equal(parseTasklistCsv('INFO: No tasks are running which match the specified criteria.', 20808), '');
});

test('parseLaunchctlList: 已加载但未运行的作业 PID 为 0，未加载为 loaded=false', () => {
    const table = 'PID\tStatus\tLabel\n20808\t0\tcom.apple.foo\n-\t0\tcom.local-navigation-page\n';
    assert.deepEqual(parseLaunchctlList(table, 'com.local-navigation-page'), { loaded: true, pid: 0 });
    assert.deepEqual(parseLaunchctlList(table, 'com.apple.foo'), { loaded: true, pid: 20808 });
    assert.deepEqual(parseLaunchctlList(table, 'com.other'), { loaded: false, pid: 0 });
});

// ---------- 后台进程模式下的真实启停 ----------
async function freeLowPort() {
    for (let attempt = 0; attempt < 12; attempt++) {
        const candidate = 21000 + Math.floor(Math.random() * 8000);
        const server = createServer();
        const ok = await new Promise(resolve => {
            server.once('error', () => resolve(false));
            server.listen(candidate, '127.0.0.1', () => resolve(true));
        });
        await new Promise(resolve => server.close(resolve));
        if (ok) return candidate;
    }
    throw new Error('未能分配测试端口');
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('manage（后台进程模式）：端口被记住、数据目录传给服务、过期 PID 不误杀、自启进程可认领', async t => {
    if (process.platform === 'darwin') return t.skip('macOS 由 launchd 管理，未注册时不直接起进程');
    const root = await mkdtemp(join(tmpdir(), 'lnp-manage-'));
    const dataDir = join(root, 'runtime-data');
    const privateFile = /HTML[\\/]data[\\/](links\.json|links-local\.json|catalog\.json|blocked-ips\.json)$/;
    await cp(join(projectRoot, 'HTML'), join(root, 'HTML'), { recursive: true, filter: source => !privateFile.test(source) });
    await cp(join(projectRoot, 'scripts'), join(root, 'scripts'), { recursive: true, filter: source => !/[\\/]test([\\/]|$)/.test(source) });
    await cp(join(projectRoot, 'package.json'), join(root, 'package.json'));
    const manage = (...args) => spawnSync(process.execPath, [join(root, 'scripts', 'manage.mjs'), ...args.map(String)], {
        encoding: 'utf8', timeout: 40000, env: { ...process.env, FORCE_COLOR: '', LNP_NO_SYSTEMD: '1', LNP_DATA_DIR: dataDir }
    });
    const pidFile = join(root, 'logs', 'service.pid');
    const statusUrl = port => `http://127.0.0.1:${port}/api/server/status`;
    const identity = async port => {
        try { return await (await fetch(statusUrl(port))).json(); } catch { return null; }
    };
    let servicePid = 0;
    let dummy = null;
    t.after(async () => {
        if (servicePid && alive(servicePid)) { try { process.kill(servicePid, 'SIGKILL'); } catch { /* 已退出 */ } }
        if (dummy && dummy.exitCode === null) dummy.kill();
        await rm(root, { recursive: true, force: true });
    });

    const port = await freeLowPort();

    // 1. 启动：退出码 0，并报告 PID
    //    回归：旧实现在 Windows 上用了没导入的 appendFileSync，每次 start 都以 ReferenceError 退出
    const started = manage('start', '--port', port);
    assert.equal(started.status, 0, started.stdout + started.stderr);
    const startedPid = Number(started.stdout.match(/PID:?\s*(\d+)/)?.[1]);
    assert.ok(startedPid > 0, started.stdout);
    servicePid = startedPid;
    assert.equal((await identity(port))?.pid, startedPid, '端口上的服务就是报告的那个进程');
    assert.ok(existsSync(join(dataDir, 'links.json')), '服务必须用 LNP_DATA_DIR 指定的数据目录');

    // 2. 不带 --port 查状态：仍指向安装时保存的端口
    //    回归：旧实现不保存端口，装在自定义端口后 restart 一次就漂回 8080
    const status = manage('status');
    assert.equal(status.status, 0, status.stdout);
    assert.match(status.stdout, new RegExp(`127\\.0\\.0\\.1:${port}`));
    assert.match(status.stdout, /运行中/);
    assert.match(await readFile(join(root, 'logs', 'service.json'), 'utf8'), new RegExp(`"port": ${port}`));

    // 3. 已在运行时再 start：不重复起进程
    const again = manage('start');
    assert.equal(again.status, 0, again.stdout);
    assert.match(again.stdout, /服务已在运行/);
    assert.equal((await identity(port)).pid, startedPid);

    // 4. PID 文件过期、指向一个无关的 node 进程，而真正的服务还在端口上：
    //    以服务自己的应答为准纠正过来，无关进程不碰
    //    回归：旧实现只看进程名是不是 node.exe，PID 被别的 node 进程复用就会把它杀掉
    dummy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    await writeFile(pidFile, String(dummy.pid));
    const corrected = manage('status');
    assert.equal(corrected.status, 0, corrected.stdout);
    assert.match(corrected.stdout, new RegExp(`运行中 \\(PID: ${startedPid}\\)`));
    assert.equal(await readFile(pidFile, 'utf8'), String(startedPid), 'PID 文件应被纠正');
    const stopped = manage('stop');
    assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    assert.match(stopped.stdout, /服务已停止/);
    assert.equal(await identity(port), null);
    assert.equal(alive(dummy.pid), true, '无关进程必须还活着');

    // 5. 服务没在跑，PID 文件里的 PID 已经被别的 node 进程复用：stop 拒绝误杀
    await writeFile(pidFile, String(dummy.pid));
    const refused = manage('stop');
    assert.equal(refused.status, 0, refused.stdout + refused.stderr);
    assert.match(refused.stdout, /服务未在运行/);
    assert.equal(alive(dummy.pid), true, '无关进程必须还活着');
    assert.equal(existsSync(pidFile), false, '过期 PID 文件应被清掉');
    dummy.kill();

    // 6. 没有 PID 文件（等价于登录自启拉起的进程）：靠服务自己的应答认领，然后才能停
    const restarted = manage('start');
    assert.equal(restarted.status, 0, restarted.stdout);
    const secondPid = (await identity(port)).pid;
    servicePid = secondPid;
    await rm(pidFile, { force: true });
    const adopted = manage('status');
    assert.match(adopted.stdout, new RegExp(`运行中 \\(PID: ${secondPid}\\)`));
    assert.match(manage('stop').stdout, /服务已停止/);
    assert.equal(await identity(port), null);
    assert.equal(existsSync(pidFile), false);
    assert.match(manage('stop').stdout, /服务未在运行/);

    // 6. 端口被别的程序占着：明确失败，不留下半死的进程
    const blocker = createServer();
    const accepted = new Set();
    // 这个服务器只占端口、不应答。探测连接超时断开后，服务端这条连接停在半关闭状态，
    // 而 close() 的回调要等连接全部关掉才触发——清理时必须先逐个销毁。
    blocker.on('connection', socket => {
        accepted.add(socket);
        socket.on('close', () => accepted.delete(socket));
    });
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    t.after(async () => {
        accepted.forEach(socket => socket.destroy());
        await new Promise(resolve => blocker.close(resolve));
    });
    const occupied = manage('start', '--port', blocker.address().port);
    assert.equal(occupied.status, 1, occupied.stdout);
    assert.match(occupied.stdout, /已被其它程序占用/);
    assert.equal(existsSync(pidFile), false);
    await identity(port).then(result => assert.equal(result, null, '被占用的端口上不能留下我们启动的进程'));

    // 8. 参数写错用退出码 2，未知命令用退出码 1，都不留彩色转义
    const badPort = manage('status', '--port', 'abc');
    assert.equal(badPort.status, 2);
    assert.match(badPort.stdout + badPort.stderr, /端口无效/);
    assert.equal(manage('frobnicate').status, 1);
    assert.doesNotMatch(manage('info').stdout, /\x1b\[/, '输出被重定向时不输出颜色转义');
});
