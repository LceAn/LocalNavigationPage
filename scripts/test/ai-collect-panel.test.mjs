// scripts/test/ai-collect-panel.test.mjs — 设置 → 数据 → 本机服务收集 →「AI 收集」面板
// 覆盖：提示词结尾的版本号、切换标签时的面板显隐与重建、键盘方向键、分类注入
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildAiCollectPrompt } = require('../../HTML/js/ai-collect-prompt.js');
const version = require('../../package.json').version;
const source = readFileSync(new URL('../../HTML/js/ai-collect.js', import.meta.url), 'utf8');

// 最小 DOM 桩：只实现 ai-collect.js 真正用到的那几个成员
function element(extra = {}) {
    return {
        dataset: {}, hidden: false, textContent: '', innerHTML: '', tabIndex: 0, style: {}, handlers: {},
        classList: { toggle() {}, add() {}, remove() {} },
        setAttribute(name, value) { this[name] = value; },
        getAttribute(name) { return this[name] ?? null; },
        focus() { this.focused = true; },
        addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); },
        fire(type, event = {}) { for (const handler of this.handlers[type] || []) handler(event); },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        ...extra
    };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

function loadPanel({ links = [], port = '8095', status = {} } = {}) {
    const ids = {};
    const document = {
        getElementById(id) { return ids[id] || null; },
        createElement() { return element(); },
        body: element(),
        activeElement: null
    };
    const tabs = { script: element({ dataset: { mode: 'script' } }), ai: element({ dataset: { mode: 'ai' } }) };
    const panels = {
        script: element({ dataset: { scanPanel: 'script' } }),
        ai: element({ dataset: { scanPanel: 'ai' } })
    };
    ids['scan-mode'] = element({ querySelectorAll: selector => (selector === '[data-mode]' ? [tabs.script, tabs.ai] : []) });
    ids['ai-prompt-body'] = element();
    ids['ai-prompt-meta'] = element();
    ids['ai-prompt-copy'] = element({ querySelector: () => element() });
    ids['ai-prompt-download'] = element({ querySelector: () => element() });
    document.querySelectorAll = selector => (selector === '[data-scan-panel]' ? [panels.script, panels.ai] : []);

    const window = { AiCollectPrompt: { buildAiCollectPrompt } };
    const fetch = async () => ({ ok: true, json: async () => status });
    new Function('window', 'self', 'document', 'navigator', 'location', 'links', 'fetch', source)(
        window, window, document, {}, { protocol: 'http:', port }, links, fetch
    );
    const click = mode => ids['scan-mode'].fire('click', {
        target: { closest: selector => (selector === '[data-mode]' ? tabs[mode] : null) }
    });
    return { ids, tabs, panels, document, click };
}

test('AI 收集面板：提示词结尾不再带 JS 源码', async () => {
    const { ids } = loadPanel();
    await tick();
    const text = ids['ai-prompt-body'].textContent;
    // 回归：旧实现里 function currentVersion() 遮蔽了外层变量，String(自己) 得到整段函数源码，
    // 结尾成了「vfunction currentVersion() { ... } 设置面板生成」
    assert.ok(text.endsWith('—— 提示词结束（由 LocalNavigationPage 设置面板生成）'), text.slice(-120));
    assert.doesNotMatch(text, /function currentVersion|typeof currentVersion|vfunction/);
});

test('AI 收集面板：关于页面的版本号会被注入提示词，且与 package.json 一致', async () => {
    const { ids, click } = loadPanel();
    ids['current-version'] = element({ textContent: version });
    click('ai');
    await tick();
    assert.ok(ids['ai-prompt-body'].textContent.endsWith(`—— 提示词结束（由 LocalNavigationPage v${version} 设置面板生成）`));
    assert.doesNotMatch(ids['ai-prompt-body'].textContent, /function/);
});

test('AI 收集面板：切换标签时显隐面板并重建提示词，注入当前环境与分类', async () => {
    const links = [{ category: '监控' }, { category: 'AI 工具' }, { category: '监控' }, { category: '  ' }, {}];
    const status = { container: true, host: { platform: 'win32', projectPath: 'C:/proj', dataPath: 'C:/data', hostname: 'PC' }, listening: [{ address: '10.0.0.142', label: '局域网' }] };
    const { ids, tabs, panels, click } = loadPanel({ links, port: '8095', status });

    click('ai');
    await tick();
    assert.equal(panels.ai.hidden, false);
    assert.equal(panels.script.hidden, true);
    assert.equal(tabs.ai['aria-selected'], 'true');
    assert.equal(tabs.ai.tabIndex, 0);
    assert.equal(tabs.script.tabIndex, -1);
    assert.equal(ids['ai-prompt-meta'].textContent, 'Docker 实例 · 写入 C:/data/links.json · 2 个现有分类 · 跳过端口 8095');
    assert.match(ids['ai-prompt-body'].textContent, /已有这些分类[\s\S]*监控、AI 工具/);
    assert.match(ids['ai-prompt-body'].textContent, /部署方式：Docker 容器/);
    assert.match(ids['ai-prompt-body'].textContent, /局域网 10\.0\.0\.142/);

    click('script');
    assert.equal(panels.script.hidden, false);
    assert.equal(panels.ai.hidden, true);
    assert.equal(tabs.script.tabIndex, 0);
});

test('AI 收集面板：方向键在标签间循环，Home / End 跳首尾', () => {
    const { ids, tabs, document } = loadPanel();
    const key = (active, eventKey) => {
        document.activeElement = active;
        ids['scan-mode'].fire('keydown', { key: eventKey, preventDefault() {} });
    };
    key(tabs.script, 'ArrowRight');
    assert.equal(tabs.ai['aria-selected'], 'true');
    key(tabs.ai, 'ArrowRight');
    assert.equal(tabs.script['aria-selected'], 'true', '到尾后回到第一个');
    key(tabs.script, 'ArrowLeft');
    assert.equal(tabs.ai['aria-selected'], 'true', '到头后绕到最后一个');
    key(tabs.ai, 'Home');
    assert.equal(tabs.script['aria-selected'], 'true');
    key(tabs.script, 'End');
    assert.equal(tabs.ai['aria-selected'], 'true');
    assert.equal(tabs.ai.focused, true, '键盘切换后焦点跟着走');
});
