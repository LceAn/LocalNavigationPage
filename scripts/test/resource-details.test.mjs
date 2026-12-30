import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadDataLayer } from './data-harness.mjs';

function detailFixture() {
    class Node {
        constructor(tag = 'div') {
            this.tagName = tag.toUpperCase();
            this.children = [];
            this.dataset = {};
            this.attributes = {};
            this.events = {};
            this.className = '';
            this.textContent = '';
            this.open = false;
            this.isConnected = true;
            this.classList = { contains: name => this.className.split(' ').includes(name), toggle() {}, add() {}, remove() {} };
        }
        append(...children) {
            for (const child of children) {
                if (child.parent) child.parent.children = child.parent.children.filter(node => node !== child);
                child.parent = this;
                this.children.push(child);
            }
        }
        replaceChildren(...children) { this.children = []; this.append(...children); }
        setAttribute(key, value) { this.attributes[key] = value; }
        addEventListener(name, callback) { this.events[name] = callback; }
        contains(node) { return this.children.includes(node) || this.children.some(child => child.contains?.(node)); }
        showModal() { this.open = true; }
        close() { this.open = false; this.events.close(); }
        focus() { document.activeElement = this; }
    }
    const nodes = new Map();
    const document = {
        hidden: false,
        activeElement: null,
        body: new Node('body'),
        createElement: tag => new Node(tag),
        createTextNode: text => ({ textContent: text }),
        getElementById: id => {
            if (!nodes.has(id)) nodes.set(id, new Node(id === 'resource-detail-dialog' ? 'dialog' : 'div'));
            return nodes.get(id);
        }
    };
    const { api } = loadDataLayer();
    const requests = [];
    const intervals = [];
    const context = vm.createContext({
        ...api, document, AbortController, navigator: {},
        getNavigationItemKind: item => item.kind,
        setTimeout: () => 1, clearTimeout() {}, setInterval: callback => { intervals.push(callback); return intervals.length; }, clearInterval() {},
        fetch(url, options) {
            return new Promise(resolve => requests.push({ url, options, resolve }));
        }
    });
    context.window = context;
    for (const file of ['link-icons', 'resource-details']) {
        vm.runInContext(readFileSync(new URL('../../HTML/js/' + file + '.js', import.meta.url), 'utf8'), context);
    }
    return { api: context, nodes, requests, intervals, Node, document };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

function descendants(root) {
    return [root, ...root.children.flatMap(descendants)];
}

test('MCP 故障只提示一次，重试后展示清单与工具搜索', async () => {
    const f = detailFixture();
    const view = id => descendants(f.nodes.get(id));
    const form = () => view('resource-content');
    f.api.openResourceDetails({ ID: 5, name: 'files', kind: 'mcp', urls: [] });
    assert.ok(!form().some(node => node.tagName === 'INPUT'));
    f.requests[0].resolve({ ok: true, json: async () => ({ kind: 'mcp', status: { state: 'unavailable', message: '连接失败' }, tools: [] }) });
    await flush();
    const messages = ['resource-connection', 'resource-content', 'resource-status'].flatMap(view);
    assert.equal(messages.filter(node => node.textContent === '连接失败').length, 1);
    assert.ok(!form().some(node => node.tagName === 'INPUT'));
    const retry = form().find(node => node.tagName === 'BUTTON' && node.textContent === '重试');
    retry.events.click();
    assert.equal(JSON.parse(f.requests[1].options.body).refresh, true);
    assert.equal(f.nodes.get('resource-refresh').disabled, true);
    f.requests[1].resolve({ ok: true, json: async () => ({ kind: 'mcp', status: { state: 'available' }, tools: [{name: 'read_docs'}] }) });
    await flush();
    assert.equal(f.nodes.get('resource-refresh').disabled, false);
    assert.ok(form().some(node => node.textContent === 'read_docs'));
    const search = form().find(node => node.tagName === 'INPUT');
    search.value = 'missing';
    search.events.input();
    assert.ok(form().some(node => node.textContent === '没有匹配的工具'));
    assert.ok(form().includes(search));
});

test('AI 服务停用和正常空清单都有独立提示，不展示空搜索框或无效的重试', async () => {
    const f = detailFixture();
    f.api.normalizeAiModels = () => [];
    for (const [state, expected] of [['disabled', '启用并配置服务后即可查看模型'], ['available', '服务当前没有部署模型']]) {
        f.api.openResourceDetails({ ID: 8, name: 'test', kind: 'ai', urls: [] });
        f.requests.at(-1).resolve({ ok: true, json: async () => ({ kind: 'ai', status: {state}, data: [] }) });
        await flush();
        const contents = descendants(f.nodes.get('resource-content'));
        assert.ok(contents.some(node => node.textContent === expected));
        assert.ok(!contents.some(node => node.tagName === 'INPUT' || node.textContent === '重试'));
    }
});

test('旧 AI 直连结果迟到时不会改写新打开的 MCP 详情', async () => {
    const f = detailFixture();
    let complete;
    f.api.fetchAiModelsDirect = () => new Promise(resolve => { complete = resolve; });
    f.api.openResourceDetails({ ID: 1, name: 'A', kind: 'ai', urls: [{ address: 'http://localhost:11434' }] });
    f.requests[0].resolve({ ok: false, status: 404 });
    await flush();
    f.api.openResourceDetails({ ID: 2, name: 'B', kind: 'mcp', urls: [] });
    f.requests[1].resolve({ ok: true, json: async () => ({ kind: 'mcp', status: { state: 'unavailable', message: 'B 离线' }, tools: [] }) });
    await flush();
    complete({ models: [{ id: 'model-from-A' }], endpoint: 'http://localhost:11434' });
    await flush();
    // 重新选择工具页签时仍应渲染 B 的故障状态。
    f.nodes.get('resource-tabs').children[0].events.click();
    const retry = descendants(f.nodes.get('resource-content')).find(node => node.textContent === '重试');
    assert.ok(retry);
    retry.events.click();
    assert.equal(JSON.parse(f.requests[2].options.body).linkId, 2);
});

test('合并卡片切换设备复用详情流程，模型不显示刷新，返回服务再恢复探测', () => {
    const f = detailFixture();
    const a = { ID: 4, kind: 'ai', name: '工作站', urls: [] };
    const b = { ID: 5, kind: 'ai', name: '轻量模型', model: 'small', serviceId: 4, urls: [] };
    f.api.openResourceDetails({ ...a, members: [a, b] });
    const choose = name => f.nodes.get('resource-devices').children.find(node => node.textContent === name).events.click();
    choose('设备 5');
    assert.equal(f.requests[0].options.signal.aborted, true);
    assert.equal(f.nodes.get('resource-title').textContent, b.name);
    assert.equal(f.nodes.get('resource-refresh').hidden, true);
    assert.equal(f.requests.length, 1);
    choose('设备 4');
    assert.equal(f.nodes.get('resource-refresh').hidden, false);
    assert.equal(JSON.parse(f.requests[1].options.body).linkId, 4);
});

test('无 URL 的 MCP 卡片发送目录标识，省略占位井号地址', () => {
    const fixture = detailFixture();
    fixture.api.openResourceDetails({ ID: 'mcp-1', name: 'files', kind: 'mcp', catalog: true, catalogKey: 'mcp:files', urls: [], transport: 'stdio' });
    assert.equal(fixture.nodes.get('resource-detail-dialog').open, true);
    assert.equal(fixture.nodes.get('resource-avatar').children[0].className, 'ri-plug-2-line');
    assert.deepEqual(JSON.parse(fixture.requests[0].options.body), { catalogKey: 'mcp:files', refresh: false });
});

test('自建资源按持久化 ID 检测，并使用当前设备的默认 URL', () => {
    const fixture = detailFixture();
    fixture.api.openResourceDetails({ ID: 17, name: 'notes', kind: 'mcp', urls: [{ address: 'http://100.90.1.2:3000/mcp', label: 'Tailscale' }] });
    const payload = JSON.parse(fixture.requests[0].options.body);
    assert.equal(payload.linkId, 17);
    assert.equal(payload.address, 'http://100.90.1.2:3000/mcp');
});

test('切换资源后忽略前一个请求的迟到响应', async () => {
    const fixture = detailFixture();
    fixture.api.openResourceDetails({ ID: 1, name: 'A', kind: 'mcp', urls: [] });
    fixture.api.openResourceDetails({ ID: 2, name: 'B', kind: 'mcp', urls: [] });
    assert.equal(fixture.requests[0].options.signal.aborted, true);
    fixture.requests[1].resolve({ ok: true, json: async () => ({ kind: 'mcp', tools: [], status: { state: 'available', message: 'B 成功' } }) });
    await flush();
    fixture.requests[0].resolve({ ok: true, json: async () => ({ kind: 'mcp', tools: [], status: { state: 'unavailable', message: 'A 失败' } }) });
    await flush();
    assert.equal(fixture.nodes.get('resource-title').textContent, 'B');
    assert.equal(fixture.nodes.get('resource-status').textContent, '工具清单来自本次服务发现');
});

test('关闭详情会取消请求并恢复触发器焦点', async () => {
    const fixture = detailFixture();
    const source = new fixture.Node('button');
    fixture.api.openResourceDetails({ ID: 1, name: 'A', kind: 'skill', urls: [] }, source);
    fixture.nodes.get('resource-close').events.click();
    assert.equal(fixture.requests[0].options.signal.aborted, true);
    assert.equal(fixture.document.activeElement, source);
    fixture.requests[0].resolve({ ok: true, json: async () => ({ kind: 'skill', status: { state: 'available' } }) });
    await flush();
    assert.equal(fixture.nodes.get('resource-detail-dialog').open, false);
});

test('打开期间定时重新发现，关闭后停止刷新', async () => {
    const fixture = detailFixture();
    fixture.api.openResourceDetails({ ID: 1, name: 'A', kind: 'mcp', urls: [] });
    fixture.requests[0].resolve({ ok: true, json: async () => ({ kind: 'mcp', tools: [], status: { state: 'available' } }) });
    await flush();
    fixture.intervals[0]();
    assert.equal(JSON.parse(fixture.requests[1].options.body).refresh, true);
    fixture.nodes.get('resource-close').events.click();
    fixture.intervals[0]();
    assert.equal(fixture.requests.length, 2);
});
