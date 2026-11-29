// scripts/test/view-tabs.test.mjs — 视图标签（显隐/排序/自定义嵌入页面）
// 覆盖：配置归一化容错、默认六项、隐藏与「全部」保护、排序边界、嵌入增删与校验。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture(initial = {}) {
    const store = { ...initial };
    const context = vm.createContext({
        console,
        URL,
        document: {
            readyState: 'complete',
            getElementById: () => null,
            querySelector: () => null,
            addEventListener() {},
            createElement: () => ({ append() {}, setAttribute() {} })
        },
        getSetting(name, fallback) {
            return Object.prototype.hasOwnProperty.call(store, name) ? store[name] : fallback;
        },
        setSetting(name, value) { store[name] = value; },
        isSafeUrl(url, protocols) {
            try {
                const parsed = new URL(url);
                return Array.isArray(protocols) ? protocols.includes(parsed.protocol) : true;
            } catch { return false; }
        },
        escapeHTML: value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
    });
    context.window = context;
    vm.runInContext(readFileSync(new URL('../../HTML/js/view-tabs.js', import.meta.url), 'utf8'), context);
    return { api: context, store };
}

test('默认六个内置标签，全部可见且顺序固定', () => {
    const { api } = fixture();
    const items = api.getViewTabItems();
    assert.deepEqual(Array.from(items, item => item.id), ['all', 'site', 'service', 'ai', 'mcp', 'skill']);
    assert.ok(items.every(item => item.visible));
    assert.deepEqual(Array.from(items, item => item.label), ['全部', '网站与服务', '端口服务', 'AI', 'MCP', 'Skills']);
});

test('隐藏与恢复：被隐藏的标签不出现在可见列表，「全部」不可隐藏', () => {
    const { api } = fixture();
    api.toggleViewTab('service');
    assert.equal(api.getViewTabItems().find(item => item.id === 'service').visible, false);
    assert.ok(!api.getVisibleViewTabItems().some(item => item.id === 'service'));
    api.toggleViewTab('service');
    assert.ok(api.getVisibleViewTabItems().some(item => item.id === 'service'));
    api.toggleViewTab('all');
    assert.ok(api.getVisibleViewTabItems().some(item => item.id === 'all'));
});

test('排序：上移/下移交换相邻项，越界不动', () => {
    const { api } = fixture();
    api.moveViewTab('ai', -1);
    assert.deepEqual(Array.from(api.getViewTabItems(), item => item.id), ['all', 'site', 'ai', 'service', 'mcp', 'skill']);
    api.moveViewTab('all', -1);
    assert.deepEqual(Array.from(api.getViewTabItems(), item => item.id), ['all', 'site', 'ai', 'service', 'mcp', 'skill']);
    api.moveViewTab('skill', 1);
    assert.deepEqual(Array.from(api.getViewTabItems(), item => item.id), ['all', 'site', 'ai', 'service', 'mcp', 'skill']);
});

test('添加嵌入页面：合法地址生成 embed 标签，排在末尾', () => {
    const { api } = fixture();
    const result = api.addViewTabEmbed('监控', 'http://10.0.0.142:3001');
    assert.equal(result.error, '');
    const items = api.getViewTabItems();
    const embed = items[items.length - 1];
    assert.equal(embed.kind, 'embed');
    assert.equal(embed.label, '监控');
    assert.equal(embed.embed.url, 'http://10.0.0.142:3001');
    assert.match(embed.id, /^embed_/);
});

test('添加校验：空名称、非 http 地址、超过 8 个都拒绝', () => {
    const { api } = fixture();
    assert.ok(api.addViewTabEmbed('', 'http://a.example').error);
    assert.ok(api.addViewTabEmbed('x', 'javascript:alert(1)').error);
    assert.ok(api.addViewTabEmbed('x', 'ftp://a.example').error);
    for (let i = 0; i < 8; i += 1) {
        assert.equal(api.addViewTabEmbed('监控' + i, 'http://10.0.0.1:' + (3001 + i)).error, '');
    }
    assert.ok(api.addViewTabEmbed('第九个', 'http://10.0.0.1:4000').error);
});

test('删除嵌入页面：同时清理 order 与 hidden', () => {
    const { api } = fixture();
    const result = api.addViewTabEmbed('监控', 'http://10.0.0.142:3001');
    api.toggleViewTab(result.id);
    api.removeViewTabEmbed(result.id);
    assert.ok(!api.getViewTabItems().some(item => item.id === result.id));
    assert.ok(!api.getViewTabSettings().hidden.includes(result.id));
});

test('配置归一化：未知 id / 重复项 / 非法嵌入地址全部丢弃，内置项补齐', () => {
    const { api } = fixture();
    api.saveViewTabSettings({
        order: ['ai', 'ghost', 'ai'],
        hidden: ['ghost', 'all', 'service'],
        embeds: [{ name: 'bad', url: 'javascript:alert(1)' }]
    });
    const config = api.getViewTabSettings();
    assert.deepEqual(Array.from(config.order), ['ai', 'all', 'site', 'service', 'mcp', 'skill']);
    assert.deepEqual(Array.from(config.hidden), ['service']);
    assert.equal(config.embeds.length, 0);
});
