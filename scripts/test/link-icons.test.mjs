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

test('buildLinkIconSources：公网地址依次为 服务 Logo → 在线图标 → mshots 截图', () => {
    const api = iconsFixture();
    const sources = api.buildLinkIconSources(
        { name: 'Example', thumbnail: 'https://s0.wp.com/mshots/v1/example.com?w=240&h=240' },
        'https://example.com',
        { mode: 'auto', isRemote: true, faviconProvider: 'duckduckgo' }
    );
    assert.deepEqual(Array.from(sources, item => item.kind), ['service', 'provider', 'thumbnail']);
    assert.ok(sources[1].src.includes('icons.duckduckgo.com'));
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

test('站标沿用原渐变 N，标签页、安装入口、离线缓存和关于页指向同一份文件', () => {
    const asset = name => readFileSync(new URL('../../HTML/' + name, import.meta.url), 'utf8');
    const logo = 'assets/logo.svg';
    assert.match(asset(logo), /#5D5FEF.*#FF7D51.*M30 68V32h8l16 24V32h8v36h-8L38 44v24z/);
    assert.equal(JSON.parse(asset('manifest.webmanifest')).icons[0].src, logo);
    assert.ok(asset('sw.js').includes("'./" + logo + "'"));
    const html = asset('index.html');
    for (const rel of ['icon', 'apple-touch-icon']) {
        assert.ok(html.split('\n').some(line => line.includes('rel="' + rel + '"') && line.includes('href="' + logo + '"')));
    }
    assert.ok(html.includes('class="about-hero-icon" src="' + logo + '"'));
});

test('同一服务优先当前线路，备用线路按源去重，跳过容器回环和私有路径', () => {
    const api = iconsFixture();
    const sources = api.buildLinkIconSources({}, 'http://100.98.76.54:8888/tool', {
        mode: 'auto', isRemote: false, addresses: [
            'http://127.0.0.1:8888', 'http://100.98.76.54:8888/docs',
            'http://192.168.1.88:8888/api?key=private', 'http://[::1]:8888'
        ]
    });
    assert.deepEqual(Array.from(sources, source => source.src), [
        api.faviconProxyUrl('http://100.98.76.54:8888'),
        api.faviconProxyUrl('http://192.168.1.88:8888')
    ]);
});

test('无网址条目不会把导航页当作自身服务，独立的自定义图片仍然保留', () => {
    const api = iconsFixture();
    for (const address of [null, '', '#', 'ssh://server', 'http://user:pass@host']) {
        assert.equal(api.buildLinkIconSources({}, address, { isRemote: true }).length, 0);
    }
    const [image] = api.buildLinkIconSources({ thumbnail: '/assets/logo.svg' }, '#');
    assert.equal(image.kind, 'custom');
    assert.equal(image.src, '/assets/logo.svg');
});

function iconSlot() {
    const api = iconsFixture();
    const classes = new Set();
    const slot = {
        children: [], setAttribute() {},
        classList: {
            add: name => classes.add(name), remove: name => classes.delete(name),
            toggle: (name, active) => active ? classes.add(name) : classes.delete(name)
        },
        append(child) { this.children.push(child); },
        contains(child) { return this.children.includes(child); },
        replaceChildren(...children) { this.children = children; this.textContent = ''; }
    };
    api.document = {
        createElement(tag) {
            return {
                tag, dataset: {},
                addEventListener(name, callback) { this[name] = callback; },
                set src(url) {
                    assert.ok(slot.contains(this), '给懒加载图片设置 src 前必须先插入格子');
                    this.url = url;
                },
                remove() { slot.children = slot.children.filter(child => child !== this); }
            };
        }
    };
    return { api, slot, classes };
}

test('原图加载后移除占位图，自定义图片失效后仍保留服务 Logo', () => {
    const { api, slot, classes } = iconSlot();
    const resolved = [];
    api.paintLinkIcon(slot, { name: '我的相册', thumbnail: '/broken.png', url: 'http://nas.lan' },
        undefined, { onResolved: kind => resolved.push(kind) });
    const [glyph, img] = slot.children;
    assert.equal(glyph.tag, 'i');
    assert.equal(img.loading, 'lazy');
    assert.equal(img.url, '/broken.png');
    img.error();
    assert.equal(img.url, api.faviconProxyUrl('http://nas.lan'));
    assert.ok(!classes.has('has-icon'));
    img.load();
    assert.deepEqual(resolved, ['service']);
    assert.deepEqual(slot.children, [img]);
    assert.ok(classes.has('has-icon'));
    assert.ok(!classes.has('has-glyph'));
});

test('详情切换时丢弃旧图的迟到事件，所有线路失败后仍有占位图', () => {
    const { api, slot, classes } = iconSlot();
    const resolved = [];
    const options = { eager: true, onResolved: kind => resolved.push(kind) };
    api.paintLinkIcon(slot, { name: '相册', url: 'http://one.lan' }, null, options);
    const old = slot.children.at(-1);
    api.paintLinkIcon(slot, { name: '音乐', url: 'http://two.lan' }, null, options);
    const [glyph, img] = slot.children;
    assert.equal(img.loading, 'eager');
    old.load();
    old.error();
    assert.ok(!classes.has('has-icon'));
    img.error();
    assert.deepEqual(resolved, ['fallback']);
    assert.deepEqual(slot.children, [glyph]);
    assert.ok(classes.has('has-glyph'));
});

test('首字母设置优先于自定义图片，刷新后新图标 URL 避开旧缓存', () => {
    const { api, slot } = iconSlot();
    api.getSetting = (key, fallback) => key === 'linkIconMode' ? 'letter' : fallback;
    api.paintLinkIcon(slot, { name: 'NAS', thumbnail: '/test.png', url: 'http://nas.lan' });
    assert.equal(slot.textContent, 'N');
    assert.equal(slot.children.length, 0);
    const first = api.bumpLinkIconCacheBust();
    const next = api.bumpLinkIconCacheBust();
    assert.ok(next > first);
    assert.equal(api.buildLinkIconSources({}, 'http://nas.lan')[0].src, api.faviconProxyUrl('http://nas.lan', next));
});
