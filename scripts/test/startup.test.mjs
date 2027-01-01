import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../../HTML/' + file, import.meta.url), 'utf8');
const sw = read('sw.js');
const html = read('index.html');
const origin = 'http://127.0.0.1:8080';
const path = html.match(/<script src="(js\/links-data\.js[^"]*)"/)[1];

function worker() {
    const events = {}, fetched = [], entries = new Map(), cleared = [];
    const config = { offline: false, transient: false, blocked: false, status: 200 };
    const cache = {
        async match(key) { return entries.get(key.url || key)?.clone(); },
        async put(key, value) { entries.set(key.url || key, value); },
        async addAll(files) { for (const file of files) await this.put(new URL(file, origin).href, new Response('installed')); }
    };
    const self = {
        location: new URL('/sw.js', origin),
        addEventListener(event, fn) { events[event] = fn; },
        clients: { async claim() {} },
        async skipWaiting() {}
    };
    const caches = {
        async open() { if (config.blocked) throw Error('quota'); return cache; },
        async keys() { return ['lnp-v0.0.1', 'other-app', sw.match(/CACHE_VERSION = '([^']+)'/)[1]]; },
        async delete(key) { cleared.push(key); }
    };
    const fetch = async (request, options) => {
        fetched.push([request.url, options?.cache]);
        if (config.offline || (config.transient && fetched.length === 1)) throw Error('disconnected');
        return new Response('network', { status: config.status });
    };
    vm.runInNewContext(sw, { self, caches, fetch, Response, URL });
    function get(file, mode = 'same-origin', method = 'GET') {
        const request = { url: new URL(file, origin).href, mode, method };
        let result;
        events.fetch({ request, respondWith(value) { result = value; } });
        return result;
    }
    function run(name) {
        let result;
        events[name]({ waitUntil(value) { result = value; } });
        return result;
    }
    return { config, fetched, entries, cleared, get, run };
}

test('离线脚本使用安装时版本，激活只清理旧导航缓存', async () => {
    const w = worker();
    await w.run('install');
    await w.run('activate');
    assert.deepEqual(w.cleared, ['lnp-v0.0.1']);
    w.config.offline = true;
    assert.equal(await (await w.get(path)).text(), 'installed');
    assert.equal(w.fetched.length, 0);
    assert.equal(await (await w.get('/?q=test', 'navigate')).text(), 'installed');
});

test('脚本首次连接中断时仅重试一次，成功后不重复发请求，禁用缓存仍可上线', async () => {
    const w = worker();
    w.config.transient = true;
    assert.equal(await (await w.get(path)).text(), 'network');
    assert.deepEqual(w.fetched.map(entry => entry[1]), [undefined, 'reload']);
    assert.equal(await (await w.get(path)).text(), 'network');
    assert.equal(w.fetched.length, 2);
    w.config.blocked = true;
    assert.equal(await (await w.get(path)).text(), 'network');
    assert.equal(w.fetched.length, 3);
});

test('不持久化搜索词，不拦截 API、跨站探测、未列入应用清单的资源与写操作', async () => {
    const w = worker();
    await w.get('/?q=sample', 'navigate');
    assert.equal(w.entries.size, 0);
    assert.equal(w.get('/api/config'), undefined);
    assert.equal(w.get('https://example.org/' + path), undefined);
    assert.equal(w.get('/anything'), undefined);
    assert.equal(w.get(path, 'same-origin', 'POST'), undefined);
    assert.equal(w.fetched.length, 1);
});

test('目录临时中断可以回读，明确删除或拒绝访问时保留服务器状态', async () => {
    const w = worker();
    const file = '/data/catalog.json';
    await w.get(file);
    w.config.status = 503;
    assert.equal((await w.get(file)).status, 200);
    for (const code of [401, 403, 404]) {
        w.config.status = code;
        assert.equal((await w.get(file)).status, code);
    }
    const error = await w.get(path);
    assert.equal(error.status, 404);
    assert.equal(w.fetched.filter(([url]) => url.endsWith(path)).length, 1);
});

test('核心脚本加载错误允许主动重新加载，图标或外部脚本出错不触发', () => {
    const boot = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(([, code]) => code.includes('startup-failure'))[1];
    let reloads = 0;
    const handlers = {};
    const notice = { hidden: true, querySelector: () => ({ addEventListener(type, fn) { handlers[type] = fn; } }) };
    vm.runInNewContext(boot, {
        window: { addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener(type) { delete handlers[type]; } },
        document: { getElementById: () => notice },
        location: { reload() { reloads++; } }
    });
    handlers.error({ target: { tagName: 'IMG' } });
    handlers.error({ target: { tagName: 'SCRIPT', hasAttribute: () => false } });
    assert.equal(notice.hidden, true);
    handlers.error({ target: { tagName: 'SCRIPT', hasAttribute: name => name === 'defer' } });
    assert.equal(notice.hidden, false);
    assert.equal(reloads, 0);
    handlers.click();
    assert.equal(reloads, 1);
    handlers.load();
    assert.equal(handlers.error, undefined);
});

test('首页图标跟随链接与目录异步完成，不依赖定时猜测，消息函数不会递归调用自身', () => {
    assert.match(read('js/catalog.js'), /function rerenderCatalogViews\(\)\s*\{\s*window\.renderHomeIconGrid/);
    assert.equal((read('js/main.js').match(/migrateHostsInPlace\(\);\s*renderLinksByCategory\(links\);\s*window\.renderHomeIconGrid/g) || []).length, 2);
    assert.doesNotMatch(read('js/home-grid.js'), /setTimeout\([^\n]*ensureToolbar/);
    for (const module of ['search-engines', 'display']) assert.doesNotMatch(read('js/' + module + '.js'), /function showMessage\(/);
});
