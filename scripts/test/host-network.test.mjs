// scripts/test/host-network.test.mjs — 宿主机网络快照与 Host 解析
// 覆盖：局域网/Tailscale 筛选、虚拟网卡排除、IPv6 与链路本地忽略、Host 头解析边界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectHostAddresses, parseHostHeader, buildHostSnapshot } from '../host-network.mjs';

const v4 = (address, internal = false) => [{ family: 'IPv4', address, internal }];

test('collectHostAddresses: 真实局域网在前、Tailscale 在后，虚拟网卡排除', () => {
    const picked = collectHostAddresses({
        'Loopback Pseudo-Interface 1': v4('127.0.0.1', true),
        '以太网': v4('10.0.0.142'),
        'vEthernet (WSL)': v4('172.24.224.1'),
        'VirtualBox Host-Only': v4('192.168.56.1'),
        'Tailscale': v4('100.119.168.108'),
        'WLAN': v4('169.254.77.9')
    });
    assert.deepEqual(picked.map(item => item.address), ['10.0.0.142', '100.119.168.108']);
    assert.deepEqual(picked.map(item => item.label), ['局域网', 'Tailscale']);
    assert.equal(picked[0].iface, '以太网');
});

test('collectHostAddresses: 两个局域网 + Tailscale 全部保留，IPv6 不参与', () => {
    const picked = collectHostAddresses({
        '以太网': v4('192.168.2.10'),
        'WLAN': v4('192.168.3.20'),
        'Tailscale': v4('100.64.1.2'),
        'en0': [{ family: 'IPv6', address: 'fd00::1', internal: false }]
    });
    assert.deepEqual(picked.map(item => item.address), ['192.168.2.10', '192.168.3.20', '100.64.1.2']);
});

test('collectHostAddresses: 只有虚拟网卡时返回空，不把容器/虚拟网段当成对外地址', () => {
    const picked = collectHostAddresses({
        'vEthernet (WSL)': v4('172.24.224.1'),
        'Docker Desktop': v4('172.21.0.2'),
        'Loopback': v4('127.0.0.1', true)
    });
    assert.deepEqual(picked, []);
});

test('collectHostAddresses: 接口名看不出虚拟时，按 VirtualBox 网段排除', () => {
    const picked = collectHostAddresses({
        '以太网': v4('192.168.56.1'), // VirtualBox Host-Only，接口名伪装成真实网卡
        'NIC1': v4('10.0.0.142')
    });
    assert.deepEqual(picked.map(item => item.address), ['10.0.0.142']);
});

test('parseHostHeader: IPv4 / 域名 / IPv6 字面量', () => {
    assert.deepEqual(parseHostHeader('10.0.0.142:8080'), { host: '10.0.0.142', port: 8080 });
    assert.deepEqual(parseHostHeader('100.119.168.108'), { host: '100.119.168.108', port: 8080 });
    assert.deepEqual(parseHostHeader('nas.tailnet.ts.net:443', 80), { host: 'nas.tailnet.ts.net', port: 443 });
    assert.deepEqual(parseHostHeader('[fd00::1]:9000'), { host: 'fd00::1', port: 9000 });
});

test('parseHostHeader: 回环与非法值返回 null', () => {
    for (const raw of ['localhost:8080', '127.0.0.1:8080', '127.1.2.3', '[::1]:8080', '::1', 'http://x:1', '', '   ']) {
        assert.equal(parseHostHeader(raw), null, `${raw} 不应被记录`);
    }
});

test('buildHostSnapshot: 含时间、主机名、MagicDNS 与地址数组', () => {
    const snapshot = buildHostSnapshot({ '以太网': v4('10.0.0.142') }, 'desktop-70ho5so.tailf0d8b.ts.net');
    assert.ok(!Number.isNaN(Date.parse(snapshot.updatedAt)));
    assert.equal(typeof snapshot.hostname, 'string');
    assert.equal(snapshot.dnsName, 'desktop-70ho5so.tailf0d8b.ts.net');
    assert.deepEqual(snapshot.addresses.map(item => item.address), ['10.0.0.142']);
});
