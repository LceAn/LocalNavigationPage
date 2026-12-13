import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer, connect } from 'node:net';

const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超过 ${ms}ms 未完成`)), ms))
]);

// 写接口需要 Bearer Token：从测试数据目录读取，自动附加到 /api/ 的写请求。
// 需要验证「无令牌被拒绝」的用例，传 { noToken: true } 跳过自动附加。
const rawFetch = globalThis.fetch;
let apiToken = '';
globalThis.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = String(init.method || 'GET').toUpperCase();
  const { noToken, ...rest } = init;
  if (apiToken && !noToken && url.includes('/api/') && method !== 'GET' && method !== 'HEAD') {
    rest.headers = { ...(rest.headers || {}), Authorization: 'Bearer ' + apiToken };
  }
  return rawFetch(input, rest);
};

async function readApiToken(directory) {
  return JSON.parse(await readFile(join(directory, 'api-token.json'), 'utf8')).token;
}

// 低位随机端口：49152 以上会被扫描器按设计当成动态端口过滤
async function reservePort() {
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

async function startServer(port, directory) {
  const child = spawn(process.execPath, ['scripts/serve.mjs', String(port)], {
    env: { ...process.env, LNP_DATA_DIR: directory, SERVE_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(([code]) => { throw new Error('server exit ' + code); })
  ]);
  apiToken = await readApiToken(directory);
  return child;
}

async function stopServer(child) {
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

test('共享配置保留多地址，拒绝陈旧版本、无效输入与跨源写入，并在重启后持久化', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-config-'));
  const portServer = createServer();
  await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  let processHandle;
  async function start() {
    processHandle = spawn(process.execPath, ['scripts/serve.mjs', String(port)], {
      env: { ...process.env, LNP_DATA_DIR: directory, SERVE_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe']
    });
    await Promise.race([
      once(processHandle.stdout, 'data'),
      once(processHandle, 'exit').then(([code]) => { throw new Error('server exit ' + code); })
    ]);
    apiToken = await readApiToken(directory);
  }
  async function stop() {
    const exited = once(processHandle, 'exit');
    processHandle.kill();
    await exited;
    processHandle = null;
  }
  try {
    await start();
    const original = await (await fetch(base + '/api/config')).json();
    const urls = [
      { address: 'http://192.168.2.50:3000', label: '公司', priority: 1 },
      { address: 'http://100.90.1.2:3000', label: '内网穿透', priority: 2 },
      { address: 'https://example.com', label: '公网', priority: 3 }
    ];
    const model = { ID: 2, kind: 'ai', model: 'demo-model', name: '本地模型', serviceId: 1 };
    const config = { links: [{ ID: 1, name: 'AI 服务', category: 'AI', urls }, model], settings: { customCategories: ['AI', '空分类'], networkEnvironments: [{id:'home',name:'家里',route:'local',probeUrl:'http://127.0.0.1:8080'}] } };
    const put = (revision, body = config, extra = {}) => {
      const { noToken, ...headers } = extra;
      return fetch(base + '/api/config', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': revision, ...headers },
        body: JSON.stringify(body), noToken
      });
    };
    const results = await Promise.all([put(original.revision), put(original.revision)]);
    assert.deepEqual(results.map(response => response.status).sort(), [200, 409]);
    const saved = await (await fetch(base + '/api/config')).json();
    assert.deepEqual(saved.links[0].urls, urls);
    assert.deepEqual(saved.links[1], model, '无网址的模型应保留与服务的关联');
    for (const invalid of [{ model: '' }, { serviceId: '' }, { serviceId: 2 }, { serviceId: {} }, { kind: 'site' }]) {
      assert.equal((await put(saved.revision, { links: [{ ...model, ...invalid }] })).status, 400);
    }
    assert.deepEqual(saved.settings.customCategories, ['AI', '空分类']);
    assert.equal((await put(saved.revision, { links: [{ ID: 1, name: 'bad', url: 'javascript:alert(1)' }] })).status, 400);
    assert.equal((await put(saved.revision, config, { Origin: 'https://other.example', noToken: true })).status, 401);
    assert.equal((await put(saved.revision, config, { 'Sec-Fetch-Site': 'cross-site', noToken: true })).status, 401);
    // 带令牌的跨源写入必须成功：这正是 API 的用途
    assert.equal((await put(saved.revision, config, { Origin: 'https://other.example' })).status, 200);
    const apiUpdate = await fetch(base + '/api/links/1', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '更新 AI' }) });
    assert.equal(apiUpdate.status, 200);
    assert.deepEqual((await apiUpdate.json()).updated.urls, urls);
    const invalidUpdate = await fetch(base + '/api/links/1', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'javascript:x' }) });
    assert.equal(invalidUpdate.status, 400);
    await stop();
    await start();
    const restored = await (await fetch(base + '/api/config')).json();
    assert.equal(restored.links[0].name, '更新 AI');
    assert.deepEqual(restored.links[1], model);
    assert.deepEqual(restored.settings.networkEnvironments, config.settings.networkEnvironments);
    assert.deepEqual(restored.settings.customCategories, ['AI', '空分类']);
    assert.deepEqual(JSON.parse(await readFile(join(directory, 'links.json'), 'utf8')).links, restored.links);
    assert.equal((await fetch(base + '/data/catalog.json.default')).status, 200);
    assert.equal((await fetch(base + '/data/links.json.default')).status, 200);
    const catalog = await fetch(base + '/api/catalog');
    assert.equal(catalog.status, 200);
    assert.ok(Array.isArray((await catalog.json()).skills));
    const legacy = await fetch(base + '/HTML/index.html', { redirect: 'manual' });
    assert.equal(legacy.status, 308);
    assert.equal(legacy.headers.get('location'), '/index.html');
    const resource = await fetch(base + '/api/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '命令入口', kind: 'mcp', copyValue: 'node /data/server.mjs', urls: [] }) });
    assert.equal(resource.status, 201);
    const resourceId = (await resource.json()).created.ID;
    const resourceUpdate = await fetch(base + '/api/links/' + resourceId, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ copyValue: 'node /data/new.mjs' }) });
    assert.equal(resourceUpdate.status, 200);
    assert.equal((await resourceUpdate.json()).updated.copyValue, 'node /data/new.mjs');
    assert.equal((await fetch(base + '/api/links/' + resourceId, { method: 'DELETE' })).status, 200);
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('x-frame-options'), 'SAMEORIGIN');
  } finally {
    if (processHandle) await stop();
    await rm(directory, { recursive: true, force: true });
  }
});

test('/api/scan 返回服务清单并标注已存在的地址，导入端点按任意地址去重', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-scan-'));
  // 临时端口落在 49152+ 动态段会被 isSystemPort 按设计过滤，改用低位随机端口保证能被扫到
  const portServer = createServer();
  let port = 0;
  for (let attempt = 0; attempt < 8 && !port; attempt += 1) {
    const candidate = 21000 + Math.floor(Math.random() * 8000);
    try {
      await new Promise((resolve, reject) => { portServer.once('error', reject); portServer.listen(candidate, '127.0.0.1', resolve); });
      port = candidate;
    } catch { portServer.removeAllListeners('error'); }
  }
  await new Promise(resolve => portServer.close(resolve));
  assert.ok(port, '未能分配测试端口');
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['scripts/serve.mjs', String(port)], {
    env: { ...process.env, LNP_DATA_DIR: directory, SERVE_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(([code]) => { throw new Error('server exit ' + code); })]);
    apiToken = await readApiToken(directory);
    const scanned = await (await fetch(base + '/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.ok(Array.isArray(scanned.services) && scanned.services.length >= 1, '至少发现自身监听端口');
    const self = scanned.services.find(s => s.port === port);
    assert.ok(self, '扫描结果应包含导航服务器自身端口');
    assert.ok(self.urls.length >= 1 && self.urls[0].address.includes(':' + port));
    assert.equal(self.exists, false); // 尚未导入
    // 导入 → 重扫 → exists 变 true
    const imported = await (await fetch(base + '/api/links/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ links: [{ name: self.name, kind: 'site', urls: self.urls, category: self.category }] }) })).json();
    assert.equal(imported.added, 1);
    const rescanned = await (await fetch(base + '/api/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(rescanned.services.find(s => s.port === port).exists, true);
  } finally {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
    await rm(directory, { recursive: true, force: true });
  }
});

test('/api/server：监听地址与会话自我标记、踢下线保护当前连接、黑名单增删与回环保护', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-server-'));
  const portServer = createServer();
  let port = 0;
  for (let attempt = 0; attempt < 8 && !port; attempt += 1) {
    const candidate = 23000 + Math.floor(Math.random() * 8000);
    try {
      await new Promise((resolve, reject) => { portServer.once('error', reject); portServer.listen(candidate, '127.0.0.1', resolve); });
      port = candidate;
    } catch { portServer.removeAllListeners('error'); }
  }
  await new Promise(resolve => portServer.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['scripts/serve.mjs', String(port)], {
    env: { ...process.env, LNP_DATA_DIR: directory, SERVE_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(([code]) => { throw new Error('server exit ' + code); })]);
    apiToken = await readApiToken(directory);
    // 状态：监听地址至少含回环可达信息、版本号
    const status = await (await fetch(base + '/api/server/status')).json();
    assert.ok(status.listening.length >= 1 || process.platform === 'win32');
    assert.ok(status.uptimeMs >= 0);
    // scripts/manage.mjs 靠这两个字段核对「端口上是不是我启动的那个进程」
    assert.equal(status.pid, child.pid);
    const identity = await (await fetch(base + '/api/server/status?identity=1')).json();
    assert.deepEqual(identity, { pid: child.pid }, '管理命令只读取本次进程 PID');
    assert.match(status.version, /^\d+\.\d+\.\d+$/, '镜像里没有 package.json 时也不能让接口 500');
    // 会话：自己发请求 → 出现在列表且 self 标记
    const sessions = await (await fetch(base + '/api/server/sessions')).json();
    const self = sessions.sessions.find(s => s.ip === '127.0.0.1');
    assert.ok(self, '会话列表应包含本机 IP');
    assert.equal(self.self, true);
    assert.equal(self.online, true);
    assert.ok(self.requests >= 2);
    // 踢下线：可对自己执行但不断当前连接（响应可正常完成）
    const kick = await (await fetch(base + '/api/server/sessions/kick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip: '127.0.0.1' }) })).json();
    assert.ok(Number.isInteger(kick.kicked) && kick.kicked >= 0);
    // 拉黑回环被拒绝（防止把自己锁死）
    const loopbackBlock = await fetch(base + '/api/server/blacklist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip: '127.0.0.1' }) });
    assert.equal(loopbackBlock.status, 400);
    // 拉黑普通 IP：列表出现并持久化，解除后消失
    const blocked = await (await fetch(base + '/api/server/blacklist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip: '203.0.113.99', note: '测试' }) })).json();
    assert.equal(blocked.ip, '203.0.113.99');
    const afterBlock = await (await fetch(base + '/api/server/sessions')).json();
    assert.ok(afterBlock.blacklist.some(item => item.ip === '203.0.113.99' && item.note === '测试'));
    const unblocked = await fetch(base + '/api/server/blacklist/203.0.113.99', { method: 'DELETE' });
    assert.equal(unblocked.status, 200);
    const afterUnblock = await (await fetch(base + '/api/server/sessions')).json();
    assert.ok(!afterUnblock.blacklist.some(item => item.ip === '203.0.113.99'));
    // 解除不存在的 IP → 404
    assert.equal((await fetch(base + '/api/server/blacklist/203.0.113.99', { method: 'DELETE' })).status, 404);
  } finally {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
    await rm(directory, { recursive: true, force: true });
  }
});

test('/data/ 只对外提供页面读取的四个文件，黑名单 / 扫描产物 / 备份一律 404', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-private-'));
  const port = await reservePort();
  let child;
  try {
    // 这些文件都由本项目的其它功能写进数据目录，里面是本机的真实地址与管理信息
    await writeFile(join(directory, 'blocked-ips.json'), JSON.stringify({ ips: [{ ip: '192.168.2.66', note: '测试' }] }));
    await writeFile(join(directory, 'links-local.json'), '{"links":[]}');
    await writeFile(join(directory, 'links.json.bak'), '{"links":[]}');
    await mkdir(join(directory, 'nested'));
    await writeFile(join(directory, 'nested', 'secret.json'), '{}');
    child = await startServer(port, directory);
    const base = `http://127.0.0.1:${port}`;
    for (const name of ['links.json', 'links.json.default', 'catalog.json.default']) {
      assert.equal((await fetch(base + '/data/' + name)).status, 200, name);
    }
    // 回归：旧实现把整个数据目录当静态目录，这些私有文件任何人都能直接下载
    for (const name of ['blocked-ips.json', 'links-local.json', 'links.json.bak', 'nested/secret.json', 'nested']) {
      assert.equal((await fetch(base + '/data/' + name)).status, 404, name);
    }
    // 路径里带 ../ 的写法（即使编码过）不在白名单内，统一 404
    assert.equal((await fetch(base + '/data/..%2Flinks.json.default')).status, 404);
    assert.equal((await fetch(base + '/data/%2e%2e/links.json.default')).status, 404);
  } finally {
    if (child) await stopServer(child);
    await rm(directory, { recursive: true, force: true });
  }
});

test('卡住的上传只拖住它自己，后面的写请求照常完成；超限请求体返回 413', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-stall-'));
  const port = await reservePort();
  const child = await startServer(port, directory);
  const base = `http://127.0.0.1:${port}`;
  const headers = { 'Content-Type': 'application/json' };
  const stalled = connect({ host: '127.0.0.1', port });
  try {
    // 声明了 64 字节的请求体却只发一半，然后不再动
    stalled.write('POST /api/links HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ' + apiToken + '\r\nContent-Type: application/json\r\nContent-Length: 64\r\n\r\n{"name":"half"');
    await new Promise(resolve => setTimeout(resolve, 300));
    // 回归：旧实现在写队列里面才读请求体，这个卡住的请求会让后面所有保存操作一起排队
    const normal = await withTimeout(fetch(base + '/api/links', {
      method: 'POST', headers, body: JSON.stringify({ name: '正常请求', url: 'https://example.com/ok', category: '测试' })
    }), 5000, '写请求');
    assert.equal(normal.status, 201);
    stalled.destroy();

    const oversized = await fetch(base + '/api/links', { method: 'POST', headers, body: JSON.stringify({ name: 'x'.repeat(1024 * 1024 + 16) }) });
    assert.equal(oversized.status, 413, '超过 1MB 的请求体要明确拒绝，而不是把连接直接掐断');
    assert.equal((await fetch(base + '/api/links', { method: 'POST', headers, body: 'not json' })).status, 400);
    assert.equal((await fetch(base + '/api/links')).status, 200, '拒绝之后服务照常工作');
  } finally {
    stalled.destroy();
    await stopServer(child);
    await rm(directory, { recursive: true, force: true });
  }
});

test('/api/scan：空请求体与 limit:null 都表示默认行为，不会报错或清空结果', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-scan-body-'));
  const port = await reservePort();
  const child = await startServer(port, directory);
  try {
    // 回归：旧实现 limit:null 经 Number() 变成 0，返回 0 个服务；空请求体直接 400
    const nullLimit = await (await fetch(`http://127.0.0.1:${port}/api/scan`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: null })
    })).json();
    assert.ok(Array.isArray(nullLimit.services) && nullLimit.services.length >= 1, '自身监听端口应被扫到');
    const emptyBody = await fetch(`http://127.0.0.1:${port}/api/scan`, { method: 'POST' });
    assert.equal(emptyBody.status, 200);
    assert.ok(Array.isArray((await emptyBody.json()).services));
    const limited = await (await fetch(`http://127.0.0.1:${port}/api/scan`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: 1 })
    })).json();
    assert.equal(limited.services.length, 1);
  } finally {
    await stopServer(child);
    await rm(directory, { recursive: true, force: true });
  }
});

test('启动参数：端口写错时明确报错退出，而不是悄悄退回 8080；端口被占时给出可读的提示', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-port-'));
  const env = { ...process.env, LNP_DATA_DIR: directory, SERVE_HOST: '127.0.0.1' };
  try {
    // 回归：旧实现 parseInt('abc') || 8080 —— 任何写错的端口都会静默变成 8080
    const invalid = spawnSync(process.execPath, ['scripts/serve.mjs', 'abc'], { encoding: 'utf8', env, timeout: 20000 });
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /端口无效/);
    for (const value of ['0', '70000', '-1']) {
      const bad = spawnSync(process.execPath, ['scripts/serve.mjs', value], { encoding: 'utf8', env, timeout: 20000 });
      assert.equal(bad.status, 2, value);
    }

    const blocker = createServer();
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const occupied = await new Promise(resolve => {
      const child = spawn(process.execPath, ['scripts/serve.mjs', String(blocker.address().port)], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.once('exit', code => resolve({ code, stderr }));
    });
    await new Promise(resolve => blocker.close(resolve));
    assert.equal(occupied.code, 1);
    assert.match(occupied.stderr, /已被占用/);
    assert.doesNotMatch(occupied.stderr, /at .*node:internal/, '端口被占是可预期的错误，不该打印内部堆栈');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('数据文件带 UTF-8 BOM（PowerShell 5.1 / 旧版记事本保存）时接口照常工作，写回后不再带 BOM', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-bom-'));
  const port = await reservePort();
  await writeFile(join(directory, 'links.json'), '\uFEFF{"links":[{"ID":1,"name":"带 BOM","url":"https://example.com","category":"测试"}]}\n');
  await writeFile(join(directory, 'blocked-ips.json'), '\uFEFF{"ips":[{"ip":"203.0.113.9","note":"测试"}]}');
  const child = await startServer(port, directory);
  const base = `http://127.0.0.1:${port}`;
  try {
    // 回归：旧实现 JSON.parse 直接报错，/api/config 返回 500，保存、同步、MCP 写入全部不可用
    const response = await fetch(base + '/api/config');
    assert.equal(response.status, 200);
    const doc = await response.json();
    assert.equal(doc.links[0].name, '带 BOM');
    const saved = await fetch(base + '/api/config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'If-Match': doc.revision }, body: JSON.stringify({ links: doc.links })
    });
    assert.equal(saved.status, 200);
    assert.equal((await readFile(join(directory, 'links.json')))[0], 0x7b, '写回的文件不再带 BOM');
    const sessions = await (await fetch(base + '/api/server/sessions')).json();
    assert.ok(sessions.blacklist.some(item => item.ip === '203.0.113.9'), '带 BOM 的黑名单文件也要能读');
  } finally {
    await stopServer(child);
    await rm(directory, { recursive: true, force: true });
  }
});
