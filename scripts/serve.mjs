// 零依赖静态服务器 + REST API：npm run serve 后访问 http://127.0.0.1:8080
// 用法：node scripts/serve.mjs [端口]，默认 8080，根目录为 HTML/
//
// REST API（/api/links）：
//   GET    /api/links          列出全部链接
//   POST   /api/links          新增链接（JSON body: {name, url, category, tag}）
//   PUT    /api/links/:id      更新链接（JSON body: 同上，部分字段可省略）
//   DELETE /api/links/:id      删除链接
//   POST   /api/links/import   批量导入（JSON body: {links: [...]}，只增不删）
//
// 安全：API 默认绑定 SERVE_HOST（默认 :: 双栈）；部署到公网时建议
// 前置代理限制 /api/ 路径，或设 SERVE_HOST=127.0.0.1。
import { configRevision, readConfigFile, readJsonFile, writeConfigFile, validateSharedConfig } from './config-store.mjs';
import { createCatalogService } from './catalog-service.mjs';
import { scanLocalServices } from './scan-local.mjs';
import { parseHostHeader } from './host-network.mjs';
import { isContainerGatewayIp, isVirtualAddress } from './net-rules.mjs';
import { loadOrCreateToken, rotateToken, tokenMatches, extractToken } from './api-token.mjs';
import { ensureHost, findHost, migrateHostRegistry, normalizeHosts } from './hosts.mjs';
import { isServiceLink, normalizeServiceLink, serviceIdentity } from './service-meta.mjs';
import { syncSkillsRepo, scanSkills, safeRelativePath } from './skills-repo.mjs';
import { faviconCacheKey, isAllowedFaviconTarget, originOf, registeredOrigins, resolveServiceIcon, rewriteLoopbackTarget } from './favicon-service.mjs';
import { networkInterfaces, hostname } from 'node:os';
import { connect } from 'node:net';
import { writeFile, mkdir, copyFile, constants, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { stat, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, normalize, resolve, relative, isAbsolute, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { format } from 'node:util';

// 设置了 LNP_LOG_FILE 时（scripts/manage.mjs 和登录自启脚本都以隐藏窗口启动本服务），没有控制台可写：
// 日志和崩溃信息写进文件，`manage logs` 与启动失败时的提示读的都是它
let flushThenExit = code => process.exit(code);
function attachFileLog(file) {
  const stream = createWriteStream(file, { flags: 'a' });
  const write = level => (...parts) => { stream.write(`[${new Date().toISOString()}] ${level} ${format(...parts)}\n`); };
  console.log = write('INFO');
  console.warn = write('WARN');
  console.error = write('ERROR');
  // 写完再退出，否则进程一退，缓冲里的崩溃信息就丢了
  flushThenExit = code => stream.end(() => process.exit(code));
  const bail = label => error => {
    console.error(label, error?.stack || error);
    flushThenExit(1);
  };
  process.on('uncaughtException', bail('未捕获的异常'));
  process.on('unhandledRejection', bail('未处理的 Promise 拒绝'));
}
if (process.env.LNP_LOG_FILE) attachFileLog(process.env.LNP_LOG_FILE);

const root = resolve(fileURLToPath(new URL('..', import.meta.url)), 'HTML');
const dataRoot = resolve(process.env.LNP_DATA_DIR || join(root, 'data'));
const linksJsonPath = join(dataRoot, 'links.json');
const blockedIpsPath = join(dataRoot, 'blocked-ips.json');
const catalogService = createCatalogService({ dataRoot, defaultCatalogPath: join(root, 'data/catalog.json.default') });
// 写接口令牌：外部 AI / 脚本带 Authorization: Bearer <token> 即可写入，不需要文件权限
let apiToken = loadOrCreateToken(dataRoot);

const portArgument = process.argv[2];
const port = portArgument === undefined ? 8080 : Number(portArgument);
// 端口参数写错时直接报错退出，而不是悄悄退回 8080（可能正好撞上别的服务）
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`端口无效：${portArgument}（用法：node scripts/serve.mjs [端口，1-65535]）`);
  flushThenExit(2);
}
const bindHost = process.env.SERVE_HOST || '::';
// 容器实例：网卡是 Docker 网桥，不能把 172.x 当成对外地址
const isContainer = process.env.LNP_CONTAINER === '1' || existsSync('/.dockerenv');

// Docker 镜像只带运行必需的文件，可能没有 package.json；读不到时报告 unknown，不让接口 500
async function packageVersion() {
  try { return (await readJsonFile(join(root, '..', 'package.json'))).version; }
  catch { return 'unknown'; }
}

await mkdir(dataRoot, { recursive: true });
try { await copyFile(join(root, 'data', 'links.json.default'), linksJsonPath, constants.COPYFILE_EXCL); }
catch (error) { if (error.code !== 'EEXIST') throw error; }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  // Skills 仓库常见文件：浏览 / 下载时给正确的 Content-Type
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
  '.pdf': 'application/pdf'
};

// ================= 链接数据操作 =================
async function loadLinks() {
  try {
    const data = await readJsonFile(linksJsonPath);
    return Array.isArray(data.links) ? data.links : [];
  } catch (error) { throw new Error('读取链接配置失败: ' + error.message); }
}

async function saveLinks(links, hosts) {
  const doc = await readConfigFile(linksJsonPath);
  const next = { ...doc, links };
  if (Array.isArray(hosts)) next.settings = { ...(doc.settings || {}), hosts };
  await writeConfigFile(linksJsonPath, next);
}

// 写接口统一的主机关联：带有效 hostId 就清掉旧 device；只有 device 的按主机名补建主机。
function attachHost(hosts, link) {
  if (!link) return link;
  const existing = typeof link.hostId === 'string' ? findHost(hosts, { id: link.hostId }) : null;
  if (existing) {
    link.hostId = existing.id;
    delete link.device;
    return link;
  }
  delete link.hostId;
  const device = String(link.device || '').trim().slice(0, 80);
  if (!device) return link;
  const { host } = ensureHost(hosts, { name: device, hostname: device });
  link.hostId = host.id;
  delete link.device;
  return link;
}

// ================= Skills 仓库（v1.75） =================
// 把 GitHub 上的 skills 仓库同步到 <数据目录>/skills-repo，由 /skills/ 对外提供，
// 其他设备拿到的就是导航页地址，而不是某台机器上的本地路径。
const SKILLS_REPO_FILE = 'skills-repo.json';
const SKILLS_REPO_DIR = 'skills-repo';
const SKILLS_REPO_DEFAULTS = {
  repo: '', branch: 'main', token: '', autoImport: true,
  lastSyncAt: '', lastCommit: '', skillCount: 0, lastError: ''
};

async function readSkillsRepoConfig() {
  try { return { ...SKILLS_REPO_DEFAULTS, ...(await readJsonFile(join(dataRoot, SKILLS_REPO_FILE))) }; }
  catch { return { ...SKILLS_REPO_DEFAULTS }; }
}

async function writeSkillsRepoConfig(config) {
  await writeConfigFile(join(dataRoot, SKILLS_REPO_FILE), config);
}

// token 只留在服务端，接口只回 hasToken
function publicSkillsRepoConfig(config) {
  const { token, ...rest } = config;
  return { ...rest, hasToken: Boolean(token) };
}

// 复制给别人用的地址：优先浏览器实际访问的 Host；回环只对本机有效，改用局域网 / Tailscale
function publicBaseUrl(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const loopback = !name || /^(127\.|localhost$|::1$)/i.test(name);
  if (host && !loopback) {
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
    return proto + '://' + host;
  }
  const list = listeningAddresses();
  const preferred = list.find(item => item.family === 'IPv4' && item.label === '局域网')
    || list.find(item => item.family === 'IPv4' && item.label === 'Tailscale');
  return preferred ? preferred.url : (host ? 'http://' + host : `http://127.0.0.1:${port}`);
}

function skillUrlPath(dir) {
  return dir && dir !== '.' ? dir.split('/').map(encodeURIComponent).join('/') + '/' : '';
}

// 同步后把仓库里的技能写进导航：catalogKey 标记来源，重复同步只更新不重复添加；
// 仓库里已删除的技能同时从导航移除，手写的 skill 条目不受影响。
async function importRepoSkills(skills, baseUrl) {
  const doc = await readConfigFile(linksJsonPath);
  const links = Array.isArray(doc.links) ? doc.links : [];
  const hosts = normalizeHosts(doc.settings?.hosts);
  const hostInfo = hostname();
  const { host } = ensureHost(hosts, { name: hostInfo, hostname: hostInfo });
  let nextId = links.length ? Math.max(...links.map(link => Number(link.ID) || 0)) + 1 : 1;
  let added = 0;
  let updated = 0;
  let removed = 0;
  const seen = new Set();
  for (const skill of skills) {
    const catalogKey = 'skills-repo:' + skill.dir;
    seen.add(catalogKey);
    const payload = {
      name: skill.name,
      kind: 'skill',
      catalogKey,
      copyValue: baseUrl + '/skills/' + skillUrlPath(skill.dir),
      category: 'Skills',
      description: String(skill.description || '').slice(0, 120),
      hostId: host.id,
      enabled: true
    };
    const existing = links.find(link => link.catalogKey === catalogKey);
    if (existing) {
      Object.assign(existing, payload);
      updated++;
    } else {
      links.push({ ID: nextId++, ...payload });
      added++;
    }
  }
  for (let index = links.length - 1; index >= 0; index--) {
    const key = String(links[index].catalogKey || '');
    if (key.startsWith('skills-repo:') && !seen.has(key)) {
      links.splice(index, 1);
      removed++;
    }
  }
  await saveLinks(links, hosts);
  return { added, updated, removed };
}

async function readSkillsFromDisk() {
  const files = [];
  async function walk(dir, prefix = '') {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (rel.split('/').length < 8) await walk(join(dir, entry.name), rel);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const info = await stat(join(dir, entry.name));
        if (info.size > 1024 * 1024) continue;
        files.push({ path: rel, data: await readFile(join(dir, entry.name)) });
      } catch { /* 读不了就跳过 */ }
    }
  }
  await walk(join(dataRoot, SKILLS_REPO_DIR));
  return scanSkills(files);
}

function isValidUrl(u) {
  try {
    const parsed = new URL(u);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch { return false; }
}

// 只做 TCP 三次握手，超时 900ms；不发送任何数据，也不读取 banner。
function tcpProbe(host, port, timeoutMs = 900) {
  return new Promise(resolve => {
    const start = Date.now();
    let done = false;
    let socket;
    const finish = ok => {
      if (done) return;
      done = true;
      try { socket?.destroy(); } catch { /* 已断开 */ }
      resolve(ok ? Math.max(1, Date.now() - start) : null);
    };
    try { socket = connect({ host, port }); }
    catch { finish(false); return; }
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

// 0.0.0.0 / :: / [::] 只是监听地址，不是可访问地址；导入时统一改写为 127.0.0.1
function normalizeUnroutableHost(value) {
  try {
    const parsed = new URL(value);
    if (!['0.0.0.0', '[::]', '::'].includes(parsed.hostname)) return value;
    return parsed.protocol + '//127.0.0.1' +
      (parsed.port ? ':' + parsed.port : '') +
      parsed.pathname + parsed.search + parsed.hash;
  } catch (error) {
    return value;
  }
}

function normalizeLink(input) {
  if (!input || typeof input !== 'object') return null;
  // 端口服务（MySQL / SSH / Redis…）没有网页地址：走独立白名单，
  // normalizeServiceLink 只返回允许字段，password / token / secret 之类一律丢弃。
  if (input.kind === 'service') return normalizeServiceLink(input);
  const name = String(input.name || '').trim();
  // AI 模型条目：地址继承所属服务，本身不需要 url；必须有 model + serviceId
  if (input.kind === 'ai' && String(input.model || '').trim()) {
    const model = String(input.model).trim().slice(0, 120);
    const serviceId = input.serviceId;
    if (!name || serviceId === undefined || serviceId === null || !String(serviceId).trim()) return null;
    return {
      name,
      kind: 'ai',
      model,
      serviceId: typeof serviceId === 'number' ? serviceId : String(serviceId).trim(),
      ...(input.description !== undefined ? { description: String(input.description).slice(0, 120) } : {}),
      ...(input.remarks !== undefined ? { remarks: String(input.remarks) } : {}),
      ...(input.device !== undefined ? { device: String(input.device).slice(0, 80) } : {}),
      ...(input.hostId !== undefined ? { hostId: String(input.hostId).slice(0, 40) } : {}),
      kind: 'ai',
      ...(input.enabled !== undefined ? { enabled: input.enabled !== false } : {}),
      category: String(input.category || 'AI').trim() || 'AI',
      tag: String(input.tag || '模型').trim()
    };
  }
  const urls = Array.isArray(input.urls) ? input.urls : null;
  if (urls && urls.some(item => !item || !isValidUrl(item.address))) return null;
  const url = normalizeUnroutableHost(String(input.url || input.address || urls?.[0]?.address || '').trim());
  const resource = ['mcp', 'skill'].includes(input.kind) && String(input.copyValue || '').trim();
  if (!name || (!resource && (!url || !isValidUrl(url))) || (url && !isValidUrl(url))) return null;
  return {
    name,
    ...(urls ? { urls: urls.map((item, index) => ({ ...item, address: normalizeUnroutableHost(String(item.address || '').trim()), priority: Number(item.priority) || index + 1 })) } : url ? { url } : { urls: [] }),
    ...(input.copyValue !== undefined ? { copyValue: String(input.copyValue) } : {}),
    ...(input.catalogKey !== undefined ? { catalogKey: String(input.catalogKey) } : {}),
    ...(input.remarks !== undefined ? { remarks: String(input.remarks) } : {}),
    // 卡片上的一句话说明与运行设备（API 导入 / AI 收集会带）
    ...(input.description !== undefined ? { description: String(input.description).slice(0, 120) } : {}),
    ...(input.device !== undefined ? { device: String(input.device).slice(0, 80) } : {}),
    ...(input.hostId !== undefined ? { hostId: String(input.hostId).slice(0, 40) } : {}),
    ...(input.kind !== undefined ? { kind: String(input.kind) } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled !== false } : {}),
    category: String(input.category || '未分类').trim() || '未分类',
    tag: String(input.tag || '').trim(),
    thumbnail: String(input.thumbnail || '').trim()
  };
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const MAX_BODY_BYTES = 1024 * 1024;

// 空请求体解析为 undefined；超限后继续把请求读完但不保存，保证客户端能收到 413 而不是连接被重置
function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    let data = '';
    let overflow = false;
    req.on('data', chunk => {
      if (overflow) return;
      data += chunk;
      if (data.length > MAX_BODY_BYTES) { data = ''; overflow = true; }
    });
    req.on('end', () => {
      if (overflow) { reject(new Error('body too large')); return; }
      if (data === '') { resolvePromise(undefined); return; }
      try { resolvePromise(JSON.parse(data)); } catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

// ================= 服务自身 Logo 代理 =================
// 同一 origin 的并发请求只抓一次；成功缓存 6h、失败缓存 10min，避免离线服务被反复探测。
// r 参数（前端「重新获取图标」时递增）参与 key，点一次只重抓一次，而不是每次渲染都重抓。
const faviconCache = new Map();
const FAVICON_TTL_OK = 6 * 60 * 60 * 1000;
const FAVICON_TTL_FAIL = 10 * 60 * 1000;
const FAVICON_CACHE_LIMIT = 300;

async function serveFavicon(res, target, bust, selfHost) {
  let origins;
  try { origins = registeredOrigins(await loadLinks()); }
  catch (error) { json(res, 500, { error: '读取链接配置失败: ' + error.message }); return; }
  // 白名单是关键安全边界：只允许配置里已登记的服务，且不能是导航页自己。
  // 浏览器选的首选地址可能是 127.0.0.1，而代理在服务端（容器里回环是容器自己）：
  // 先把回环目标改写成同端口、已登记的非回环地址，再校验与缓存。
  const resolvedTarget = rewriteLoopbackTarget(target, origins);
  if (!isAllowedFaviconTarget(resolvedTarget, origins, [selfHost])) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('favicon target not allowed');
    return;
  }
  const key = faviconCacheKey(originOf(resolvedTarget)) + (bust ? ':' + String(bust).slice(0, 20) : '');
  let entry = faviconCache.get(key);
  const ttl = entry && !entry.pending ? (entry.result ? FAVICON_TTL_OK : FAVICON_TTL_FAIL) : Infinity;
  if (entry && Date.now() - entry.at > ttl) { faviconCache.delete(key); entry = null; }

  let result;
  if (entry) {
    result = await (entry.pending || Promise.resolve(entry.result));
  } else {
    const pending = resolveServiceIcon(resolvedTarget, { origins, blockedHosts: [selfHost] });
    faviconCache.set(key, { at: Date.now(), pending });
    try { result = await pending; } catch { result = null; }
    faviconCache.set(key, { at: Date.now(), result });
    if (faviconCache.size > FAVICON_CACHE_LIMIT) {
      [...faviconCache.keys()].slice(0, Math.floor(FAVICON_CACHE_LIMIT / 2)).forEach(item => faviconCache.delete(item));
    }
  }
  if (!result) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('no favicon');
    return;
  }
  res.writeHead(200, {
    'Content-Type': result.contentType,
    'Content-Length': result.body.length,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(result.body);
}

// ================= API 路由 =================
// body 由入口统一读完传入（见下方「请求体在入队之前读完」）
async function handleApi(req, res, pathname, body) {
  // GET /api/favicon?url=<origin>&r=<可选刷新序号> —— 同源回传服务自身声明的图标。
  // 只读、不走写队列、不需要令牌（和 /api/config 一样），但目标必须来自链接白名单。
  if (req.method === 'GET' && pathname === '/api/favicon') {
    const query = new URL(req.url, 'http://localhost').searchParams;
    await serveFavicon(res, query.get('url') || '', query.get('r') || '', req.headers.host);
    return true;
  }
  if (pathname === '/api/config') {
    const doc = await readConfigFile(linksJsonPath);
    const revision = configRevision(doc);
    if (req.method === 'GET') {
      json(res, 200, { ...doc, revision });
      return true;
    }
    if (req.method === 'PUT') {
      if (req.headers['if-match'] !== revision) {
        json(res, 409, { error: '服务器配置已变化，请重新读取', revision });
        return true;
      }
      let config;
      try { config = validateSharedConfig(body, doc); }
      catch (error) { json(res, 400, { error: error.message }); return true; }
      // 防误清空：非空配置不能被空数组静默覆盖（客户端加载竞态曾导致过）。
      // 用户主动「清空全部链接」会带 X-Allow-Empty: 1。
      if (doc.links.length > 0 && config.links.length === 0 && req.headers['x-allow-empty'] !== '1') {
        json(res, 409, { error: '拒绝把非空配置覆盖为空；如确需清空，请在设置 → 数据 → 清空全部链接中操作' });
        return true;
      }
      const next = { ...doc, ...config };
      await writeConfigFile(linksJsonPath, next);
      json(res, 200, { revision: configRevision(next), total: next.links.length });
      return true;
    }
  }
  if (req.method === 'GET' && pathname === '/api/catalog') {
    json(res, 200, await catalogService.readCatalog());
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/catalog/scan') {
    try { json(res, 200, await catalogService.scanCatalog()); }
    catch (error) { json(res, 500, { error: error.message || '扫描失败' }); }
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/catalog/inspect') {
    try { json(res, 200, await catalogService.inspect(body)); }
    catch (error) { json(res, error.code === 'not_found' ? 404 : 400, { error: error.message, code: error.code || 'inspection' }); }
    return true;
  }
  // ================= Skills 仓库 =================
  // GET  /api/skills/repo  读取配置（token 只回 hasToken）
  // PUT  /api/skills/repo  保存仓库 / 分支 / Token / 自动导入
  // POST /api/skills/sync  拉取 GitHub 仓库并（可选）生成导航条目
  // GET  /api/skills/list  列出已同步的技能
  if (pathname === '/api/skills/repo') {
    const config = await readSkillsRepoConfig();
    if (req.method === 'GET') { json(res, 200, publicSkillsRepoConfig(config)); return true; }
    if (req.method === 'PUT') {
      const next = { ...config };
      if (typeof body?.repo === 'string') next.repo = body.repo.trim();
      if (typeof body?.branch === 'string') next.branch = body.branch.trim() || 'main';
      if (body?.token === null) next.token = '';
      else if (typeof body?.token === 'string' && body.token.trim()) next.token = body.token.trim();
      if (typeof body?.autoImport === 'boolean') next.autoImport = body.autoImport;
      await writeSkillsRepoConfig(next);
      json(res, 200, publicSkillsRepoConfig(next));
      return true;
    }
  }
  if (req.method === 'POST' && pathname === '/api/skills/sync') {
    const config = await readSkillsRepoConfig();
    if (!config.repo) { json(res, 400, { error: '请先填写 Skills 仓库（owner/repo）' }); return true; }
    try {
      const result = await syncSkillsRepo({
        dataRoot,
        repo: config.repo,
        branch: config.branch,
        token: config.token,
        apiBase: process.env.LNP_SKILLS_API_BASE || 'https://api.github.com'
      });
      const baseUrl = publicBaseUrl(req);
      const imported = config.autoImport
        ? await importRepoSkills(result.skills, baseUrl)
        : { added: 0, updated: 0, removed: 0 };
      const next = {
        ...config,
        lastSyncAt: new Date().toISOString(),
        skillCount: result.skills.length,
        lastError: ''
      };
      await writeSkillsRepoConfig(next);
      json(res, 200, {
        ok: true,
        repo: result.repo,
        branch: result.branch,
        fileCount: result.fileCount,
        baseUrl,
        imported,
        skills: result.skills.map(skill => ({
          ...skill,
          url: baseUrl + '/skills/' + skillUrlPath(skill.dir)
        }))
      });
    } catch (error) {
      const next = { ...config, lastSyncAt: new Date().toISOString(), lastError: String(error.message || error) };
      await writeSkillsRepoConfig(next);
      json(res, 502, { error: next.lastError });
    }
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/skills/list') {
    const config = await readSkillsRepoConfig();
    json(res, 200, {
      repo: config.repo,
      branch: config.branch,
      lastSyncAt: config.lastSyncAt,
      skills: await readSkillsFromDisk()
    });
    return true;
  }
  // POST /api/scan —— 设置面板「本机服务扫描」按钮的服务端执行入口。
  // 只读扫描（netstat/tasklist/docker），返回服务清单并标注哪些地址已存在；入库走 /api/links/import。
  // 扫描要跑好几秒，且不写任何文件，所以不进写队列，免得拖住期间的保存操作。
  if (req.method === 'POST' && pathname === '/api/scan') {
    const query = body || {};
    // limit 缺省、为空或非法时表示不限制：不能让 null 经 Number() 变成 0 而把结果清空
    const requestedLimit = Number(query.limit);
    try {
      const { lanAddresses, services, portServices } = await scanLocalServices({
        probe: query.probe === true,
        deep: query.deep === true,
        exclude: Array.isArray(query.exclude) ? query.exclude.map(Number) : [],
        limit: query.limit != null && query.limit !== '' && Number.isInteger(requestedLimit) && requestedLimit > 0
          ? requestedLimit
          : undefined
      });
      const links = await loadLinks();
      const addressesOf = link => (link.urls || [{ address: link.url }]).map(item => item.address).filter(Boolean);
      const existing = new Set(links.flatMap(addressesOf));
      const existingPorts = new Set(links.filter(isServiceLink).map(item => `${String(item.protocol || 'tcp').toLowerCase()}:${item.port}`));
      const scanHostname = isContainer ? (hostSnapshot()?.hostname || hostname()) : hostname();
      json(res, 200, {
        lanAddresses,
        device: scanHostname,
        services: services.map(service => ({ ...service, exists: service.urls.some(url => existing.has(url.address)) })),
        // 非 HTTP 端口（MySQL / SSH / Redis…）也能被收集并导入
        portServices: (portServices || []).map(service => ({
          ...service, device: scanHostname,
          exists: existingPorts.has(`${String(service.protocol || 'tcp').toLowerCase()}:${service.port}`)
        }))
      });
    } catch (error) { json(res, 500, { error: error.message || '扫描失败' }); }
    return true;
  }
  // POST /api/service/inspect —— 端口服务详情里的「检测连通性」。
  // 目标只能来自 links.json 已登记的 service 条目 + 宿主机网络快照，接口不接受任意 host/port，
  // 否则会变成 SSRF；只做 TCP connect，不发任何数据、不抓 banner。
  if (req.method === 'POST' && pathname === '/api/service/inspect') {
    try {
      const links = await loadLinks();
      const wanted = String(body?.linkId ?? body?.id ?? '').trim();
      const link = links.find(item => String(item.ID) === wanted);
      if (!isServiceLink(link)) { json(res, 404, { error: '端口服务不存在' }); return true; }
      const port = Number(link.port);
      // listen 可能是 0.0.0.0 / 127.0.0.1 / 10.0.0.5 / *:3306 / [::]:3306
      const listenHost = String(link.listen || '').trim()
        .replace(/^\[|\]$/g, '').replace(/:\d+$/, '').replace(/^\*|:$/g, '');
      const snapshot = isContainer ? hostSnapshot() : null;
      const snapshotHost = snapshot?.addresses?.[0]?.address || '';
      let target = listenHost && !/^(0\.0\.0\.0|127\.0\.0\.1|localhost|::1|::)$/i.test(listenHost) ? listenHost : '';
      if (!target) target = isContainer ? snapshotHost : '127.0.0.1';
      if (!target) { json(res, 200, { state: 'unknown', message: '容器内没有宿主机地址快照，无法从容器回环检测', port }); return true; }
      const ms = await tcpProbe(target, port);
      json(res, 200, {
        state: ms === null ? 'offline' : 'online', ms, target, port,
        checkedAt: new Date().toISOString(),
        message: ms === null ? '端口未响应（可能只对宿主机本机开放）' : `TCP 可连接 · ${ms}ms`
      });
    } catch (error) { json(res, 500, { error: error.message || '检测失败' }); }
    return true;
  }
  // ---- 服务管理（设置 → 服务）：监听地址 / 在线会话 / IP 黑名单 ----
  if (req.method === 'GET' && pathname === '/api/server/status') {
    // 服务管理只需核对 PID，跳过网卡、历史访问地址和宿主机信息的采集。
    if (new URL(req.url, 'http://localhost').searchParams.get('identity') === '1') {
      json(res, 200, { pid: process.pid });
      return true;
    }
    const snapshot = isContainer ? hostSnapshot() : { updatedAt: '' };
    json(res, 200, {
      version: await packageVersion(),
      // 供 scripts/manage.mjs 核对「这个端口上是不是我启动的那个进程」
      pid: process.pid,
      startedAt: new Date(startedAt).toISOString(),
      uptimeMs: Date.now() - startedAt,
      bindHost,
      // 容器内跑时端口扫描只能看到容器自身，前端据此给出收集方式提示
      container: isContainer,
      listening: listeningAddresses(),
      // 浏览器实际用过的地址（含局域网 / Tailscale / 反代域名），用于补全快照缺失或过期的情况
      observed: observedAddresses(),
      hostNetworkUpdatedAt: snapshot.updatedAt,
      listeningSource: isContainer ? 'host' : 'local',
      // 宿主机平台 / 项目路径 / 数据目录：AI 收集提示词据此生成确定的目标，不用 AI 自己找
      host: hostInfo()
    });
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/server/api-info') {
    json(res, 200, {
      token: apiToken.token,
      tokenSource: apiToken.source,
      createdAt: apiToken.createdAt,
      baseUrls: listeningAddresses().map(item => item.url),
      endpoints: [
        { method: 'POST', path: '/api/links/import', desc: '批量导入服务（只增不删，地址重复自动跳过）', auth: true },
        { method: 'POST', path: '/api/links', desc: '新增单条链接', auth: true },
        { method: 'GET', path: '/api/links', desc: '读取全部链接', auth: false },
        { method: 'GET', path: '/api/config', desc: '读取完整配置与 revision', auth: false },
        { method: 'GET', path: '/api/favicon', desc: '按已登记服务的 origin 回传它自己的图标', auth: false },
        { method: 'POST', path: '/api/scan', desc: '扫描服务器所在机器的端口（含非 HTTP 端口服务）', auth: false },
        { method: 'POST', path: '/api/service/inspect', desc: '检测已登记端口服务的 TCP 连通性', auth: false }
      ]
    });
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/server/api-token/rotate') {
    const result = rotateToken(dataRoot);
    if (result.error) { json(res, 400, result); return true; }
    apiToken = { ...result, source: 'file' };
    json(res, 200, { token: apiToken.token, createdAt: apiToken.createdAt });
    return true;
  }
  if (req.method === 'GET' && pathname === '/api/server/sessions') {
    json(res, 200, { sessions: sessionListFor(normalizeIp(req.socket.remoteAddress)), blacklist: blockedMeta });
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/server/sessions/kick') {
    const ip = normalizeIp(body?.ip);
    if (!ip) { json(res, 400, { error: '需要 ip' }); return true; }
    if (isGatewayClient(ip)) { json(res, 400, { error: '这是 Docker 网关地址，断开它会踢掉所有访问' }); return true; }
    const targets = [...(openSockets.get(ip) || [])].filter(socket => socket !== req.socket && !socket.destroyed);
    targets.forEach(socket => socket.destroy());
    json(res, 200, { kicked: targets.length, ip });
    return true;
  }
  if (req.method === 'POST' && pathname === '/api/server/blacklist') {
    const ip = normalizeIp(body?.ip);
    if (!ip || !/^[0-9a-f.:]+$/i.test(ip)) { json(res, 400, { error: 'IP 格式无效' }); return true; }
    if (isLoopbackIp(ip)) { json(res, 400, { error: '不能屏蔽本机回环地址，否则会把管理入口锁死' }); return true; }
    if (isGatewayClient(ip)) { json(res, 400, { error: '容器实例拿不到真实客户端 IP（当前显示的是 Docker 网关），拉黑会误伤所有访问' }); return true; }
    if (!blockedIps.has(ip)) {
      blockedIps.add(ip);
      blockedMeta.push({ ip, note: String(body?.note || '').slice(0, 80), blockedAt: new Date().toISOString() });
      await persistBlockedIps();
    }
    // 立即断开该 IP 的现有连接
    [...(openSockets.get(ip) || [])].forEach(socket => !socket.destroyed && socket.destroy());
    json(res, 200, { blocked: blockedMeta.length, ip });
    return true;
  }
  const unblockMatch = pathname.match(/^\/api\/server\/blacklist\/([\w:.]+)$/);
  if (req.method === 'DELETE' && unblockMatch) {
    const ip = normalizeIp(decodeURIComponent(unblockMatch[1]));
    if (!blockedIps.has(ip)) { json(res, 404, { error: `IP ${ip} 不在黑名单` }); return true; }
    blockedIps.delete(ip);
    blockedMeta = blockedMeta.filter(item => normalizeIp(item.ip) !== ip);
    await persistBlockedIps();
    json(res, 200, { blocked: blockedMeta.length, ip });
    return true;
  }

  // GET /api/links
  if (req.method === 'GET' && pathname === '/api/links') {
    const links = await loadLinks();
    json(res, 200, { total: links.length, links });
    return true;
  }

  // POST /api/links
  if (req.method === 'POST' && pathname === '/api/links') {
    const link = normalizeLink(body);
    if (!link) { json(res, 400, { error: '需要 name 和合法的 http/https url' }); return true; }
    const doc = await readConfigFile(linksJsonPath);
    const links = Array.isArray(doc.links) ? doc.links : [];
    const hosts = normalizeHosts(doc.settings?.hosts);
    attachHost(hosts, link);
    const newId = links.length > 0 ? Math.max(...links.map(l => l.ID || 0)) + 1 : 1;
    const newLink = { ID: newId, ...link };
    links.push(newLink);
    await saveLinks(links, hosts);
    json(res, 201, { created: newLink, host: hosts.find(host => host.id === newLink.hostId) || null });
    return true;
  }

  // POST /api/links/import (批量)
  if (req.method === 'POST' && pathname === '/api/links/import') {
    if (!Array.isArray(body?.links)) { json(res, 400, { error: 'body 需 {links: [...]}' }); return true; }
    const doc = await readConfigFile(linksJsonPath);
    const links = Array.isArray(doc.links) ? doc.links : [];
    const hosts = normalizeHosts(doc.settings?.hosts);
    const addresses = link => (link.urls || [{ address: link.url }]).map(item => item.address).filter(Boolean);
    // 同一设备 + 同一地址才算重复。不同设备可以有同一个服务（如两台机器都装 MySQL / Jellyfin），
    // 数据层各自保留，展示层再由前端合并成一张卡片。
    // attachHost 会把 device 收敛成 hostId 并删掉 device，因此设备标识统一取 hostId，
    // 新条目则按主机名查已登记的主机；保证同批写入、重启后再导入都得到同一个键。
    const deviceKeyOf = link => {
      const hostId = String(link.hostId || '').trim();
      if (hostId) return hostId.toLowerCase();
      const device = String(link.device || '').trim();
      if (!device) return '';
      const found = findHost(hosts, { name: device, hostname: device });
      return found ? String(found.id).toLowerCase() : 'device:' + device.toLowerCase();
    };
    const dedupeKey = (device, address) => String(device || '') + '::' + address;
    const existingByDevice = new Set(links.flatMap(link => addresses(link).map(address => dedupeKey(deviceKeyOf(link), address))));
    const existingAny = new Set(links.flatMap(addresses));
    // 端口服务没有 URL，按「主机 + 协议 + 端口」去重
    const existingServices = new Set(links.filter(isServiceLink).map(serviceIdentity));
    let nextId = links.length > 0 ? Math.max(...links.map(l => l.ID || 0)) + 1 : 1;
    let added = 0;
    const invalid = [];
    for (const raw of body.links) {
      const norm = normalizeLink(raw);
      if (!norm) { invalid.push(raw); continue; }
      if (isServiceLink(norm)) {
        attachHost(hosts, norm);
        const key = serviceIdentity(norm);
        if (existingServices.has(key)) continue;
        existingServices.add(key);
        links.push({ ID: nextId++, ...norm });
        added++;
        continue;
      }
      // AI 模型条目没有地址，按「模型 + 所属服务」判重，避免重复导入
      if (norm.model && norm.serviceId !== undefined) {
        const duplicated = links.some(link => link.kind === 'ai' &&
          String(link.model || '') === String(norm.model) &&
          String(link.serviceId) === String(norm.serviceId));
        if (duplicated) continue;
      }
      const addressList = addresses(norm);
      const preKey = deviceKeyOf(norm);
      const isDuplicate = addressList.length > 0 && addressList.every(address =>
        existingByDevice.has(dedupeKey(preKey, address)) ||
        (!preKey && existingAny.has(address))
      );
      if (isDuplicate) continue;
      attachHost(hosts, norm);
      links.push({ ID: nextId++, ...norm });
      // 用落盘后的稳定键（hostId）登记，避免同批后续条目与重启后的判定不一致
      const finalKey = deviceKeyOf(norm);
      addressList.forEach(address => {
        existingByDevice.add(dedupeKey(finalKey, address));
        existingAny.add(address);
      });
      added++;
    }
    await saveLinks(links, hosts);
    json(res, 200, {
      added,
      skippedDuplicates: body.links.length - added - invalid.length,
      invalid,
      hosts: hosts.length,
      // AI 收集回报时能看出服务挂到了哪台主机
      hostNames: [...new Set((added > 0 ? links.slice(-added) : []).map(link => hosts.find(host => host.id === link.hostId)?.name).filter(Boolean))]
    });
    return true;
  }

  // PUT /api/links/:id 或 DELETE /api/links/:id
  const idMatch = pathname.match(/^\/api\/links\/(\d+)$/);
  if (idMatch) {
    const id = parseInt(idMatch[1], 10);
    const doc = await readConfigFile(linksJsonPath);
    const links = Array.isArray(doc.links) ? doc.links : [];
    const hosts = normalizeHosts(doc.settings?.hosts);
    const idx = links.findIndex(l => l.ID === id);
    if (idx === -1) { json(res, 404, { error: `链接 ID=${id} 不存在` }); return true; }

    if (req.method === 'PUT') {
      const input = { ...links[idx], ...body };
      if (body.device !== undefined && body.hostId === undefined) delete input.hostId;
      if (body.url && !body.urls) delete input.urls;
      const normalized = normalizeLink(input);
      if (!normalized) { json(res, 400, { error: '链接字段无效' }); return true; }
      if (body.hostId === null || body.hostId === '') delete normalized.hostId;
      attachHost(hosts, normalized);
      const merged = { ...links[idx], ...normalized };
      if (normalized.urls) delete merged.url;
      else delete merged.urls;
      links[idx] = merged;
      await saveLinks(links, hosts);
      json(res, 200, { updated: merged });
      return true;
    }

    if (req.method === 'DELETE') {
      const removed = links.splice(idx, 1)[0];
      await saveLinks(links);
      json(res, 200, { deleted: removed });
      return true;
    }
  }

  // 未匹配的 /api/ 路径
  json(res, 404, { error: 'API 路径不存在', available: ['GET /api/favicon', 'GET /api/config', 'PUT /api/config', 'GET /api/catalog', 'POST /api/catalog/scan', 'POST /api/catalog/inspect', 'POST /api/scan', 'POST /api/service/inspect', 'GET /api/server/status', 'GET /api/server/sessions', 'POST /api/server/sessions/kick', 'POST /api/server/blacklist', 'DELETE /api/server/blacklist/:ip', 'GET /api/links', 'POST /api/links', 'POST /api/links/import', 'PUT /api/links/:id', 'DELETE /api/links/:id'] });
  return true;
}

// ================= 在线会话与 IP 黑名单（设置 → 服务） =================
// 会话 = 最近 90 秒内有请求的客户端 IP（HTTP 无状态，以活跃度近似在线）。
const SESSION_ONLINE_MS = 90 * 1000;
const startedAt = Date.now();
const sessions = new Map();   // ip → { ip, firstSeen, lastSeen, requests, userAgent, paths }
const openSockets = new Map(); // ip → Set<net.Socket>（踢下线用）
let blockedIps = new Set();   // 规范化 IP
let blockedMeta = [];         // [{ ip, note, blockedAt }]

function normalizeIp(raw) {
  const value = String(raw || '').toLowerCase();
  return value.startsWith('::ffff:') ? value.slice(7) : value;
}
function isLoopbackIp(ip) {
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

try {
  const stored = await readJsonFile(blockedIpsPath);
  if (Array.isArray(stored?.ips)) {
    blockedMeta = stored.ips.filter(item => item && typeof item.ip === 'string');
    blockedIps = new Set(blockedMeta.map(item => normalizeIp(item.ip)));
  }
} catch { /* 首次启动无文件 */ }

async function persistBlockedIps() {
  await writeFile(blockedIpsPath, JSON.stringify({ ips: blockedMeta }, null, 2) + '\n', 'utf8');
}

function recordSession(ip, req, pathname) {
  const now = Date.now();
  const entry = sessions.get(ip) || { ip, firstSeen: now, requests: 0, userAgent: '', paths: [] };
  entry.lastSeen = now;
  entry.requests += 1;
  // 容器模式下这里通常是 Docker 网关（NAT 改写后的源地址），不是真实客户端
  entry.gateway = isGatewayClient(ip);
  const ua = req.headers['user-agent'];
  if (ua) entry.userAgent = String(ua).slice(0, 160);
  if (!entry.paths.includes(pathname) && entry.paths.length < 8) entry.paths.push(pathname);
  sessions.set(ip, entry);
  // 顺带清理过期会话（低成本摊销）
  if (sessions.size > 64) {
    for (const [key, value] of sessions) if (now - value.lastSeen > SESSION_ONLINE_MS * 20) sessions.delete(key);
  }
}

// ================= 对外地址：宿主机快照 + 真实访问 Host =================
// 容器里 networkInterfaces() 只有 Docker 网桥（172.x），把它当"局域网"会把用户带进死路。
// 两个来源互补：
//   1. host-network.json —— 宿主机执行 npm run docker:up 时写入的真实网卡快照（无需先访问）
//   2. observedHosts     —— 从实际请求的 Host 头学习（用户从局域网 / Tailscale 访问过一次就记住）
const HOST_SNAPSHOT_FILE = join(dataRoot, 'host-network.json');
const HOST_SNAPSHOT_TTL_MS = 5000;
let hostSnapshotCache = {
  readAt: 0,
  list: [],
  updatedAt: '',
  host: { platform: '', projectPath: '', dataPath: '', hostname: '', dnsName: '', updatedAt: '' }
};

const normalizeFsPath = value => (typeof value === 'string' ? value.replace(/\\/g, '/') : '');
const emptyHostSnapshot = () => ({
  readAt: 0,
  list: [],
  updatedAt: '',
  host: { platform: '', projectPath: '', dataPath: '', hostname: '', dnsName: '', updatedAt: '' }
});

function hostSnapshot() {
  const now = Date.now();
  if (now - hostSnapshotCache.readAt < HOST_SNAPSHOT_TTL_MS) return hostSnapshotCache;
  try {
    const doc = JSON.parse(readFileSync(HOST_SNAPSHOT_FILE, 'utf8'));
    const list = Array.isArray(doc.addresses)
      ? doc.addresses
          .filter(item => item && typeof item.address === 'string' && item.address)
          .map(item => ({
            address: item.address,
            label: item.label === 'Tailscale' ? 'Tailscale' : '局域网',
            iface: typeof item.iface === 'string' && item.iface ? item.iface : '宿主机'
          }))
      : [];
    hostSnapshotCache = {
      readAt: now,
      list,
      updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : '',
      host: {
        platform: typeof doc.platform === 'string' ? doc.platform : '',
        projectPath: normalizeFsPath(doc.projectPath),
        dataPath: normalizeFsPath(doc.dataPath),
        hostname: typeof doc.hostname === 'string' ? doc.hostname : '',
        dnsName: typeof doc.dnsName === 'string' ? doc.dnsName : '',
        updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : ''
      }
    };
  } catch {
    hostSnapshotCache = { ...emptyHostSnapshot(), readAt: now };
  }
  return hostSnapshotCache;
}

// 宿主机的平台 / 路径：容器里必须看快照，源码运行时就是进程自身
function hostInfo() {
  if (isContainer) return hostSnapshot().host;
  return {
    platform: process.platform,
    projectPath: normalizeFsPath(resolve(root, '..')),
    dataPath: normalizeFsPath(dataRoot),
    hostname: hostname(),
    dnsName: '',
    updatedAt: ''
  };
}

const containerAddresses = new Set(
  Object.values(networkInterfaces()).flat()
    .filter(addr => addr && (addr.family === 'IPv4' || addr.family === 'IPv6'))
    .map(addr => addr.address)
);
const observedHosts = new Map(); // host -> { host, port, proto, count, lastSeen }
const OBSERVED_HOST_LIMIT = 12;

// 记录浏览器实际使用的 Host。只用于展示「我从哪个地址进来过」，不参与鉴权。
function noteRequestHost(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwarded === 'https' || req.socket.encrypted ? 'https' : 'http';
  const parsed = parseHostHeader(req.headers.host, proto === 'https' ? 443 : port);
  if (!parsed) return;
  const { host } = parsed;
  if (containerAddresses.has(host)) return; // 容器自身网卡，不是对外地址
  const previous = observedHosts.get(host);
  observedHosts.set(host, {
    host,
    port: parsed.port,
    proto,
    count: (previous?.count || 0) + 1,
    lastSeen: Date.now()
  });
  if (observedHosts.size > OBSERVED_HOST_LIMIT) {
    let oldestKey = '';
    let oldestAt = Infinity;
    for (const [key, value] of observedHosts) {
      if (value.lastSeen < oldestAt) { oldestAt = value.lastSeen; oldestKey = key; }
    }
    if (oldestKey) observedHosts.delete(oldestKey);
  }
}

function isGatewayClient(ip) {
  return isContainerGatewayIp(ip, isContainer, hostSnapshot().list.map(item => item.address));
}

function observedAddresses() {
  return [...observedHosts.values()]
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map(item => {
      const display = item.host.includes(':') ? `[${item.host}]` : item.host;
      return {
        iface: '浏览器',
        family: item.host.includes(':') ? 'IPv6' : 'IPv4',
        address: item.host,
        url: `${item.proto}://${display}:${item.port}`,
        label: '最近访问',
        lastSeen: new Date(item.lastSeen).toISOString(),
        source: 'observed'
      };
    });
}

function listeningAddresses() {
  // 容器实例：返回宿主机快照，绝不再把容器网卡当对外地址
  if (isContainer) {
    const snapshot = hostSnapshot();
    const list = snapshot.list.map(item => ({
      iface: item.iface,
      family: 'IPv4',
      address: item.address,
      url: `http://${item.address}:${port}`,
      label: item.label,
      source: 'host'
    }));
    // MagicDNS 域名与 Tailscale IP 是两条独立路径：DNS 被代理软件拦截时 IP 仍可用，反之亦然
    if (snapshot.host.dnsName && list.some(item => item.label === 'Tailscale')) {
      list.push({
        iface: 'MagicDNS',
        family: 'IPv4',
        address: snapshot.host.dnsName,
        url: `http://${snapshot.host.dnsName}:${port}`,
        label: 'Tailscale 域名',
        source: 'host'
      });
    }
    return list;
  }
  const list = [];
  for (const [ifaceName, addrs] of Object.entries(networkInterfaces())) {
    for (const addr of addrs || []) {
      if (addr.internal) continue;
      if (addr.family === 'IPv6' && addr.address.startsWith('fe80:')) continue; // IPv6 链路本地不可路由
      const parts = addr.address.split('.').map(Number);
      if (addr.family === 'IPv4' && parts[0] === 169 && parts[1] === 254) continue; // IPv4 链路本地不可路由
      const isV4 = addr.family === 'IPv4';
      // 多网卡机器上 Docker / WSL / Hyper-V / VMware 的地址不是对外入口：
      // 直接不列出，避免 AI 把它们当局域网写进链接（宿主机快照用同一套规则）。
      if (isV4 && isVirtualAddress(ifaceName, addr.address)) continue;
      let label = '其他网络';
      if (isV4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) label = 'Tailscale';
      else if (isV4 && (parts[0] === 10 || parts[0] === 192 && parts[1] === 168 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)) label = '局域网';
      else if (/tailscale/i.test(ifaceName)) label = 'Tailscale';
      const display = addr.family === 'IPv6' ? `[${addr.address}]` : addr.address;
      list.push({ iface: ifaceName, family: addr.family, address: display, url: `http://${display}:${port}`, label, source: 'local' });
    }
  }
  // 局域网在前、Tailscale 次之、IPv6/其他最后；同标签内 IPv4 优先，
  // 多网卡时前端与提示词都先取前面的
  const rank = item => (item.label === '局域网' ? 0 : item.label === 'Tailscale' ? 2 : 4) +
    (item.family === 'IPv4' ? 0 : 1);
  return list.sort((a, b) => rank(a) - rank(b));
}

function sessionListFor(ip) {
  const now = Date.now();
  return [...sessions.values()]
    .map(entry => ({
      ...entry,
      online: now - entry.lastSeen < SESSION_ONLINE_MS,
      self: entry.ip === ip
    }))
    .sort((a, b) => (b.online - a.online) || (b.lastSeen - a.lastSeen));
}

// ================= Skills 仓库静态托管 =================
// /skills/<仓库相对路径>：只读，防目录穿越；目录返回可点击的文件列表，
// 其他设备直接用这个地址浏览 / 下载 SKILL.md 与脚本，不再依赖某台机器的本地路径。
const HTML_ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtmlText(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => HTML_ESCAPE_MAP[char]);
}

async function listSkillsDirectory(res, rel) {
  const dir = join(dataRoot, SKILLS_REPO_DIR, ...rel.split('/').filter(Boolean));
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch {
    if (!rel) {
      // 还没同步过：给一个能看懂的提示页，而不是 404
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Skills 仓库</title><style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:720px;margin:48px auto;padding:0 22px;color:#1f2937}h1{font-size:18px;margin:0 0 6px}.hint{color:#6b7280;font-size:13px}code{background:#f3f4f6;padding:1px 5px;border-radius:4px}</style></head><body><h1>Skills 仓库</h1><p class="hint">还没有同步。打开导航页 <code>设置 → 数据 → Skills 仓库</code>，填一个 GitHub 仓库后点「保存并同步」。</p></body></html>');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
    return;
  }
  const base = '/skills/' + (rel ? rel.split('/').map(encodeURIComponent).join('/') + '/' : '');
  const items = entries
    .filter(entry => !entry.name.startsWith('.'))
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
    .map(entry => {
      const suffix = entry.isDirectory() ? '/' : '';
      return `<li><a href="${escapeHtmlText(base + encodeURIComponent(entry.name) + suffix)}">${escapeHtmlText(entry.name + suffix)}</a></li>`;
    });
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Skills · /${escapeHtmlText(rel)}</title><style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:780px;margin:44px auto;padding:0 22px;color:#1f2937}h1{font-size:18px;margin:0 0 4px}ul{list-style:none;padding:0;margin:18px 0}li{padding:7px 0;border-bottom:1px solid #eef2f7}a{color:#2563eb;text-decoration:none}a:hover{text-decoration:underline}.hint{color:#6b7280;font-size:12px}</style></head><body><h1>Skills 仓库</h1><p class="hint">/${escapeHtmlText(rel)} · 由导航页托管，可直接浏览或下载</p><ul>${items.join('') || '<li class="hint">空目录</li>'}</ul></body></html>`);
}

async function serveSkillsStatic(req, res, pathname) {
  // pathname 已在入口 decodeURIComponent，这里不再解一次；
  // 先去掉 /skills 前缀（含可选的尾斜杠），剩下的才是仓库内相对路径
  const raw = pathname.replace(/^\/skills\/?/, '');
  if (!raw) { await listSkillsDirectory(res, ''); return; }
  const rel = safeRelativePath(raw);
  if (!rel) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden'); return; }
  const skillsRoot = join(dataRoot, SKILLS_REPO_DIR);
  const target = normalize(join(skillsRoot, ...rel.split('/')));
  const check = relative(resolve(skillsRoot), resolve(target));
  if (check.startsWith('..') || isAbsolute(check)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Forbidden');
    return;
  }
  let info;
  try { info = await stat(target); }
  catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found'); return; }
  if (info.isDirectory()) { await listSkillsDirectory(res, rel); return; }
  const data = await readFile(target);
  const type = MIME[extname(target).toLowerCase()] || 'application/octet-stream';
  const etag = 'W"' + createHash('sha1').update(data).digest('hex') + '"';
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); res.end(); return; }
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    ETag: etag
  });
  res.end(data);
}

// ================= 静态文件服务器 =================
// 不写文件、但可能很慢的 POST 接口：不进写队列
const READ_ONLY_API = new Set(['/api/scan', '/api/catalog/inspect', '/api/service/inspect']);
// /data/ 目录允许对外提供的文件（页面只读取这几个）
const PUBLIC_DATA_FILES = new Set(['links.json', 'catalog.json', 'links.json.default', 'catalog.json.default']);
let apiWriteQueue = Promise.resolve();
const server = createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  const clientIp = normalizeIp(req.socket.remoteAddress);
  if (blockedIps.has(clientIp)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'IP 已被管理员屏蔽' }));
    return;
  }
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/HTML' || pathname.startsWith('/HTML/')) {
      res.writeHead(308, { Location: (pathname.slice(5) || '/') + url.search }).end();
      return;
    }
    // Skills 仓库静态托管：/skills/<仓库路径>，只读；目录返回文件列表
    if (pathname === '/skills' || pathname.startsWith('/skills/')) {
      await serveSkillsStatic(req, res, pathname);
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    recordSession(clientIp, req, pathname);
    noteRequestHost(req);

    // API 路由（/api/ 前缀不走静态文件）
    if (pathname.startsWith('/api/')) {
      try {
        const mutation = !['GET', 'HEAD'].includes(req.method);
        // 写接口的两种放行方式：同源页面（浏览器自带 Sec-Fetch-Site）或 Bearer Token。
        // 外部 AI / 脚本用 token，不需要登录页面，也不需要文件权限。
        const sameOrigin = req.headers['sec-fetch-site'] === 'same-origin' ||
          (req.headers.origin && (() => {
            try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
          })());
        const tokenRequired = mutation && !READ_ONLY_API.has(pathname);
        const authorized = !tokenRequired || sameOrigin || tokenMatches(apiToken.token, extractToken(req));
        if (mutation && !authorized) {
          json(res, 401, { error: '写接口需要访问令牌：Authorization: Bearer <token>（设置 → API 可查看）' });
          return;
        }
        // 请求体在入队之前读完：上传卡住的请求只拖住它自己，不会拖住后面所有写操作
        let body;
        if (mutation) {
          try { body = await readBody(req); }
          catch (bodyError) {
            json(res, bodyError.message === 'body too large' ? 413 : 400, { error: bodyError.message });
            return;
          }
        }
        if (mutation && !READ_ONLY_API.has(pathname)) {
          const operation = apiWriteQueue.then(() => handleApi(req, res, pathname, body));
          apiWriteQueue = operation.catch(() => {});
          await operation;
        } else await handleApi(req, res, pathname, body);
        return;
      } catch (apiErr) {
        json(res, 500, { error: apiErr.message });
        return;
      }
    }

    // /data/ 下只有页面真正读取的四个文件可以对外提供；同目录的 IP 黑名单（blocked-ips.json）、
    // 扫描产物（links-local.json）、备份（links.json.bak）都是本机私有数据
    if (pathname.startsWith('/data/') && !PUBLIC_DATA_FILES.has(pathname.slice('/data/'.length))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }

    if (pathname.endsWith('/')) pathname += 'index.html';
    const target = pathname.startsWith('/data/')
      ? normalize(join(dataRoot, pathname.slice('/data/'.length)))
      : normalize(join(root, pathname));

    // 目录穿越防护
    const rel = relative(pathname.startsWith('/data/') ? dataRoot : root, resolve(target));
    if (rel.startsWith('..') || isAbsolute(rel)) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    let filePath = target;
    if (['/data/catalog.json.default', '/data/links.json.default'].includes(pathname)) filePath = join(root, pathname.slice(1));
    try {
      const info = await stat(filePath);
      if (info.isDirectory()) filePath = join(filePath, 'index.html');
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      return;
    }

    const data = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
    const etag = 'W"' + createHash('sha1').update(data).digest('hex') + '"';
    if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag });
        res.end();
        return;
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: etag });
    res.end(data);
  } catch (error) {
    // 应答可能已经发出过一部分：此时再 writeHead 会抛错，把一次请求失败变成整个进程崩溃
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('500 Internal Server Error');
  }
});

server.on('connection', socket => {
  const ip = normalizeIp(socket.remoteAddress);
  if (!openSockets.has(ip)) openSockets.set(ip, new Set());
  openSockets.get(ip).add(socket);
  socket.on('close', () => {
    const set = openSockets.get(ip);
    if (!set) return;
    set.delete(socket);
    if (!set.size) openSockets.delete(ip);
  });
});

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${port} 已被占用。换一个端口：node scripts/serve.mjs <端口>`);
  } else if (error.code === 'EADDRNOTAVAIL' || error.code === 'EINVAL') {
    console.error(`无法绑定 ${bindHost}：本机没有这个地址。可用 SERVE_HOST=0.0.0.0 指定绑定地址`);
  } else console.error('服务器错误：' + error.message);
  flushThenExit(1);
});

// 启动时整理一次主机登记：老数据只有 device 字符串，这里补成主机表并回填 hostId。
// 只改内存里的 doc，确认有变化才落盘；文件不存在或损坏时不阻断启动。
async function migrateHostsOnStartup() {
  try {
    const doc = await readConfigFile(linksJsonPath);
    const { changed, hosts } = migrateHostRegistry(doc);
    if (!changed) return;
    await writeConfigFile(linksJsonPath, doc);
    console.log(`主机登记已整理：${hosts.length} 台`);
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn('主机登记整理跳过：' + error.message);
  }
}

await migrateHostsOnStartup();

server.listen(port, bindHost, () => {
  console.log(`导航页已启动: http://127.0.0.1:${port}/  (绑定: ${bindHost})`);
  console.log(`REST API: http://127.0.0.1:${port}/api/links  (GET/POST/PUT/DELETE)`);
});
