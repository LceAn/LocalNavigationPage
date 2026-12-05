// scripts/test/device-merge.test.mjs — 多设备同服务的展示层合并
// 覆盖：端口服务按 protocol+port 合并、网页按名称+端口、Skills 不合并、
//       关闭开关原样返回、设备数去重、members 保留全部原始条目。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture(items) {
    const context = vm.createContext({
        console,
        URL,
        getNavigationItemKind: item => item.kind || 'site',
        getSafeLinkUrls: item => (item.urls || (item.url ? [{ address: item.url }] : []))
            .map(entry => ({ ...entry, address: String(entry.address || '') })),
        getLinkHost: item => item.host || null
    });
    context.window = context;
    context.globalThis = context;
    vm.runInContext(readFileSync(new URL('../../HTML/js/device-merge.js', import.meta.url), 'utf8'), context);
    return {
        api: context,
        items,
        on: () => Array.from(context.mergeDeviceItems(items, true)),
        off: () => Array.from(context.mergeDeviceItems(items, false))
    };
}

test('关闭合并时每条独立成组，members 只含自己', () => {
    const items = [
        { ID: 1, name: 'MySQL', kind: 'service', port: 3306, device: 'A' },
        { ID: 2, name: 'MySQL', kind: 'service', port: 3306, device: 'B' }
    ];
    const out = fixture(items).off();
    assert.equal(out.length, 2);
    assert.deepEqual(Array.from(out, row => row.ID), [1, 2]);
    assert.deepEqual(Array.from(out[0].members, m => m.ID), [1]);
    assert.equal(out[0].deviceCount, 1);
});

test('端口服务：同协议同端口但不同设备 → 合并成一张卡片', () => {
    const items = [
        { ID: 1, name: 'MySQL', kind: 'service', protocol: 'tcp', port: 3306, device: 'e5-1080ti', category: '数据库' },
        { ID: 2, name: 'MySQL 备库', kind: 'service', protocol: 'tcp', port: 3306, device: 'nas', category: '数据库' }
    ];
    const out = fixture(items).on();
    assert.equal(out.length, 1);
    assert.equal(out[0].deviceCount, 2);
    assert.deepEqual(Array.from(out[0].members, m => m.ID), [1, 2]);
    // 合并后展开 primary 的字段，卡片照常渲染
    assert.equal(out[0].name, 'MySQL');
    assert.equal(out[0].category, '数据库');
});

test('端口服务：不同端口不合并；协议不同也不合并', () => {
    const items = [
        { ID: 1, kind: 'service', port: 3306, device: 'A' },
        { ID: 2, kind: 'service', port: 3307, device: 'B' },
        { ID: 3, kind: 'service', port: 3306, protocol: 'udp', device: 'C' }
    ];
    const out = fixture(items).on();
    assert.equal(out.length, 3);
});

test('网页链接：名称 + 端口都相同才合并，同名不同端口视为两套部署', () => {
    const items = [
        { ID: 1, name: 'Jellyfin', kind: 'site', url: 'http://10.0.0.5:8096/', device: 'A' },
        { ID: 2, name: 'jellyfin', kind: 'site', url: 'http://10.0.0.9:8096/', device: 'B' },
        { ID: 3, name: 'Jellyfin', kind: 'site', url: 'http://10.0.0.7:8920/', device: 'C' },
        { ID: 4, name: 'Emby', kind: 'site', url: 'http://10.0.0.8:8096/', device: 'D' }
    ];
    const out = fixture(items).on();
    assert.equal(out.length, 3);
    const merged = out.find(row => row.deviceCount === 2);
    assert.ok(merged, '应有一条两台设备的合并卡片');
    assert.deepEqual(Array.from(merged.members, m => m.ID), [1, 2]);
});

test('Skills 不合并（copyValue 是各自机器的路径）', () => {
    const items = [
        { ID: 1, name: 'deploy', kind: 'skill', copyValue: '/home/a/skills/deploy', device: 'A' },
        { ID: 2, name: 'deploy', kind: 'skill', copyValue: '/home/b/skills/deploy', device: 'B' }
    ];
    assert.equal(fixture(items).on().length, 2);
});

test('deviceCount 按设备名去重：同一设备上的两条不重复计数', () => {
    const items = [
        { ID: 1, kind: 'service', port: 3306, device: 'A' },
        { ID: 2, kind: 'service', port: 3306, device: 'A' },
        { ID: 3, kind: 'service', port: 3306, device: 'B' }
    ];
    const out = fixture(items).on();
    assert.equal(out.length, 1);
    assert.equal(out[0].members.length, 3);
    assert.equal(out[0].deviceCount, 2);
});

test('主机表里的名称优先于 device 字符串', () => {
    const items = [
        { ID: 1, kind: 'service', port: 3306, device: 'DESKTOP-A', host: { name: '书房主机' } },
        { ID: 2, kind: 'service', port: 3306, device: 'DESKTOP-B', host: { name: '客厅主机' } }
    ];
    const out = fixture(items).on();
    assert.equal(out[0].deviceCount, 2);
});

test('空名称链接不误合并，按 ID 各自独立', () => {
    const items = [
        { ID: 10, name: '', kind: 'site', url: 'http://a:80/' },
        { ID: 11, name: '', kind: 'site', url: 'http://b:80/' }
    ];
    assert.equal(fixture(items).on().length, 2);
});
