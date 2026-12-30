// scripts/test/link-icons.test.mjs — 卡片图标来源候选链
// 覆盖：内网走同源代理、公网回退顺序、自定义图片优先、legacy/letter 模式、URL 编码。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function iconsFixture() {
    const context = vm.createContext({
        console,
        URL,
        location: { href: 'http://127.0.0.1:8080/index.html', hostname: '127.0.0.1' }
    });
    context.window = context;
    vm.runInContext(readFileSync(new URL('../../HTML/js/link-icons.js', import.meta.url), 'utf8'), context);
    return context;
}

test('buildLinkIconSources：内网服务用同源代理取自身 Logo，不发往第三方', () => {
    const api = iconsFixture();
    const sources = api.buildLinkIconSources(
        { name: 'Jellyfin', thumbnail: '' },
        'http://192.168.1.10:8096',
        { mode: 'auto', isRemote: false, faviconProvider: 'google' }
    );
    assert.equal(sources.length, 1);
    assert.equal(sources[0].kind, 'service');
    assert.ok(sources[0].src.startsWith('/api/favicon?url='));
    assert.ok(sources[0].src.includes(encodeURIComponent('http://192.168.1.10:8096')));
    assert.ok(!sources.some(item => item.kind === 'provider'));
});

test('buildLinkIconSources：公网地址依次为 服务 Logo → mshots 截图 → 在线图标', () => {
    const api = iconsFixture();
    const sources = api.buildLinkIconSources(
        { name: 'Example', thumbnail: 'https://s0.wp.com/mshots/v1/example.com?w=240&h=240' },
        'https://example.com',
        { mode: 'auto', isRemote: true, faviconProvider: 'duckduckgo' }
    );
    assert.deepEqual(Array.from(sources, item => item.kind), ['service', 'thumbnail', 'provider']);
    assert.ok(sources[2].src.includes('icons.duckduckgo.com'));
});

test('buildLinkIconSources：用户手填图片优先于服务 Logo', () => {
    const api = iconsFixture();
    const sources = api.buildLinkIconSources(
        { name: 'Custom', thumbnail: 'https://cdn.example.com/logo.png' },
        'http://10.0.0.2:8080',
        { mode: 'service', isRemote: false }
    );
    assert.deepEqual(Array.from(sources, item => item.kind), ['custom', 'service']);
});

test('buildLinkIconSources：legacy 保留旧行为，内网只有首字母', () => {
    const api = iconsFixture();
    const internal = api.buildLinkIconSources({ thumbnail: '' }, 'http://192.168.1.2:3000', { mode: 'legacy', isRemote: false });
    assert.deepEqual(Array.from(internal), []);
    const remote = api.buildLinkIconSources(
        { thumbnail: 'https://s0.wp.com/mshots/v1/example.com' },
        'https://example.com',
        { mode: 'legacy', isRemote: true, faviconProvider: 'google' }
    );
    assert.deepEqual(Array.from(remote, item => item.kind), ['thumbnail', 'provider']);
});

test('buildLinkIconSources：letter 模式不发起任何图片请求', () => {
    const api = iconsFixture();
    const sources = api.buildLinkIconSources({ thumbnail: 'https://x.example/y.png' }, 'https://x.example', { mode: 'letter' });
    assert.deepEqual(Array.from(sources), []);
});

test('faviconProxyUrl：origin 编码并附带刷新序号，非法协议返回空', () => {
    const api = iconsFixture();
    assert.equal(
        api.faviconProxyUrl('http://192.168.1.5:3000/path?q=1'),
        '/api/favicon?url=' + encodeURIComponent('http://192.168.1.5:3000')
    );
    assert.ok(api.faviconProxyUrl('https://a.example', 7).endsWith('&r=7'));
    assert.equal(api.faviconProxyUrl('file:///c:/x'), '');
});

test('normalizeLinkIconMode 与 mshots 识别：非法值回退 auto', () => {
    const api = iconsFixture();
    assert.equal(api.normalizeLinkIconMode('nope'), 'auto');
    assert.equal(api.normalizeLinkIconMode('letter'), 'letter');
    assert.equal(api.isMshotsThumbnail('https://s0.wp.com/mshots/v1/a'), true);
    assert.equal(api.isMshotsThumbnail('https://a.example/i.png'), false);
});

test('自动图标区分同一首字的服务，未识别名称和首字母模式保持原样', () => {
    const { linkFallbackGlyph } = iconsFixture();
    assert.equal(linkFallbackGlyph({ name: '云端相册' }), 'ri-image-2-line');
    assert.equal(linkFallbackGlyph({ name: '云笔记' }), 'ri-sticky-note-line');
    assert.equal(linkFallbackGlyph({ name: '云笔记', kind: 'mcp' }), 'ri-plug-2-line');
    assert.equal(linkFallbackGlyph({ name: '云笔记', kind: 'skill' }), 'ri-puzzle-line');
    for (const mode of ['letter', 'service', 'legacy']) {
        assert.equal(linkFallbackGlyph({ name: '相册', kind: 'ai' }, mode), '');
    }
    assert.equal(linkFallbackGlyph({ name: '其他', urls: [{ address: 'https://photos.example.test' }] }), '');
    assert.equal(linkFallbackGlyph({ name: '其他', kind: 'constructor' }), '');
});

test('缺图时的用途图标全部来自随包分发的字形', () => {
    const source = readFileSync(new URL('../../HTML/js/link-icons.js', import.meta.url), 'utf8');
    const rules = source.slice(source.indexOf('const kindGlyphs'), source.indexOf('function linkFallbackGlyph'));
    const icons = readFileSync(new URL('../../HTML/CSS/remixicon.css', import.meta.url), 'utf8');
    const glyphs = Array.from(rules.matchAll(/, '([a-z0-9-]+)'\]/g), m => m[1]);
    assert.ok(glyphs.length > 10);
    for (const glyph of glyphs) assert.ok(icons.includes('.ri-' + glyph + '-line:'), glyph);
});
