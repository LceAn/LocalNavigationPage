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

test('导入链接：0.0.0.0 归一化，不同设备上的同一地址各自保留', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lnp-import-addr-'));
  const port = await reservePort();
  const { child, token, base } = await startServer(port, directory);
  try {
    const sameUrl = 'http://0.0.0.0:8080/';
    const payload = {
      links: [
        { name: '面板 A', url: sameUrl, device: 'e5-1080ti', category: '监控' },
        { name: '面板 B', url: sameUrl, device: 'nas', category: '监控' },
        { name: '面板 A 重复', url: sameUrl, device: 'e5-1080ti', category: '监控' }
      ]
    };
    const result = await (await post(base, '/api/links/import', payload, token)).json();
    assert.equal(result.added, 2, '不同设备同地址都要保留，同设备同地址才跳过');
    assert.equal(result.skippedDuplicates, 1);

    const doc = JSON.parse(await readFile(join(directory, 'links.json'), 'utf8'));
    const imported = doc.links.filter(link => ['面板 A', '面板 B', '面板 A 重复'].includes(link.name));
    assert.equal(imported.length, 2);
    assert.ok(imported.every(link => link.url === 'http://127.0.0.1:8080/'), '落盘地址已归一化');
    assert.equal(new Set(imported.map(link => link.hostId)).size, 2, '两台设备各自登记为主机');
    // 重启后再导入同样三条：hostId 稳定，全部应判为重复
    const repeatResult = await (await post(base, '/api/links/import', payload, token)).json();
    assert.equal(repeatResult.added, 0, '写入后的稳定键必须能挡住重复导入');

    // urls 数组形式同样归一化，且无 device 的旧数据仍按地址去重
    const arrayPayload = { links: [{ name: '数组地址', urls: [
      { address: 'http://0.0.0.0:9000/', label: '本地', priority: 1 },
      { address: 'http://10.0.0.5:9000/', label: '局域网', priority: 2 }
    ] }] };
    const arrayResult = await (await post(base, '/api/links/import', arrayPayload, token)).json();
    assert.equal(arrayResult.added, 1);
    const doc2 = JSON.parse(await readFile(join(directory, 'links.json'), 'utf8'));
    const arrayLink = doc2.links.find(link => link.name === '数组地址');
    assert.equal(arrayLink.urls[0].address, 'http://127.0.0.1:9000/');
    assert.equal(arrayLink.urls[1].address, 'http://10.0.0.5:9000/');
    const again = await (await post(base, '/api/links/import', arrayPayload, token)).json();
    assert.equal(again.added, 0, '无 device 的重复地址仍去重');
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
