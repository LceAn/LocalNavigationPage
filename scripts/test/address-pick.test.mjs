// scripts/test/address-pick.test.mjs — AI 收集提示词的对外地址择优
// 覆盖：虚拟网卡排除、容器网桥排除、局域网/Tailscale 分桶限量、非 IPv4 与私网校验。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { pickPromptAddresses } = require('../../HTML/js/address-pick.js');

test('局域网最多 2 条、Tailscale 最多 1 条，顺序为局域网在前', () => {
    const out = pickPromptAddresses([
        { address: '100.119.168.108', label: 'Tailscale' },
        { address: '192.168.1.10', label: '局域网' },
        { address: '10.0.0.142', label: '局域网' },
        { address: '192.168.1.11', label: '局域网' }
    ]);
    assert.deepEqual(Array.from(out, item => item.address), ['192.168.1.10', '10.0.0.142', '100.119.168.108']);
    assert.deepEqual(Array.from(out, item => item.label), ['局域网', '局域网', 'Tailscale']);
});

test('服务端标记的虚拟网卡一律排除（Docker / WSL / Hyper-V / VMware）', () => {
    const out = pickPromptAddresses([
        { address: '172.17.0.1', label: '虚拟网卡' },
        { address: '192.168.50.1', label: '虚拟网卡' },
        { address: '192.168.1.10', label: '局域网' }
    ]);
    assert.deepEqual(Array.from(out, item => item.address), ['192.168.1.10']);
});

test('容器里看到的 172.x 视为 Docker 网桥，不当局域网', () => {
    const out = pickPromptAddresses([
        { address: '172.18.0.1', label: '局域网' },
        { address: '172.21.0.1', label: '最近访问' },
        { address: '192.168.1.10', label: '局域网' }
    ], { container: true });
    assert.deepEqual(Array.from(out, item => item.address), ['192.168.1.10']);
});

test('非容器模式保留 172.16–31 的真实局域网', () => {
    const out = pickPromptAddresses([{ address: '172.20.5.9', label: '局域网' }]);
    assert.deepEqual(Array.from(out, item => item.address), ['172.20.5.9']);
});

test('只保留 IPv4 私网与 Tailscale：域名、IPv6、公网全部跳过', () => {
    const out = pickPromptAddresses([
        { address: 'desktop.tailnet.ts.net', label: 'Tailscale 域名' },
        { address: '2408:8207::1', label: '其他网络' },
        { address: '8.8.8.8', label: '其他网络' },
        { address: '192.168.1.10', label: '局域网' }
    ]);
    assert.deepEqual(Array.from(out, item => item.address), ['192.168.1.10']);
});

test('同一地址重复出现只保留一次，非法 IPv4 直接丢弃', () => {
    const out = pickPromptAddresses([
        { address: '192.168.1.10', label: '局域网' },
        { address: '192.168.1.10', label: '最近访问' },
        { address: '999.1.1.1', label: '局域网' }
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].address, '192.168.1.10');
});

test('只有虚拟网卡时返回空数组，不让 AI 拿到假地址', () => {
    const out = pickPromptAddresses([
        { address: '172.17.0.1', label: '虚拟网卡' },
        { address: '172.18.0.1', label: '虚拟网卡' }
    ]);
    assert.deepEqual(Array.from(out), []);
});

test('空输入与非法输入不抛错', () => {
    assert.deepEqual(Array.from(pickPromptAddresses(null)), []);
    assert.deepEqual(Array.from(pickPromptAddresses([null, {}, { address: '' }])), []);
});
