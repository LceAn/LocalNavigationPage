// scripts/test/metadata-fields.test.mjs — 卡片的描述与运行设备
// 覆盖：字段保留与截断、设备归属判定（不误标路由器/NAS）、常见服务描述映射
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isLocalService, addressesOf } from '../backfill-metadata.mjs';
import { descriptionFor } from '../scan-local.mjs';

function linksDataFixture() {
    const context = vm.createContext({
        console,
        URL,
        getSetting: (name, fallback) => fallback,
        setSetting: () => {},
        location: { href: 'http://127.0.0.1:8080/' },
        document: { addEventListener() {}, querySelectorAll: () => [] }
    });
    context.window = context;
    vm.runInContext(readFileSync(new URL('../../HTML/js/links-data.js', import.meta.url), 'utf8'), context);
    return context;
}

test('normalizeLinks：保留并修剪 description / device', () => {
    const api = linksDataFixture();
    const [link] = api.normalizeLinks([
        { ID: 1, name: 'Gitea', url: 'http://127.0.0.1:3000', description: '  轻量 Git 服务  ', device: ' DESKTOP-70HO5SO ' }
    ]);
    assert.equal(link.description, '轻量 Git 服务');
    assert.equal(link.device, 'DESKTOP-70HO5SO');
});

test('normalizeLinks：超长字段截断，空值不写入', () => {
    const api = linksDataFixture();
    const [long] = api.normalizeLinks([
        { ID: 1, name: 'X', url: 'http://x.test', description: 'a'.repeat(200), device: 'b'.repeat(120), hostId: 'h'.repeat(60) }
    ]);
    assert.equal(long.description.length, 120);
    assert.equal(long.device.length, 80);
    assert.equal(long.hostId.length, 40);

    const [empty] = api.normalizeLinks([
        { ID: 2, name: 'Y', url: 'http://y.test', description: '   ', device: '', hostId: '  ' }
    ]);
    assert.equal(Object.prototype.hasOwnProperty.call(empty, 'description'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(empty, 'device'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(empty, 'hostId'), false);
});

test('addressesOf：url 与 urls 两种格式都能取到地址', () => {
    assert.deepEqual(Array.from(addressesOf({ url: 'http://a:1' })), ['http://a:1']);
    assert.deepEqual(
        Array.from(addressesOf({ urls: [{ address: 'http://b:2' }, { address: ' http://c:3 ' }] })),
        ['http://b:2', 'http://c:3']
    );
});

test('isLocalService：只标本机服务，路由器 / NAS / 公网不标', () => {
    const selfHosts = new Set(['10.0.0.142', '100.119.168.108']);
    assert.equal(isLocalService({ urls: [{ address: 'http://127.0.0.1:3000' }] }, selfHosts), true);
    assert.equal(isLocalService({ urls: [{ address: 'http://10.0.0.142:3000' }] }, selfHosts), true);
    assert.equal(isLocalService({ urls: [{ address: 'http://192.168.1.1' }] }, selfHosts), false);
    assert.equal(isLocalService({ urls: [{ address: 'http://192.168.1.100:5000' }] }, selfHosts), false);
    assert.equal(isLocalService({ url: 'https://www.google.com' }, selfHosts), false);
});

test('descriptionFor：常见服务有说明，未知服务返回空串', () => {
    assert.match(descriptionFor('Gitea'), /Git/);
    assert.match(descriptionFor('Port-Light'), /端口/);
    assert.match(descriptionFor('Nginx Proxy Manager'), /反向代理/);
    assert.match(descriptionFor('IT Tools'), /工具/);
    assert.equal(descriptionFor('某个不认识的服务'), '');
    assert.equal(descriptionFor(''), '');
});
