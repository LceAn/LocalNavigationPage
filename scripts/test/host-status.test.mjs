// scripts/test/host-status.test.mjs — 设备级在线状态聚合
// 覆盖：同机任一地址可达即在线、全离线判定、未检测不能下结论、离线标记的展示文案。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDataLayer } from './data-harness.mjs';

const links = [
    { ID: 1, name: 'MySQL', kind: 'service', hostId: 'h1', urls: [{ address: 'http://10.0.0.1:3306' }] },
    { ID: 2, name: 'Redis', kind: 'service', hostId: 'h1', urls: [{ address: 'http://10.0.0.1:6379' }] },
    { ID: 3, name: 'NAS', kind: 'site', hostId: 'h2', urls: [{ address: 'http://10.0.0.2:5000' }] }
];

test('同机任一地址可达即判定设备在线', () => {
    const { api } = loadDataLayer();
    api.setLinkStatus('http://10.0.0.1:3306', { online: false, ms: null });
    api.setLinkStatus('http://10.0.0.1:6379', { online: true, ms: 12 });
    const summary = api.getHostStatusSummary('h1', links);
    assert.equal(summary.state, 'online');
    assert.equal(summary.online, 1);
    assert.equal(summary.total, 2);
    assert.equal(summary.ms, 12);
});

test('全部地址离线才判定设备离线；有未检测的地址时不下结论', () => {
    const { api } = loadDataLayer();
    api.setLinkStatus('http://10.0.0.1:3306', { online: false, ms: null });
    assert.equal(api.getHostStatusSummary('h1', links).state, 'unknown', '还有一条未检测');
    assert.equal(api.isHostKnownOffline('h1', links), false);
    api.setLinkStatus('http://10.0.0.1:6379', { online: false, ms: null });
    assert.equal(api.getHostStatusSummary('h1', links).state, 'offline');
    assert.equal(api.isHostKnownOffline('h1', links), true);
});

test('设备离线标记让同机服务直接显示「设备离线」', () => {
    const { api } = loadDataLayer();
    api.setLinkStatus('http://10.0.0.1:3306', { online: false, ms: null });
    api.setLinkStatus('http://10.0.0.1:6379', { online: false, ms: null });
    api.markAddressesHostOffline(['http://10.0.0.1:3306', 'http://10.0.0.1:6379']);
    assert.equal(api.getUrlProbeState('http://10.0.0.1:3306').text, '设备离线');
    assert.equal(api.getUrlProbeState('http://10.0.0.1:6379').state, 'unreachable');
});

test('设备离线标记不覆盖已验证可达的地址', () => {
    const { api } = loadDataLayer();
    api.setLinkStatus('http://10.0.0.1:3306', { online: true, ms: 5 });
    api.markAddressesHostOffline(['http://10.0.0.1:3306']);
    assert.equal(api.getUrlProbeState('http://10.0.0.1:3306').state, 'online');
});

test('没有 hostId 的条目不影响其他设备统计', () => {
    const { api } = loadDataLayer();
    api.setLinkStatus('http://10.0.0.2:5000', { online: true, ms: 30 });
    assert.equal(api.getHostStatusSummary('h2', links).state, 'online');
    assert.equal(api.getHostStatusSummary('h1', links).state, 'unknown');
});
