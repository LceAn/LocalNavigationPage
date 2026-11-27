// 脚本扫描的多类型产出回归：端口服务 / 去重 / 配置校验
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanLocalServices, isPortServiceEntry, toPortService, mergeLinks } from '../scan-local.mjs';
import { validateSharedConfig } from '../config-store.mjs';

function fakeShell(listeners) {
  const win32 = process.platform === 'win32';
  return command => {
    if (command.startsWith('netstat')) {
      if (!win32) return '';
      return listeners.map(([port, pid]) =>
        `  TCP    0.0.0.0:${String(port).padEnd(14)}0.0.0.0:0              LISTENING       ${pid}`).join('\r\n');
    }
    if (command.startsWith('ss ')) {
      return listeners.map(([port, pid]) =>
        `LISTEN 0      4096         0.0.0.0:${port}       0.0.0.0:*    users:(("svc",pid=${pid},fd=4))`).join('\n');
    }
    return '';
  };
}

const entry = port => ({
  port, pid: 1234, addrs: new Set(['0.0.0.0']), probe: null,
  container: null, processName: '', containerPort: 0
});

test('isPortServiceEntry：数据库/SSH 类端口收为端口服务，网页端口不算', () => {
  assert.equal(isPortServiceEntry(entry(3306)), true);
  assert.equal(isPortServiceEntry(entry(22)), true);
  assert.equal(isPortServiceEntry(entry(6379)), true);
  assert.equal(isPortServiceEntry(entry(3001)), false);
});

test('toPortService：产出符合 kind=service 白名单的条目', () => {
  const svc = toPortService(entry(3306), new Map(), '2026-11-27T00:00:00.000Z');
  assert.equal(svc.kind, 'service');
  assert.equal(svc.name, 'MySQL');
  assert.equal(svc.service, 'mysql');
  assert.equal(svc.port, 3306);
  assert.equal(svc.protocol, 'tcp');
  assert.equal(svc.source, 'scan');
  assert.equal(svc.state, 'listen');
  assert.equal(svc.password, undefined);
});

test('scanLocalServices：同时返回网页服务与端口服务', async () => {
  const { services, portServices } = await scanLocalServices({ shell: fakeShell([[3001, 4100], [3306, 4200]]), localOnly: true });
  assert.ok(services.some(s => s.port === 3001), '网页端口仍在 services');
  const mysql = portServices.find(s => s.port === 3306);
  assert.ok(mysql, 'MySQL 端口应单独成为端口服务');
  assert.equal(mysql.kind, 'service');
  assert.equal(mysql.category, '数据库');
});

test('mergeLinks：端口服务按主机+协议+端口去重，重复执行不新增', () => {
  const incoming = [
    { ID: 1, kind: 'service', name: 'MySQL', port: 3306, protocol: 'tcp', category: '数据库', device: 'DESKTOP-01' },
    { ID: 2, kind: 'service', name: 'MySQL（重复）', port: 3306, protocol: 'tcp', category: '数据库', device: 'DESKTOP-01' },
    { ID: 3, kind: 'service', name: 'PostgreSQL', port: 5432, protocol: 'tcp', category: '数据库', device: 'DESKTOP-01' }
  ];
  const { doc, added } = mergeLinks({ links: [], settings: {} }, incoming);
  assert.equal(added, 2);
  assert.deepEqual(doc.links.map(link => link.port), [3306, 5432]);
  const again = mergeLinks(doc, incoming);
  assert.equal(again.added, 0);
});

test('validateSharedConfig：允许无 URL 的端口服务，并剥离密码字段', () => {
  const result = validateSharedConfig({
    links: [{ ID: 1, name: 'MySQL', kind: 'service', port: 3306, category: '数据库', password: 'hunter2', token: 'abc' }],
    settings: {}
  }, {});
  assert.equal(result.links.length, 1);
  assert.equal(result.links[0].kind, 'service');
  assert.equal(result.links[0].password, undefined);
  assert.equal(result.links[0].token, undefined);
});
