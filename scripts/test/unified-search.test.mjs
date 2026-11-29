// scripts/test/unified-search.test.mjs — 快捷方式搜索并入主搜索框
// 覆盖：模式归一化、提示文案、回车拦截条件、面板打开时的类名与独立框隐藏、首个结果打开。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function searchFixture(settings = {}, dom = {}) {
    const context = vm.createContext({
        console,
        URL,
        document: {
            readyState: 'loading',
            addEventListener() {},
            getElementById: dom.getElementById || (() => null),
            querySelector: dom.querySelector || (() => null),
            body: dom.body || { classList: { contains: () => false, toggle() {} } }
        },
        getSetting(name, fallback) {
            return Object.prototype.hasOwnProperty.call(settings, name) ? settings[name] : fallback;
        }
    });
    context.window = context;
    vm.runInContext(readFileSync(new URL('../../HTML/js/unified-search.js', import.meta.url), 'utf8'), context);
    return context;
}

test('normalizeShortcutSearchMode / Enter：非法值回退默认', () => {
    const api = searchFixture();
    assert.equal(api.normalizeShortcutSearchMode('nope'), 'merged');
    assert.equal(api.normalizeShortcutSearchMode('separate'), 'separate');
    assert.equal(api.normalizeShortcutSearchEnter('nope'), 'open-first');
    assert.equal(api.normalizeShortcutSearchEnter('web'), 'web');
});

test('unifiedSearchPlaceholder：合并模式给筛选提示，其余情况交还原逻辑', () => {
    const api = searchFixture();
    const zhOpen = api.unifiedSearchPlaceholder({ open: true, mode: 'merged', enterAction: 'open-first', isZh: true });
    assert.ok(zhOpen.includes('筛选快捷方式') && zhOpen.includes('打开首个结果'));
    const zhWeb = api.unifiedSearchPlaceholder({ open: true, mode: 'merged', enterAction: 'web', isZh: true });
    assert.ok(zhWeb.includes('搜索网页'));
    assert.equal(api.unifiedSearchPlaceholder({ open: false, mode: 'merged', enterAction: 'open-first', isZh: true }), '');
    assert.equal(api.unifiedSearchPlaceholder({ open: true, mode: 'separate', enterAction: 'open-first', isZh: true }), '');
});

test('shouldInterceptShortcutEnter：只在合并模式、有匹配且无修饰键时拦截', () => {
    const api = searchFixture();
    const base = { open: true, mode: 'merged', enterAction: 'open-first', hasMatches: true };
    assert.equal(api.shouldInterceptShortcutEnter(base), true);
    assert.equal(api.shouldInterceptShortcutEnter({ ...base, hasMatches: false }), false);
    assert.equal(api.shouldInterceptShortcutEnter({ ...base, shiftKey: true }), false);
    assert.equal(api.shouldInterceptShortcutEnter({ ...base, mode: 'separate' }), false);
    assert.equal(api.shouldInterceptShortcutEnter({ ...base, enterAction: 'web' }), false);
});

test('applyUnifiedSearchMode：合并模式打开面板时隐藏独立搜索框并加 unified-search 类', () => {
    const toggles = [];
    const find = { hidden: false };
    const input = { placeholder: '', dataset: { lnpBasePlaceholder: '原占位' } };
    const context = searchFixture(
        { shortcutSearchMode: 'merged' },
        {
            getElementById(id) {
                if (id === 'navigation-view') return { hidden: false };
                if (id === 'search-input') return input;
                return null;
            },
            querySelector(selector) { return selector === '.navigation-find' ? find : null; },
            body: { classList: { contains: () => false, toggle(name, on) { toggles.push([name, on]); } } }
        }
    );
    context.applyUnifiedSearchMode();
    assert.equal(find.hidden, true);
    assert.ok(toggles.some(([name, on]) => name === 'unified-search' && on === true));
    assert.ok(input.placeholder.includes('筛选快捷方式'));
});

test('applyUnifiedSearchPlaceholder：面板关闭时不回调 updateSearchPlaceholder（防无限递归）', () => {
    const input = { placeholder: '基础文案', dataset: {} };
    const calls = [];
    const api = searchFixture(
        { shortcutSearchMode: 'merged' },
        {
            getElementById(id) {
                if (id === 'navigation-view') return { hidden: true };
                if (id === 'search-input') return input;
                return null;
            },
            querySelector: () => null,
            body: { classList: { contains: () => false, toggle() {} } }
        }
    );
    // search-engines.js 的 updateSearchPlaceholder 末尾会调到这里；
    // 若再回调 updateSearchPlaceholder 就会栈溢出，导致按钮重绘被中断。
    api.updateSearchPlaceholder = () => calls.push(1);
    api.applyUnifiedSearchPlaceholder(input);
    assert.equal(calls.length, 0);
    assert.equal(input.placeholder, '基础文案');
});

test('applyUnifiedSearchMode：关闭面板时允许回退重算基础文案', () => {
    const input = { placeholder: '筛选快捷方式', dataset: {} };
    const calls = [];
    const api = searchFixture(
        { shortcutSearchMode: 'merged' },
        {
            getElementById(id) {
                if (id === 'navigation-view') return { hidden: true };
                if (id === 'search-input') return input;
                return null;
            },
            querySelector: () => null,
            body: { classList: { contains: () => false, toggle() {} } }
        }
    );
    api.updateSearchPlaceholder = () => calls.push(1);
    api.applyUnifiedSearchMode();
    assert.equal(calls.length, 1);
});

test('applyMainSearchValue：主框输入同步到旧输入框与筛选状态', () => {
    const legacy = { value: '' };
    const calls = [];
    const context = searchFixture(
        { shortcutSearchMode: 'merged' },
        { getElementById: id => (id === 'navigation-search' ? legacy : null) }
    );
    context.setNavigationQuery = value => calls.push(value);
    context.applyMainSearchValue('jellyfin');
    assert.equal(legacy.value, 'jellyfin');
    assert.deepEqual(calls, ['jellyfin']);
});

test('openFirstMatchingShortcut：打开筛选结果里的第一张卡片', () => {
    const calls = [];
    const card = { getAttribute: () => '7' };
    const context = searchFixture({}, {
        querySelector(selector) { return selector.includes('.link-card') ? card : null; }
    });
    context.getNavigationItems = () => [{ ID: 7, name: 'A' }];
    context.getPreferredUrlInfo = () => ({ address: 'http://10.0.0.7:80' });
    context.openLinkUrl = (item, url) => calls.push([item.ID, url]);
    assert.equal(context.openFirstMatchingShortcut(), true);
    assert.deepEqual(calls, [[7, 'http://10.0.0.7:80']]);
});
