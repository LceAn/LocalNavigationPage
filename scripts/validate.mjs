// scripts/validate.mjs — 提交前 / CI 的静态校验（零依赖）
//
// 检查项：
//   1. 数据文件合法、公开仓库里不出现私有地址
//   2. 版本号在所有引用点一致（Dockerfile、main.js、sw.js、?v=、README 徽章）
//   3. 文档与关于页面里写死的测试数量 = 实际数量
//   4. 经典脚本共享全局词法环境，顶层 const/let 不得重名
//   5. index.html 引用的本地资源都存在，且全部在 Service Worker 预缓存清单里
//   6. Dockerfile 拷进镜像的脚本，它们 import 的本地模块也必须在镜像里
//   7. 所有 JS 做语法检查（自动发现，不靠手写清单）
//   8. install.ps1 的编码与首行、Shell 脚本语法
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseJsonText } from './config-store.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const htmlRoot = join(root, 'HTML');
const errors = [];
const warnings = [];
const read = file => readFileSync(join(root, file), 'utf8');
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function readJSON(relativePath) {
  try {
    return parseJsonText(read(relativePath));
  } catch (error) {
    errors.push(`${relativePath}: JSON 无效 (${error.message})`);
    return null;
  }
}

function validateLinks(relativePath) {
  const document = readJSON(relativePath);
  const links = document?.links;
  if (!Array.isArray(links)) {
    errors.push(`${relativePath}: links 必须是数组`);
    return document;
  }

  const ids = new Set();
  for (const [index, link] of links.entries()) {
    const label = `${relativePath}: links[${index}]`;
    if (!Number.isInteger(link.ID) || link.ID <= 0 || ids.has(link.ID)) {
      errors.push(`${label}: ID 必须是唯一正整数`);
    }
    ids.add(link.ID);
    if (!String(link.name || '').trim()) errors.push(`${label}: 缺少 name`);
    if (!String(link.category || '').trim()) errors.push(`${label}: 缺少 category`);

    const addresses = Array.isArray(link.urls)
      ? link.urls.map(item => item?.address)
      : [link.url];
    // 端口服务与纯命令型目录入口没有网页地址，用 port / copyValue 作标识
    const isPortService = link.kind === 'service' && Number.isInteger(link.port) && link.port > 0 && link.port <= 65535;
    const isResource = ['mcp', 'skill'].includes(link.kind) && String(link.copyValue || '').trim();
    if (!addresses.some(Boolean) && !isPortService && !isResource) errors.push(`${label}: 缺少 url 或 urls`);
    for (const address of addresses.filter(Boolean)) {
      try {
        const parsed = new URL(address);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          errors.push(`${label}: 不允许的 URL 协议 ${parsed.protocol}`);
        }
      } catch {
        errors.push(`${label}: URL 无效 ${address}`);
      }
    }
  }
  return document;
}

// ---------- 1. 数据文件 ----------
const runtimeLinks = validateLinks('HTML/data/links.json');
const defaultLinks = validateLinks('HTML/data/links.json.default');
if (runtimeLinks && defaultLinks && JSON.stringify(runtimeLinks) !== JSON.stringify(defaultLinks)) {
  // 本地开发可将 links.json 替换为私有数据，并设置 LNP_ALLOW_PRIVATE_LINKS=1 跳过该检查；
  // CI 与默认环境保持严格：公开仓库绝不允许出现私有地址。
  if (process.env.LNP_ALLOW_PRIVATE_LINKS === '1') {
    warnings.push('HTML/data/links.json 与公开示例不一致（已按 LNP_ALLOW_PRIVATE_LINKS=1 跳过，切勿提交）');
  } else {
    errors.push('HTML/data/links.json 必须保持为公开示例；私有地址请保存在浏览器或部署卷中');
  }
}

readJSON('HTML/manifest.webmanifest');

const catalogDefault = readJSON('HTML/data/catalog.json.default');
if (catalogDefault && (!Array.isArray(catalogDefault.mcpServers) || !Array.isArray(catalogDefault.skills))) {
  errors.push('HTML/data/catalog.json.default: mcpServers / skills 必须是数组');
}

// ---------- 2. 版本一致性：package.json 的版本必须同步到所有发版引用点 ----------
const pkg = readJSON('package.json');
const version = pkg?.version;
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  errors.push('package.json: version 必须是 X.Y.Z');
} else {
  const references = [
    ['Dockerfile', new RegExp('LABEL version="' + escapeRegExp(version) + '"')],
    ['HTML/js/main.js', new RegExp("const currentVersion = '" + escapeRegExp(version) + "';")],
    ['HTML/sw.js', new RegExp("const CACHE_VERSION = 'lnp-v" + escapeRegExp(version) + "';")],
    // 关于页面里的静态版本号：main.js 启动后会覆盖它，「AI 收集」面板也会读它
    ['HTML/index.html', new RegExp('id="current-version">' + escapeRegExp(version) + '<')]
  ];
  for (const [file, pattern] of references) {
    if (!pattern.test(read(file))) {
      errors.push('版本不一致: ' + file + ' 未同步到 ' + version + '（package.json 为准）');
    }
  }
  // 资源缓存参数：index.html 与 sw.js 里所有 ?v= 必须等于当前版本
  for (const file of ['HTML/index.html', 'HTML/sw.js']) {
    for (const match of read(file).matchAll(/\?v=([0-9.]+)/g)) {
      if (match[1] !== version) {
        errors.push(`${file}: 缓存参数 ?v=${match[1]} 未同步到 ${version}`);
        break;
      }
    }
  }
  for (const file of ['README.md', 'README.zh-CN.md']) {
    for (const match of read(file).matchAll(/Version-(\d+(?:\.\d+)+)-/g)) {
      if (match[1] !== version) errors.push(`${file}: 版本徽章 Version-${match[1]} 未同步到 ${version}`);
    }
  }
  // 关于页的更新记录必须包含当前版本（发版时跑 scripts/build-about-changelog.mjs）
  const aboutChangelog = read('HTML/js/about-changelog.js');
  const latestRelease = aboutChangelog.match(/"version":\s*"([\d.]+)"/);
  if (!latestRelease || latestRelease[1] !== version) {
    errors.push(`HTML/js/about-changelog.js: 最新更新记录是 ${latestRelease?.[1] || '空'}，未同步到 ${version}（运行 node scripts/build-about-changelog.mjs）`);
  }
}

// ---------- 3. 写死的测试数量 ----------
// 测试文件里的用例全部是行首的 test('…') 调用，按这个口径计数，与 node --test 报告的 tests 数一致
const testDirectory = join(root, 'scripts', 'test');
const testCount = readdirSync(testDirectory)
  .filter(file => file.endsWith('.test.mjs'))
  .reduce((sum, file) => sum + [...readFileSync(join(testDirectory, file), 'utf8').matchAll(/^test\s*\(/gm)].length, 0);
if (testCount === 0) errors.push('scripts/test/*.test.mjs: 没有发现任何 test() 用例');
const hardcodedCounts = [
  ...['README.md', 'README.zh-CN.md'].flatMap(file => [...read(file).matchAll(/Tests-(\d+)/g)].map(match => [file, match[1]])),
  ...['README.md', 'README.zh-CN.md', 'HTML/index.html'].flatMap(file => [...read(file).matchAll(/(\d+)\s*(?:项单元测试|unit tests)/g)].map(match => [file, match[1]]))
];
for (const [file, count] of hardcodedCounts) {
  if (Number(count) !== testCount) errors.push(`${file}: 写死的测试数量 ${count} 与实际的 ${testCount} 不一致`);
}

// ---------- 4. 经典脚本共享全局词法环境：同名顶层 const/let 会让后加载的脚本整体解析失败 ----------
{
  const declared = new Map();
  const scriptFiles = readdirSync(join(root, 'HTML/js')).filter(file => file.endsWith('.js'));
  for (const file of scriptFiles) {
    const source = readFileSync(join(root, 'HTML/js', file), 'utf8');
    for (const match of source.matchAll(/^(const|let)\s+([A-Za-z_$][\w$]*)/gm)) {
      const name = match[2];
      if (declared.has(name)) {
        errors.push(`HTML/js/${file}: 顶层 ${match[1]} ${name} 与 ${declared.get(name)} 重复声明（经典脚本共享全局词法环境）`);
      } else {
        declared.set(name, 'HTML/js/' + file);
      }
    }
  }
}

// ---------- 5. index.html 的本地资源引用 ----------
const html = read('HTML/index.html');
const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
for (const reference of references) {
  if (/^(?:https?:|data:|#|mailto:|tel:)/i.test(reference)) continue;
  const cleanReference = reference.split(/[?#]/, 1)[0];
  if (!cleanReference) continue;
  const target = normalize(join(htmlRoot, cleanReference));
  const relFromRoot = relative(htmlRoot, target);
  if (relFromRoot.startsWith('..') || isAbsolute(relFromRoot)) {
    errors.push(`HTML/index.html: 资源路径越界 ${reference}`);
    continue;
  }
  try {
    if (!statSync(target).isFile()) errors.push(`HTML/index.html: 资源不是文件 ${reference}`);
  } catch {
    errors.push(`HTML/index.html: 资源不存在 ${reference}`);
  }
}

// Service Worker 的预缓存清单必须覆盖上面这些引用。addAll 是整体成败，而且首次离线打开时
// 页面只能用预缓存里的文件：曾经漏掉 main.js 等 13 个脚本，离线时页面直接初始化不了。
{
  const shell = [...read('HTML/sw.js').matchAll(/^\s*'\.\/([^']*)'/gm)].map(match => match[1]);
  const localReferences = references.filter(reference => !/^(?:https?:|data:|#|mailto:|tel:)/i.test(reference));
  const shellSet = new Set(shell);
  for (const reference of localReferences) {
    if (!shellSet.has(reference)) errors.push(`HTML/sw.js: 预缓存清单缺少 index.html 引用的资源 ${reference}`);
  }
  const referenceSet = new Set(localReferences);
  for (const entry of shell) {
    const file = entry.split(/[?#]/, 1)[0];
    if (file) {
      try {
        if (!statSync(join(htmlRoot, file)).isFile()) errors.push(`HTML/sw.js: 预缓存清单里的 ${entry} 不是文件`);
      } catch {
        errors.push(`HTML/sw.js: 预缓存清单里的 ${entry} 不存在`);
      }
    }
    // 入口文档、字体、图标等不被 index.html 直接引用的文件允许出现在清单里
    if (file && file !== 'index.html' && !referenceSet.has(entry) && !file.startsWith('assets/')) {
      errors.push(`HTML/sw.js: 预缓存清单里的 ${entry} 没有被 index.html 引用`);
    }
  }
}

// ---------- 6. Docker 镜像里的模块依赖 ----------
// serve.mjs 曾新增了一个 import，而 Dockerfile 的 COPY 清单没有跟上：镜像能构建成功，容器一启动就报
// 找不到模块。CI 只构建不运行，所以一直没发现。这里按清单核对每个脚本的本地 import。
{
  const dockerfile = read('Dockerfile');
  const copied = new Set();
  for (const match of dockerfile.matchAll(/^COPY\s+(.+)$/gm)) {
    const parts = match[1].trim().split(/\s+/);
    const destination = parts.pop();
    if (!destination.startsWith('./scripts/')) continue;
    for (const source of parts) copied.add(source.replace(/^scripts\//, ''));
  }
  if (!copied.size) errors.push('Dockerfile: 没有找到拷贝 scripts/ 下脚本的 COPY 指令');
  const scriptsRoot = join(root, 'scripts');
  for (const file of copied) {
    if (!existsSync(join(scriptsRoot, file))) {
      errors.push(`Dockerfile: 要拷贝的 scripts/${file} 不存在`);
      continue;
    }
    for (const match of readFileSync(join(scriptsRoot, file), 'utf8').matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = relative(scriptsRoot, resolve(dirname(join(scriptsRoot, file)), match[1])).replace(/\\/g, '/');
      if (!copied.has(target)) {
        errors.push(`Dockerfile: ${file} 依赖 ${target}，但它没有被 COPY 进镜像（容器启动时会报找不到模块）`);
      }
    }
  }
  const command = dockerfile.match(/^CMD\s+\[([^\]]+)\]/m);
  if (command) {
    const entry = [...command[1].matchAll(/"([^"]+)"/g)].map(match => match[1]).find(argument => argument.startsWith('scripts/'));
    if (entry && !copied.has(entry.slice('scripts/'.length))) errors.push(`Dockerfile: 启动命令用到的 ${entry} 没有 COPY 进镜像`);
  }
}

// ---------- 7. 语法检查（自动发现，不维护手写清单） ----------
const scriptsDirectory = join(root, 'scripts');
const scriptFiles = [
  ...readdirSync(join(root, 'HTML', 'js')).filter(file => file.endsWith('.js')).map(file => 'HTML/js/' + file),
  'HTML/sw.js',
  ...readdirSync(scriptsDirectory).filter(file => file.endsWith('.mjs')).map(file => 'scripts/' + file),
  ...readdirSync(join(scriptsDirectory, 'test')).filter(file => file.endsWith('.mjs')).map(file => 'scripts/test/' + file)
].sort();
for (const relativePath of scriptFiles) {
  const result = spawnSync(process.execPath, ['--check', join(root, relativePath)], { encoding: 'utf8' });
  if (result.status !== 0) errors.push(`${relativePath}: JavaScript 语法检查失败\n${result.stderr.trim()}`);
}

// ---------- 8. 安装脚本 ----------
// sh -n 只检查第一个文件参数，必须逐个调用
const shell = process.platform === 'win32' && existsSync('C:/Program Files/Git/bin/sh.exe') ? 'C:/Program Files/Git/bin/sh.exe' : 'sh';
for (const file of ['install.sh', 'docker/10-init-links-json.sh']) {
  const shellCheck = spawnSync(shell, ['-n', join(root, file)], { encoding: 'utf8' });
  if (shellCheck.status !== 0) errors.push(`${file}: ${shellCheck.error?.message || shellCheck.stderr?.trim() || 'Shell 语法检查失败'}`);
}

// install.ps1：Windows PowerShell 5.1 用 -File 运行时靠 BOM 识别 UTF-8（没有 BOM 中文会乱码甚至解析失败）；
// 而 irm 取回的内容不去掉 BOM，所以既不能有 param() 块，第一行还得是那条提示性注释。详见该文件头部说明。
{
  const installer = join(root, 'install.ps1');
  const bytes = readFileSync(installer);
  const source = bytes.toString('utf8');
  if (!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) {
    errors.push('install.ps1: 必须以 UTF-8 带 BOM 保存');
  }
  if (!/^\uFEFF#[^\s#]/.test(source)) {
    errors.push('install.ps1: 第一行必须是紧跟 BOM、# 后不带空格的提示性注释');
  }
  if (/^\s*param\s*\(/m.test(source)) {
    errors.push('install.ps1: 不能使用 param() 块（BOM 未被去掉时整个脚本会解析失败），参数由 $args 手工解析');
  }
  // 在 Windows 上用系统自带的 PowerShell 做一次真实解析：按文件（-File 方式）和按带 BOM 的文本（irm 方式）
  if (process.platform === 'win32') {
    const parse = [
      "$ErrorActionPreference = 'Stop'",
      '$path = $env:LNP_INSTALL_PS1',
      '$t = $null; $e = $null',
      '$null = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$t, [ref]$e)',
      '$fileErrors = $e.Count',
      '$text = (New-Object System.Text.UTF8Encoding($false)).GetString([System.IO.File]::ReadAllBytes($path))',
      '$t = $null; $e = $null',
      '$null = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$t, [ref]$e)',
      'if ($fileErrors -or $e.Count) { Write-Output ("parse errors: file=" + $fileErrors + " text=" + $e.Count); $e | ForEach-Object { Write-Output $_.Message }; exit 1 }'
    ].join('\n');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', parse], {
      encoding: 'utf8', env: { ...process.env, LNP_INSTALL_PS1: installer }
    });
    if (result.error) warnings.push(`install.ps1: 无法调用 PowerShell 做解析检查（${result.error.message}）`);
    else if (result.status !== 0) errors.push(`install.ps1: PowerShell 解析失败\n${(result.stdout || '').trim() || (result.stderr || '').trim()}`);
  }
}

if (warnings.length > 0) console.warn(warnings.join('\n'));

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log(`验证通过：${runtimeLinks.links.length} 个公开示例链接，${references.length} 个 HTML 资源引用，${scriptFiles.length} 个脚本语法检查，${testCount} 项测试。`);
