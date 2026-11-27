// 端口服务的写入与检测 API 集成回归
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';

async function reservePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function startServer(port, directory) {
  const child = spawn(process.execPath, ['scripts/serve.mjs', String(port)], {
    env: { ...process.env, LNP_DATA_DIR: directory, SERVE_HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe']
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(([code]) => { throw new Error('server exit ' + code); })
  ]);
  const token = JSON.parse(await readFile(join(directory, 'api-token.json'), 'utf8')).token;
  return { child, token, base: 'http://127.0.0.1:' + port };
}

async function stopServer(child) {
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

const post = (base, path, body, token) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: JSON.stringify(body)
});

test('导入端口服务：敏感字段被剥离、按主机+端口去重、配置校验放行', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-service-'));
  const port = await reservePort();
  const { child, token, base } = await startServer(port, directory);
  try {
    const payload = {
      links: [{
        name: 'MySQL', kind: 'service', port: 3306, protocol: 'tcp', service: 'mysql',
        listen: '0.0.0.0', category: '数据库', device: 'DESKTOP-01',
        credentialRef: 'onepassword://Private/MySQL', credentialHint: '账号 root',
        password: 'hunter2', token: 'abc', apiKey: 'xyz', secret: 's'
      }]
    };
    const first = await (await post(base, '/api/links/import', payload, token)).json();
    assert.equal(first.added, 1);

    let doc = JSON.parse(await readFile(join(directory, 'links.json'), 'utf8'));
    const saved = doc.links.find(link => link.kind === 'service');
    assert.ok(saved, '端口服务应落盘');
    assert.equal(saved.port, 3306);
    assert.equal(saved.credentialRef, 'onepassword://Private/MySQL');
    assert.equal(saved.credentialHint, '账号 root');
    assert.equal(saved.hostId?.startsWith('h_'), true, 'device 应登记为主机');
    for (const key of ['password', 'token', 'apiKey', 'secret']) {
      assert.equal(Object.hasOwn(saved, key), false, key + ' 不得落盘');
    }

    // 同一主机 + 协议 + 端口重复导入不再新增
    const second = await (await post(base, '/api/links/import', payload, token)).json();
    assert.equal(second.added, 0);
    assert.equal(second.skippedDuplicates, 1);

    // PUT /api/config 也要保留端口服务并继续清洗敏感字段
    const config = await (await fetch(base + '/api/config')).json();
    const tampered = {
      links: config.links.map(link => ({ ...link, password: 'again', token: 'again' })),
      settings: config.settings
    };
    const put = await fetch(base + '/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'If-Match': config.revision, Authorization: 'Bearer ' + token },
      body: JSON.stringify(tampered)
    });
    assert.equal(put.status, 200);
    doc = JSON.parse(await readFile(join(directory, 'links.json'), 'utf8'));
    assert.ok(doc.links.every(link => !Object.hasOwn(link, 'password') && !Object.hasOwn(link, 'token')), '所有类型都不应落盘凭据');
    assert.equal(doc.links.find(link => link.kind === 'service')?.port, 3306);

    // 检测接口：不存在的 linkId 返回 404，不能探测任意端口
    const missing = await post(base, '/api/service/inspect', { linkId: 99999 }, token);
    assert.equal(missing.status, 404);
    const serviceId = saved.ID;
    const noTarget = await post(base, '/api/service/inspect', { linkId: serviceId, host: '169.254.169.254', port: 80 }, token);
    assert.equal(noTarget.status, 200, '只按已登记条目检测，忽略传入的 host/port');
  } finally {
    await stopServer(child);
    await rm(directory, { recursive: true, force: true });
  }
});

test('/api/service/inspect：对已登记端口做真实 TCP 连通检测', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-probe-'));
  const serverPort = await reservePort();
  const listener = createServer();
  await new Promise(resolve => listener.listen(serverPort, '127.0.0.1', resolve));
  await writeFile(join(directory, 'links.json'), JSON.stringify({
    links: [{ ID: 1, name: '测试端口', kind: 'service', port: serverPort, protocol: 'tcp', listen: '127.0.0.1', category: '其他服务' }],
    settings: {}
  }, null, 4) + '\n');
  const port = await reservePort();
  const { child, token, base } = await startServer(port, directory);
  try {
    const online = await (await post(base, '/api/service/inspect', { linkId: 1 }, token)).json();
    assert.equal(online.state, 'online');
    assert.ok(online.ms >= 1);
    assert.equal(online.port, serverPort);
    await new Promise(resolve => listener.close(resolve));
    const offline = await (await post(base, '/api/service/inspect', { linkId: 1 }, token)).json();
    assert.equal(offline.state, 'offline');
    assert.equal(offline.ms, null);
  } finally {
    listener.close();
    await stopServer(child);
    await rm(directory, { recursive: true, force: true });
  }
});
