// 端口服务（kind: service）数据规则回归
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../service-meta.mjs';

const mysql = { name: 'MySQL', kind: 'service', port: 3306, device: 'DESKTOP-01' };

test('normalizeServiceLink：按端口补服务标识与分类，默认 TCP', () => {
  const link = M.normalizeServiceLink(mysql);
  assert.equal(link.kind, 'service');
  assert.equal(link.port, 3306);
  assert.equal(link.protocol, 'tcp');
  assert.equal(link.service, 'mysql');
  assert.equal(link.category, '数据库');
  assert.equal(link.source, 'manual');
  assert.equal(link.state, 'listen');
});

test('normalizeServiceLink：只返回白名单字段，密码/密钥/令牌一律丢弃', () => {
  const link = M.normalizeServiceLink({
    ...mysql, password: 'hunter2', token: 'abc', apiKey: 'xyz', secret: 's',
    privateKey: 'k', credential: 'c', authorization: 'Bearer x', unknownField: 1
  });
  assert.ok(link);
  for (const key of ['password', 'token', 'apiKey', 'secret', 'privateKey', 'credential', 'authorization', 'unknownField']) {
    assert.equal(Object.hasOwn(link, key), false, key + ' 不应落盘');
  }
});

test('sanitizeServiceLink：已有条目里的敏感字段被清洗掉', () => {
  const link = M.sanitizeServiceLink({ ID: 7, ...mysql, password: '123456', apikey: 'abc' });
  assert.equal(link.ID, 7);
  assert.equal(link.password, undefined);
  assert.equal(link.apikey, undefined);
});

test('credentialRef：只接受密码管理器的安全 scheme', () => {
  assert.equal(M.cleanCredentialRef('onepassword://Private/MySQL'), 'onepassword://Private/MySQL');
  assert.equal(M.cleanCredentialRef('https://vault.example/item'), 'https://vault.example/item');
  assert.equal(M.cleanCredentialRef('javascript:alert(1)'), '');
  assert.equal(M.cleanCredentialRef('data:text/html,x'), '');
  assert.equal(M.cleanCredentialRef('file:///etc/shadow'), '');
});

test('端口校验：非法端口返回 null', () => {
  for (const port of [0, -1, 65536, 'abc', null, undefined]) {
    assert.equal(M.normalizeServiceLink({ name: 'X', port }), null);
  }
  assert.equal(M.normalizeServiceLink({ port: 3306 }), null, '缺名称也不合法');
});

test('serviceIdentity：同主机同协议同端口视为同一条', () => {
  assert.equal(M.serviceIdentity({ hostId: 'h_1', port: 3306, protocol: 'tcp' }), M.serviceIdentity({ hostId: 'h_1', port: 3306 }));
  assert.notEqual(M.serviceIdentity({ hostId: 'h_1', port: 3306 }), M.serviceIdentity({ hostId: 'h_2', port: 3306 }));
  assert.notEqual(M.serviceIdentity({ hostId: 'h_1', port: 3306 }), M.serviceIdentity({ hostId: 'h_1', port: 3307 }));
});

test('serviceConnection：生成连接命令但绝不含真实密码', () => {
  const command = M.serviceConnection({ port: 3306, service: 'mysql' }, { hostname: '10.0.0.5' });
  assert.match(command, /mysql -h 10\.0\.0\.5 -P 3306/);
  assert.equal(command.includes('hunter2'), false);
  assert.equal(command.includes('<密码>'), false);
  const ssh = M.serviceConnection({ port: 22 }, { hostname: '10.0.0.5' });
  assert.match(ssh, /ssh <用户名>@10\.0\.0\.5 -p 22/);
});

test('serviceIconFor / serviceSummary：按端口给图标与摘要', () => {
  assert.equal(M.serviceIconFor({ port: 3306 }), 'ri-database-2-line');
  assert.equal(M.serviceIconFor({ port: 22 }), 'ri-terminal-box-line');
  assert.equal(M.serviceSummary({ port: 5432, protocol: 'tcp' }), 'TCP · 5432');
});
