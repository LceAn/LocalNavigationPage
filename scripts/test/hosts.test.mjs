import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeHosts, ensureHost, findHost, hostForLink, hostLabel,
    migrateHostRegistry, countLinks, makeHostId, dedupeHosts
} from '../hosts.mjs';
import { validateSharedConfig } from '../config-store.mjs';

const link = (ID, extra = {}) => ({ ID, name: '服务 ' + ID, url: 'http://127.0.0.1:' + (8000 + ID), ...extra });

test('normalizeHosts：修剪空白、限制长度、按 ID 去重', () => {
    const hosts = normalizeHosts([
        { id: 'h_aaaa1111', name: '  主力   台式机 ', hostname: ' DESKTOP-70HO5SO ', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'h_aaaa1111', name: '重复 ID 应被丢弃', hostname: 'X' },
        { id: 'h_bbbb2222', name: '   ', hostname: 'only-hostname' },
        { name: '没有 ID 自动生成', hostname: '' },
        null
    ]);
    assert.equal(hosts.length, 3);
    assert.equal(hosts[0].name, '主力 台式机');
    assert.equal(hosts[0].hostname, 'DESKTOP-70HO5SO');
    assert.equal(hosts[1].name, 'only-hostname');
    assert.match(hosts[2].id, /^h_[a-z0-9]{8}$/);
});

test('makeHostId：避开已占用的 ID', () => {
    const used = new Set();
    const first = makeHostId(used);
    used.add(first);
    const second = makeHostId(used);
    assert.notEqual(first, second);
    assert.match(second, /^h_[a-z0-9]{8}$/);
});

test('ensureHost：先按主机名复用，改名后仍能按主机名找回同一台', () => {
    const hosts = [];
    const created = ensureHost(hosts, { name: 'DESKTOP-70HO5SO', hostname: 'DESKTOP-70HO5SO' });
    assert.equal(created.created, true);
    assert.equal(hosts.length, 1);

    const again = ensureHost(hosts, { name: 'desktop-70ho5so', hostname: 'desktop-70ho5so' });
    assert.equal(again.created, false);
    assert.equal(again.host.id, created.host.id);

    // 改名只动 name，主机名仍是匹配依据
    hosts[0].name = '主力台式机';
    const scanned = ensureHost(hosts, { hostname: 'DESKTOP-70HO5SO' });
    assert.equal(scanned.created, false);
    assert.equal(scanned.host.id, created.host.id);
    assert.equal(scanned.host.name, '主力台式机');
    assert.equal(hosts.length, 1);
});

test('ensureHost：只有名称、没有主机名时也能命中', () => {
    const hosts = [{ id: 'h_cccc3333', name: 'NAS', hostname: '', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }];
    const { host, created } = ensureHost(hosts, { name: 'nas' });
    assert.equal(created, false);
    assert.equal(host.id, 'h_cccc3333');
});

test('hostForLink / hostLabel：解析 hostId，旧 device 作为兜底', () => {
    const hosts = [{ id: 'h_dddd4444', name: '主力台式机', hostname: 'DESKTOP-70HO5SO', createdAt: '', updatedAt: '' }];
    assert.equal(hostForLink({ hostId: 'h_dddd4444' }, hosts).name, '主力台式机');
    assert.equal(hostForLink({ device: 'desktop-70ho5so' }, hosts).name, '主力台式机');
    assert.equal(hostLabel({ device: '陌生机器' }, hosts), '陌生机器');
    assert.equal(hostLabel({}, hosts), '');
    assert.equal(findHost(hosts, { id: 'h_nope' }), null);
});

test('migrateHostRegistry：device → hostId，删除旧字段，重复执行不再改动', () => {
    const doc = {
        links: [
            link(1, { device: 'DESKTOP-70HO5SO' }),
            link(2, { device: 'DESKTOP-70HO5SO' }),
            link(3, { device: 'NAS' }),
            link(4)
        ],
        settings: { customCategories: ['开发工具'] }
    };
    const first = migrateHostRegistry(doc);
    assert.equal(first.changed, true);
    assert.equal(first.hosts.length, 2);
    assert.equal(doc.links[0].hostId, doc.links[1].hostId);
    assert.notEqual(doc.links[0].hostId, doc.links[2].hostId);
    assert.equal(doc.links[3].hostId, undefined);
    assert.ok(doc.links.every(item => item.device === undefined));
    assert.deepEqual(doc.settings.customCategories, ['开发工具']);

    const second = migrateHostRegistry(doc);
    assert.equal(second.changed, false);
    assert.equal(second.hosts.length, 2);
});

test('migrateHostRegistry：悬空 hostId 且有 device 时重建，没有 device 时清掉', () => {
    const doc = {
        links: [link(1, { hostId: 'h_missing', device: 'OLD-PC' }), link(2, { hostId: 'h_missing' })],
        settings: { hosts: [] }
    };
    const { hosts } = migrateHostRegistry(doc);
    assert.equal(hosts.length, 1);
    assert.equal(doc.links[0].hostId, hosts[0].id);
    assert.equal(doc.links[1].hostId, undefined);
});

test('countLinks：按主机统计服务数', () => {
    const hosts = [
        { id: 'h_1111aaaa', name: 'A', hostname: 'A', createdAt: '', updatedAt: '' },
        { id: 'h_2222bbbb', name: 'B', hostname: 'B', createdAt: '', updatedAt: '' }
    ];
    const counts = countLinks(hosts, [{ hostId: 'h_1111aaaa' }, { hostId: 'h_1111aaaa' }, { device: 'b' }, {}]);
    assert.equal(counts.get('h_1111aaaa'), 2);
    assert.equal(counts.get('h_2222bbbb'), 1);
});

test('validateSharedConfig：保留主机、清掉悬空引用、device 自动登记', () => {
    const current = {
        settings: { hosts: [{ id: 'h_keep0001', name: '旧主机', hostname: 'OLD' }] }
    };
    const config = validateSharedConfig({
        links: [
            link(1, { hostId: 'h_keep0001' }),
            link(2, { hostId: 'h_ghost00' }),
            link(3, { device: 'NEW-PC' })
        ],
        settings: {}
    }, current);
    assert.equal(config.settings.hosts.length, 2);
    assert.equal(config.links[0].hostId, 'h_keep0001');
    assert.equal(config.links[1].hostId, undefined);
    const created = config.settings.hosts.find(host => host.hostname === 'NEW-PC');
    assert.equal(config.links[2].hostId, created.id);
    assert.equal(config.links[2].device, undefined);
});

test('validateSharedConfig：客户端没带 hosts 时保留服务器上的登记', () => {
    const current = { settings: { hosts: [{ id: 'h_keep0002', name: '主力台式机', hostname: 'DESKTOP-70HO5SO' }] } };
    const config = validateSharedConfig({ links: [link(1, { hostId: 'h_keep0002' })], settings: {} }, current);
    assert.equal(config.settings.hosts.length, 1);
    assert.equal(config.settings.hosts[0].name, '主力台式机');
    assert.equal(config.links[0].hostId, 'h_keep0002');
});

test('validateSharedConfig：hosts 不是数组时拒绝', () => {
    assert.throws(() => validateSharedConfig({ links: [link(1)], settings: { hosts: {} } }, null), /hosts 必须是数组/);
});

test('dedupeHosts：同名主机合并成一条，保留最早创建的那条', () => {
    const { hosts, remap } = dedupeHosts([
        { id: 'h_late0001', name: 'ROG_1070', hostname: 'ROG_1070', createdAt: '2026-12-05T09:33:26.307Z' },
        { id: 'h_early001', name: 'ROG 1070', hostname: 'rog_1070', createdAt: '2026-11-01T00:00:00.000Z' },
        { id: 'h_other001', name: 'E5-1080TI', hostname: 'E5-1080TI', createdAt: '2026-12-01T00:00:00.000Z' }
    ]);
    assert.equal(hosts.length, 2);
    assert.equal(hosts.some(host => host.id === 'h_early001'), true);
    assert.equal(remap.get('h_late0001'), 'h_early001');
    assert.equal(remap.has('h_other001'), false);
});

test('dedupeHosts：不同主机名与没有主机名的记录不动', () => {
    const before = [
        { id: 'h_aaaa0001', name: 'A', hostname: 'HOST-A' },
        { id: 'h_bbbb0002', name: 'B', hostname: 'HOST-B' },
        { id: 'h_cccc0003', name: '只有名字' }
    ];
    const { hosts, remap } = dedupeHosts(before);
    assert.equal(hosts.length, 3);
    assert.equal(remap.size, 0);
});

test('dedupeHosts：多条重复都指向同一条保留记录', () => {
    const { hosts, remap } = dedupeHosts([
        { id: 'h_keep0001', name: 'ROG_1070', hostname: 'ROG_1070', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'h_dup00002', name: 'ROG_1070', hostname: 'ROG_1070', createdAt: '2026-02-01T00:00:00.000Z' },
        { id: 'h_dup00003', name: 'ROG_1070', hostname: 'ROG_1070', createdAt: '2026-03-01T00:00:00.000Z' }
    ]);
    assert.equal(hosts.length, 1);
    assert.equal(hosts[0].id, 'h_keep0001');
    assert.equal(remap.get('h_dup00002'), 'h_keep0001');
    assert.equal(remap.get('h_dup00003'), 'h_keep0001');
});
