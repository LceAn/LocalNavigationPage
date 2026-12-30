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
        matchMedia: dom.matchMedia,
        document: {
            readyState: 'loading',
            addEventListener: dom.addEventListener || (() => {}),
            getElementById: dom.getElementById || (() => null),
            querySelector: dom.querySelector || (() => null),
            querySelectorAll: dom.querySelectorAll || (() => []),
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

test('applyUnifiedSearchMode：合并模式打开面板时抽屉搜索框保持可见（首页工具栏已收起）', () => {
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
    // v1.96.1：抽屉打开时首页工具栏整条收起，抽屉内的查找框必须始终可见
    assert.equal(find.hidden, false);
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

test('开关面板保留主搜索词，重新展开后用当前值筛选', () => {
    const drawer = { hidden: true };
    const main = { value: 'Ollama', dataset: {} };
    const legacy = { value: '' };
    const search = searchFixture({}, {
        getElementById: id => ({ 'navigation-view': drawer, 'search-input': main, 'navigation-search': legacy }[id])
    });
    const queries = [];
    search.setNavigationQuery = value => queries.push(value);
    drawer.hidden = false;
    search.onNavigationOpened();
    assert.equal(legacy.value, 'Ollama');
    drawer.hidden = true;
    search.onNavigationClosed();
    assert.equal(main.value, 'Ollama');
    main.value = 'SSH';
    drawer.hidden = false;
    search.onNavigationOpened();
    assert.equal(legacy.value, 'SSH');
    assert.deepEqual(queries, ['Ollama', 'SSH']);
});

test('回车激活首张可见卡片的点击行为，跳过空输入、输入法选词及修饰键', () => {
    let onKeydown;
    let clicks = 0;
    const target = { id: 'search-input', value: 'SSH', dataset: {}, addEventListener() {}, getAttribute: () => '' };
    const cards = [
        { getClientRects: () => [], click() { assert.fail('不应激活隐藏卡片'); } },
        { getClientRects: () => [{}], click() { clicks += 1; } }
    ];
    const context = searchFixture({}, {
        getElementById: id => ({ 'navigation-view': { hidden: false }, 'search-input': target }[id]),
        querySelectorAll: () => cards,
        addEventListener(name, callback) { if (name === 'keydown') onKeydown = callback; }
    });
    context.initUnifiedSearch();
    const event = {
        key: 'Enter', target, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}
    };
    for (const overrides of [
        { isComposing: true }, { keyCode: 229 }, { shiftKey: true },
        { target: { ...target, value: ' ' } }
    ]) {
        const ignored = { ...event, ...overrides };
        onKeydown(ignored);
        assert.equal(ignored.defaultPrevented, undefined);
    }
    assert.equal(clicks, 0);
    onKeydown(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(clicks, 1);
    cards.length = 0;
    assert.equal(context.openFirstMatchingShortcut(), false);
});

function drawerFixture(settings = {}) {
    const listeners = {};
    const web = [];
    let clicks = 0;
    const main = { id: 'search-input', value: 'NAS', dataset: {}, addEventListener() {}, getAttribute: () => '' };
    const input = { id: 'navigation-search', value: '', addEventListener(name, callback) { listeners[name] = callback; } };
    const drawer = { hidden: false };
    const cards = [{ getClientRects: () => [{}], click() { clicks++; } }];
    const context = searchFixture(settings, {
        getElementById: id => ({ 'navigation-view': drawer, 'search-input': main, 'navigation-search': input }[id]),
        querySelectorAll: () => cards,
        addEventListener(name, callback) { listeners[name] = callback; }
    });
    context.searchWebFromNavigation = value => web.push(value);
    context.initUnifiedSearch();
    input.value = 'NAS 公司';
    listeners.input();
    const enter = overrides => listeners.keydown({ key: 'Enter', target: input, preventDefault() {}, stopPropagation() {}, ...overrides });
    return { main, input, drawer, web, cards, enter, clicks: () => clicks };
}

test('抽屉输入同步到首页，回车只打开匹配结果，输入法、空结果和已关闭面板不触发外部搜索', () => {
    const { main, drawer, cards, web, enter, clicks } = drawerFixture();
    assert.equal(main.value, 'NAS 公司');
    enter({ isComposing: true });
    enter({ keyCode: 229 });
    enter();
    drawer.hidden = true;
    enter();
    drawer.hidden = false;
    cards.length = 0;
    enter();
    assert.equal(clicks(), 1);
    assert.deepEqual(web, []);
});

test('同步模式的 Shift+回车以及选定的网页搜索使用抽屉当前值', () => {
    for (const [settings, event] of [[{}, { shiftKey: true }], [{ shortcutSearchEnter: 'web' }, {}]]) {
        const fixture = drawerFixture(settings);
        fixture.enter(event);
        assert.deepEqual(fixture.web, ['NAS 公司']);
        assert.equal(fixture.clicks(), 0);
    }
});

test('独立模式保留首页关键词，回车不把本机服务名提交给网页搜索', () => {
    const fixture = drawerFixture({ shortcutSearchMode: 'separate', shortcutSearchEnter: 'web' });
    fixture.enter();
    assert.equal(fixture.main.value, 'NAS');
    assert.equal(fixture.clicks(), 1);
    assert.deepEqual(fixture.web, []);
});

test('窄屏使用短提示，回车行为仍可读，旋转屏幕不清空关键词', () => {
    const media = { matches: true, addEventListener(name, callback) { this[name] = callback; } };
    const handlers = {};
    const field = {
        value: '', addEventListener() {},
        setAttribute(name, value) { this[name] = value; }
    };
    searchFixture({ shortcutSearchMode: 'merged', shortcutSearchEnter: 'web' }, {
        matchMedia: () => media,
        getElementById: id => ({'navigation-view': {hidden: false}, 'navigation-search':field}[id]),
        addEventListener(name, callback) { handlers[name] = callback; }
    });
    handlers.DOMContentLoaded();
    assert.equal(field.placeholder,'查找入口');
    assert.match(field['aria-description'],/回车搜索网页/);
    field.value = '云盘';
    media.matches = false;
    field.clientWidth = 172;
    media.change();
    assert.equal(field.placeholder, '查找快捷方式');
    assert.match(field['aria-description'], /回车搜索网页/);
    field.clientWidth = 430;
    media.change();
    assert.match(field.placeholder,/回车搜索网页/);
    assert.equal(field.value,'云盘');
});

test('网页搜索重新计算的移动端提示不会被旧的桌面提示覆盖', () => {
    const input = { placeholder: '搜索网页', dataset: { lnpBasePlaceholder: '搜索网页，或用 / 切换引擎' } };
    const api = searchFixture({}, {getElementById: id => id === 'navigation-view' ? {hidden:true} : null});
    api.applyUnifiedSearchPlaceholder(input);
    assert.equal(input.placeholder,'搜索网页');
});
