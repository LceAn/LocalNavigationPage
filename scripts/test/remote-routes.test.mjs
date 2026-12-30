import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadDataLayer } from './data-harness.mjs';

const loop = 'http://127.0.0.1:3000';
const lan = 'http://192.168.1.20:3000';
const tail = 'http://100.90.1.2:3000';
const service = { ID: 1, hostId: 'h1', urls: [loop, lan, tail].map((address, i) => ({ address, priority: i + 1 })) };

function client(hostname = 'dashboard.example.test') {
    const { api } = loadDataLayer();
    api.location = { hostname, href: 'http://' + hostname + ':8080/' };
    return api;
}

test('远程浏览器首次打开和全线不可达时均不自动选回环，保留手动固定和直达', () => {
    const api = client();
    api.rememberLastUsedLinkUrl(service, loop);
    assert.equal(api.getPreferredUrlInfo(service).address, lan);
    for (const address of [lan, tail]) api.setLinkStatus(address, { online: false, ms: null });
    assert.equal(api.getPreferredUrlInfo(service).address, lan);
    api.setDefaultLinkUrl(service, loop);
    assert.equal(api.getPreferredUrlInfo(service).address, loop);
    api.setDefaultLinkUrl(service, '');
    const opened = [];
    api.open = address => opened.push(address);
    api.openLinkUrl(service, loop, { direct: true });
    assert.deepEqual(opened, [loop]);
    assert.equal(api.getPreferredUrlInfo({ ID: 5, url: loop }).address, loop);
});

test('跨网访问按浏览器延迟选 LAN 或 Tailscale，局域网优先和卡片筛选都跳过回环', () => {
    const api = client('100.90.1.2');
    api.setLinkStatus(loop, { online: true, ms: 1 });
    api.setLinkStatus(lan, { online: null, ms: 40 });
    api.setLinkStatus(tail, { online: true, ms: 10 });
    assert.equal(api.getPreferredUrlInfo(service).address, tail);
    assert.equal(api.getPreferredUrlInfo(service, service.urls, 'local').address, lan);
    api.setSetting('networkMode', 'local');
    assert.equal(api.getPreferredUrlInfo(service).address, lan);
    api.setSetting('networkMode', 'auto');
    api.setLinkStatus(lan, { online: true, ms: 4 });
    assert.equal(api.getPreferredUrlInfo(service).address, lan);
    assert.equal(api.getCachedStatusForUrl(loop), null);
});

test('远程模式跳过本机地址、停用入口和重复地址的后台探测', async () => {
    const api = client('192.168.1.10');
    const requested = [];
    api.fetch = async address => { requested.push(address); return { status: 200 }; };
    const local = ['localhost', 'foo.localhost', '127.3.4.5', '[::1]', '[::ffff:127.0.0.1]', '0.0.0.0'];
    await api.probeLinkStatuses([service, { ...service, ID: 2 }, { enabled: false, url: 'http://disabled.test' },
        ...local.map(host => ({ url: 'http://' + host + ':8080' }))]);
    assert.deepEqual(requested, [lan, tail]);
    assert.equal(api.getUrlProbeState(loop).state, 'local-only');
    assert.equal(api.getHostStatusSummary('h1', [service]).total, 2);
});

test('从 localhost 打开导航时仍可自动选本机地址', async () => {
    const api = client('localhost');
    assert.equal(api.getPreferredUrlInfo(service).address, loop);
    api.fetch = async address => ({ status: address === loop ? 200 : 503 });
    await api.probeLinkStatuses([service]);
    assert.equal(api.getUrlProbeState(loop).state, 'online');
    assert.equal(api.getPreferredUrlInfo(service).address, loop);
});

test('同一主机前两个端口失败不影响第三个，整机离线后下一轮仍能恢复', async () => {
    const api = client();
    const items = [service, { ID: 2, hostId: 'h1', url: lan + '/other' }];
    let online = '';
    api.fetch = async address => ({ status: address === online ? 200 : 503 });
    await api.probeLinkStatuses(items);
    assert.equal(api.getHostStatusSummary('h1', items).state, 'offline');
    online = items[1].url;
    await api.probeLinkStatuses(items);
    assert.equal(api.getUrlProbeState(online).state, 'online');
    assert.equal(api.getHostStatusSummary('h1', items).state, 'online');
    assert.equal(api.getUrlProbeState(lan).text, 'HTTP 503');
});

test('多主机轮流入队，另一台设备不用排在全部慢地址后面', async () => {
    const api = client();
    const requested = [];
    api.fetch = async address => { requested.push(address); return { status: 200 }; };
    const items = Array.from({ length: 12 }, (_, i) => ({ ID: i + 1, hostId: 'a', url: lan + '/' + i }));
    await api.probeLinkStatuses([...items, { ID: 13, hostId: 'b', url: tail }]);
    assert.equal(requested[1], tail);
    assert.equal(requested.length, 13);
});

test('服务延迟中位数去重且不计入模型、离线、未检测与停用的地址', () => {
    const api = client();
    const source = readFileSync(new URL('../../HTML/js/network-environments.js', import.meta.url), 'utf8');
    const summary = new Function('window', 'document', 'getPreferredUrlInfo', 'getCachedStatusForUrl',
        source + '\nreturn getServiceLatencySummary;')(api, { addEventListener() {} }, api.getPreferredUrlInfo, api.getCachedStatusForUrl);
    const list = [4, 11, 500, 1, 6, 1, 1].map((ms, i) => {
        const url = lan + '/' + i;
        api.setLinkStatus(url, { online: i === 1 ? null : i !== 3, ms });
        return { ID: i, url, model: i === 5 ? 'test' : '', enabled: i !== 6 };
    });
    assert.deepEqual(summary([...list, list[0], { url: tail }]), { state: 'measured', ms: 9, count: 4 });
    assert.deepEqual(summary(list.slice(0, 3)), { state: 'measured', ms: 11, count: 3 });
    api.setSetting('probeIntervalMs', 0);
    assert.equal(summary(list), null);
});
