import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function source(name) {
    return readFileSync(new URL('../../HTML/js/' + name + '.js', import.meta.url), 'utf8');
}

test('设置搜索支持多词匹配，名称优先于描述，查找网络环境不会选中清空动作', () => {
    const sandbox = vm.createContext({});
    vm.runInContext(source('settings-search'), sandbox);
    const score = sandbox.scoreSettingsMatch;
    assert.ok(score(['天气'], '天气显示') > score(['天气'], '信息条', '天气显示'));
    assert.ok(score(['网络', '延迟'], '网络与选路', 'Tailscale 延迟') > 0);
    assert.equal(score(['网络', '地址'], '网络与选路', '延迟'), 0);
    assert.equal(score(['网络环境'], '清空网络环境'), 0);
    assert.equal(score(['清空网络环境'], '清空网络环境'), 100);
});

function panel(name, fetch) {
    const nodes = new Map();
    const listeners = {};
    const classes = new Set(['show', 'active']);
    function node() {
        return {
            children: [], textContent: '', dataset: {}, attributes: {},
            classList: { contains: value => classes.has(value) },
            addEventListener(type, fn) { this[type] = fn; },
            append(...items) { this.children.push(...items); },
            replaceChildren() { this.children = []; },
            setAttribute(key, value) { this.attributes[key] = value; },
            querySelector() { return null; }
        };
    }
    const get = id => {
        if (!nodes.has(id)) nodes.set(id, node());
        return nodes.get(id);
    };
    const document = {
        hidden: false, getElementById: get, createElement: node,
        querySelector: selector => selector.includes('data-tab="server"') ? get('server') : null,
        addEventListener(event, cb) { listeners[event] = cb; }
    };
    const timers = new Set();
    const context = vm.createContext({
        document, AbortController, fetch, location: { origin: 'http://localhost' },
        setInterval(fn) { timers.add(fn); return fn; }, clearInterval(fn) { timers.delete(fn); }
    });
    context.window = context;
    vm.runInContext(source(name), context);
    const page = tab => listeners['lnp:settings-page']({ detail: { tab } });
    const visible = value => { document.hidden = !value; listeners.visibilitychange(); };
    return { get, page, visible, classes, timers };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const mockInfo = { token: 'test-only-key', tokenSource: 'env', endpoints: [{ method: 'GET', path: '/test' }] };

test('合并到服务页的 API 区按需加载，默认遮盖令牌，示例不携带令牌，退出后清空', async () => {
    let count = 0;
    const { get, page, visible } = panel('api-panel', async () => {
        count++;
        return { ok: true, json: async () => mockInfo };
    });
    page('links');
    assert.equal(count, 0);
    page('server');
    await tick();
    assert.equal(count, 1);
    assert.equal(get('api-endpoint-list').children.length, 1);
    assert.equal(get('api-token-rotate').disabled, true);
    assert.equal(get('api-token-copy').disabled, false);
    assert.equal(get('api-token-value').dataset.revealed, '0');
    get('api-token-reveal').click();
    assert.equal(get('api-token-value').textContent, mockInfo.token);
    assert.ok(!get('api-example').textContent.includes(mockInfo.token));
    assert.match(get('api-example').textContent, /Bearer <token>/);
    visible(false);
    assert.equal(get('api-token-value').dataset.revealed, '0');
    page(null);
    assert.equal(get('api-token-copy').disabled, true);
    assert.equal(get('api-example').textContent, '');
    assert.equal(get('api-endpoint-list').children.length, 0);
});

test('API 请求关闭后返回不会覆盖面板，静态部署可手动重试', async () => {
    let complete;
    let status = 200;
    const { get, page } = panel('api-panel', () => new Promise(resolve => {
        complete = () => resolve({ ok: status === 200, status, json: async () => mockInfo });
    }));
    page('server');
    page('groups');
    complete();
    await tick();
    assert.equal(get('api-token-copy').disabled, true);
    status = 404;
    page('server');
    complete();
    await tick();
    assert.equal(get('api-retry').hidden, false);
    assert.equal(get('api-token-copy').disabled, true);
    status = 200;
    get('api-retry').click();
    complete();
    await tick();
    assert.equal(get('api-token-copy').disabled, false);
    assert.equal(get('api-retry').hidden, true);
});

test('只在可见服务页保留一个轮询，关闭设置与切到后台都停止', async () => {
    const { page, classes, visible, timers } = panel('server-panel', async () => new Promise(() => {}));
    page('server');
    page('server');
    assert.equal(timers.size, 1);
    visible(false);
    assert.equal(timers.size, 0);
    visible(true);
    assert.equal(timers.size, 1);
    classes.delete('show');
    page(null);
    assert.equal(timers.size, 0);
    visible(true);
    assert.equal(timers.size, 0);
    classes.add('show');
    classes.delete('active');
    page('groups');
    assert.equal(timers.size, 0);
});
