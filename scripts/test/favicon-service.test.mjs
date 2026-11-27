// scripts/test/favicon-service.test.mjs — 服务端 Logo 抓取
// 覆盖：origin 白名单、icon 声明解析、内容校验、候选回退、重定向不越界。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseIconLinks, registeredOrigins, isAllowedFaviconTarget, looksLikeImage,
    iconCandidateUrls, resolveServiceIcon, faviconCacheKey, originOf,
    isLoopbackHost, rewriteLoopbackTarget
} from '../favicon-service.mjs';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function mockFetch(routes) {
    const calls = [];
    const fetchImpl = async url => {
        calls.push(url);
        const route = routes[url];
        if (!route) {
            return { status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
        }
        const body = route.body || Buffer.alloc(0);
        return {
            status: route.status || 200,
            headers: { get: name => (route.headers || {})[String(name).toLowerCase()] ?? null },
            arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
        };
    };
    fetchImpl.calls = calls;
    return fetchImpl;
}

test('registeredOrigins：汇总单地址与多地址的 origin，忽略非 http', () => {
    const origins = registeredOrigins([
        { url: 'http://192.168.1.5:3000/app' },
        { urls: [{ address: 'https://a.example:8443/x' }, { address: 'http://b.example/' }] },
        { urls: [{ address: 'file:///tmp/x' }] }
    ]);
    assert.deepEqual(origins.sort(), ['http://192.168.1.5:3000', 'http://b.example', 'https://a.example:8443']);
    assert.equal(originOf('http://10.0.0.1:80/x'), 'http://10.0.0.1');
});

test('isAllowedFaviconTarget：只放行白名单 host，并挡掉自身与带凭据的 URL', () => {
    const origins = ['http://192.168.1.5:3000'];
    assert.equal(isAllowedFaviconTarget('http://192.168.1.5:3000', origins), true);
    assert.equal(isAllowedFaviconTarget('http://192.168.1.5:3001', origins), false);
    assert.equal(isAllowedFaviconTarget('http://192.168.1.5:3000', origins, ['192.168.1.5:3000']), false);
    assert.equal(isAllowedFaviconTarget('file:///etc/passwd', origins), false);
    assert.equal(isAllowedFaviconTarget('http://user:pass@192.168.1.5:3000', origins), false);
});

test('parseIconLinks：解析相对与绝对 icon，丢弃外链与 data URI', () => {
    const html = `
      <link rel="icon" href="/static/logo.png">
      <link rel="shortcut icon" href="favicon.ico">
      <link rel="apple-touch-icon" href="https://cdn.other.com/touch.png">
      <link rel="icon" href="data:image/png;base64,AAAA">
      <link rel="stylesheet" href="/style.css">
    `;
    assert.deepEqual(parseIconLinks(html, 'http://10.0.0.5:8080/'), [
        'http://10.0.0.5:8080/static/logo.png',
        'http://10.0.0.5:8080/favicon.ico'
    ]);
});

test('iconCandidateUrls：声明图标在前，常见路径兜底在后且去重', () => {
    const urls = iconCandidateUrls(
        'http://10.0.0.5:8080',
        '<link rel="icon" href="/favicon.ico">',
        'http://10.0.0.5:8080/'
    );
    assert.equal(urls[0], 'http://10.0.0.5:8080/favicon.ico');
    assert.ok(urls.includes('http://10.0.0.5:8080/favicon.png'));
    assert.equal(urls.filter(url => url.endsWith('/favicon.ico')).length, 1);
});

test('looksLikeImage：识别 PNG/SVG，拒绝 SPA 返回的 HTML 与 JSON', () => {
    assert.equal(looksLikeImage('image/png', PNG), true);
    assert.equal(looksLikeImage('text/plain', PNG), true);
    assert.equal(looksLikeImage('text/html; charset=utf-8', Buffer.from('<!doctype html><html></html>')), false);
    assert.equal(looksLikeImage('application/json', Buffer.from('{"error":"nope"}')), false);
    assert.equal(looksLikeImage('image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), true);
    assert.equal(looksLikeImage('', Buffer.from('<!doctype html>')), false);
});

test('resolveServiceIcon：从首页声明的图标拿到图片', async () => {
    const origin = 'http://10.0.0.9:8096';
    const fetchImpl = mockFetch({
        [origin + '/']: { body: Buffer.from('<html><head><link rel="icon" href="/web/logo.png"></head></html>'), headers: { 'content-type': 'text/html' } },
        [origin + '/web/logo.png']: { body: PNG, headers: { 'content-type': 'image/png' } }
    });
    const result = await resolveServiceIcon(origin, { fetchImpl, origins: [origin] });
    assert.ok(result);
    assert.equal(result.contentType, 'image/png');
    assert.equal(result.sourceUrl, origin + '/web/logo.png');
    assert.equal(result.body.length, PNG.length);
});

test('resolveServiceIcon：/favicon.ico 返回 SPA HTML 时继续尝试下一个候选', async () => {
    const origin = 'http://10.0.0.11:8080';
    const fetchImpl = mockFetch({
        [origin + '/']: { body: Buffer.from('<html><body>app</body></html>'), headers: { 'content-type': 'text/html' } },
        [origin + '/favicon.ico']: { body: Buffer.from('<!doctype html><html></html>'), headers: { 'content-type': 'text/html' } },
        [origin + '/favicon.png']: { body: PNG, headers: { 'content-type': 'image/png' } }
    });
    const result = await resolveServiceIcon(origin, { fetchImpl, origins: [origin] });
    assert.equal(result.sourceUrl, origin + '/favicon.png');
});

test('resolveServiceIcon：目标不在白名单时直接拒绝，不发出任何请求', async () => {
    const fetchImpl = mockFetch({});
    const result = await resolveServiceIcon('http://10.0.0.99:1234', { fetchImpl, origins: ['http://10.0.0.1:80'] });
    assert.equal(result, null);
    assert.deepEqual(fetchImpl.calls, []);
});

test('resolveServiceIcon：重定向到白名单外主机时停止跟随', async () => {
    const origin = 'http://10.0.0.12:3000';
    const calls = [];
    const fetchImpl = async url => {
        calls.push(url);
        return {
            status: 302,
            headers: { get: name => (String(name).toLowerCase() === 'location' ? 'http://evil.example/logo.png' : null) },
            arrayBuffer: async () => new ArrayBuffer(0)
        };
    };
    const result = await resolveServiceIcon(origin, { fetchImpl, origins: [origin] });
    assert.equal(result, null);
    assert.ok(!calls.some(url => url.includes('evil.example')));
});

test('faviconCacheKey：同一 origin 稳定、不同 origin 相异', () => {
    assert.equal(faviconCacheKey('http://a:1'), faviconCacheKey('http://a:1'));
    assert.notEqual(faviconCacheKey('http://a:1'), faviconCacheKey('http://a:2'));
});

test('rewriteLoopbackTarget：回环目标改写成同端口的非回环登记地址（容器场景）', () => {
    const origins = ['http://127.0.0.1:3001', 'http://10.0.0.142:3001', 'http://100.119.168.108:3001'];
    assert.equal(rewriteLoopbackTarget('http://127.0.0.1:3001', origins), 'http://10.0.0.142:3001');
    assert.equal(rewriteLoopbackTarget('http://localhost:3001', origins), 'http://10.0.0.142:3001');
    assert.equal(isLoopbackHost('127.0.0.1'), true);
    assert.equal(isLoopbackHost('LOCALHOST'), true);
    assert.equal(isLoopbackHost('10.0.0.142'), false);
    // 没有同端口替代地址时保持原样；非回环目标不动
    assert.equal(rewriteLoopbackTarget('http://127.0.0.1:9999', origins), 'http://127.0.0.1:9999');
    assert.equal(rewriteLoopbackTarget('http://10.0.0.142:3001', origins), 'http://10.0.0.142:3001');
});
