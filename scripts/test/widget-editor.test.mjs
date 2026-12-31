import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../../HTML/' + path, import.meta.url), 'utf8');
const html = read('index.html');

// 用与首页相同的脚本和原生控件事件跑编辑流程，不读取用户的浏览器设置。
function fixture(prefs = {}) {
    const controls = new Map();
    const events = [];
    let saved;
    class Node {
        constructor() {
            this.dataset = {};
            this.children = [];
            this.listeners = {};
            this.style = { removeProperty() {} };
            this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
        }
        append(...nodes) { this.children.push(...nodes); }
        prepend(node) { this.children.unshift(node); }
        replaceChildren(...nodes) { this.children = nodes; }
        setAttribute(key, value) { this[key] = value; }
        addEventListener(type, fn) { this.listeners[type] = fn; }
        dispatchEvent(event) { events.push([this.id, event.type]); }
        contains() { return false; }
        focus() {}
        querySelectorAll(selector) {
            const nodes = this.children.flatMap(node => [node, ...node.querySelectorAll(selector)]);
            const key = selector.match(/^\[data-(\w+)\]$/)?.[1];
            return nodes.filter(node => key ? key in node.dataset : node.tag === selector);
        }
        querySelector(selector) { return this.querySelectorAll(selector)[0]; }
    }
    for (const match of html.matchAll(/<(input|select|div|button)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
        const [tag, type, id] = match;
        const el = Object.assign(new Node(), { id, type, value: '', checked: tag.includes(' checked') });
        if (tag.includes('type="checkbox"')) el.type = 'checkbox';
        if (type === 'select') {
            const content = html.slice(match.index).split('</select>')[0];
            el.options = Array.from(content.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)/g),
                ([, value, textContent]) => ({ value, textContent }));
            el.value = el.options[0]?.value;
        }
        controls.set(id, el);
    }
    const body = new Node();
    const document = {
        body, readyState: 'interactive',
        createElement: tag => Object.assign(new Node(), { tag }),
        getElementById: id => controls.get(id),
        querySelector: () => Object.assign(new Node(), { parentElement: new Node() }),
        addEventListener() {}
    };
    const listeners = {};
    const env = vm.createContext({
        document, Event, getSetting: () => saved ?? prefs,
        setSetting(key, value) { assert.equal(key, 'homeWidgetLayout'); saved = value; },
        addEventListener(type, fn) { listeners[type] = fn; }, requestAnimationFrame: fn => fn()
    });
    vm.runInContext(read('js/widget-editor.js'), env);
    const root = controls.get('widget-studio');
    const find = (key, value) => root.querySelectorAll('[data-' + key + ']').find(el => el.dataset[key] === value);
    const tab = name => find('widget', name).listeners.click();
    const choose = (key, value) => root.querySelectorAll('[data-option]')
        .find(el => el.dataset.option === key && el.value === value).listeners.click();
    const input = (id, value) => {
        const clone = find('mirror', id);
        if (clone.type === 'checkbox') clone.checked = value;
        else clone.value = value;
        (clone.listeners.input || clone.listeners.change)();
    };
    const theme = id => {
        body.dataset.interfaceTheme = id;
        listeners['lnp:interface-theme']();
    };
    return { controls, body, tab, choose, input, events, theme, saved: () => saved };
}

test('读取布局仅接受声明的选项，旧设置和无效值不触发写入', () => {
    const page = fixture({ homeFlow: 'first', gridLook: 'constructor', weatherLook: {}, other: 'x' });
    assert.equal(page.body.dataset.homeFlow, 'first');
    assert.equal(page.body.dataset.gridLook, 'square');
    assert.equal(page.body.dataset.weatherLook, 'simple');
    assert.equal(page.body.dataset.other, undefined);
    assert.equal(page.saved(), undefined);
    assert.deepEqual(page.events, []);
});

test('切换经典和晴海保留各自信息条以及共用的图标布局', () => {
    const page = fixture({ gridLook: 'round' });
    const layout = page.body.dataset;
    assert.equal(layout.infoFlow, 'stack');
    page.theme('classic');
    assert.equal(layout.infoFlow, 'row');
    assert.equal(page.saved(), undefined);
    page.choose('infoFlow', 'column');
    page.theme('tide');
    assert.equal(layout.infoFlow, 'stack');
    assert.equal(layout.gridLook, 'round');
    page.choose('infoFlow', 'row');
    page.theme('classic');
    assert.equal(layout.infoFlow, 'column');
    page.tab('grid');
    page.choose('gridLook', 'square');
    page.theme('tide');
    assert.equal(layout.infoFlow, 'row');
    assert.equal(layout.gridLook, 'square');
    assert.equal(page.saved().classicInfoFlow, 'column');
    assert.deepEqual(page.events, []);
});

test('四种整页预设保留组件样式，用户主动选预设时才复位悬浮位置', () => {
    const page = fixture({ dateLook: 'pill' });
    page.controls.get('clock-layout-select').value = 'corner';
    page.controls.get('search-layout-select').value = 'bottom-bar';
    for (const layout of ['left', 'first', 'split', 'center']) {
        page.choose('homeFlow', layout);
        assert.equal(page.saved().homeFlow, layout);
        assert.equal(page.saved().dateLook, 'pill');
    }
    assert.deepEqual(page.events, [['clock-layout-select', 'change'], ['search-layout-select', 'change']]);
});

test('标题文字直接驱动原控件并恢复隐藏标题，天气和日期可恢复信息条', () => {
    const page = fixture();
    page.controls.get('show-home-title').checked = false;
    page.tab('title');
    page.input('site-title-input', '工作台');
    assert.deepEqual(page.events, [['show-home-title', 'change'], ['site-title-input', 'input']]);
    for (const name of ['weather', 'date']) {
        page.controls.get('show-home-info').checked = false;
        page.tab(name);
        page.input('show-' + name + '-toggle', true);
        assert.equal(page.controls.get('show-home-info').checked, true);
    }
    page.tab('weather');
    page.input('weather-city-input', 'Shanghai');
    assert.deepEqual(page.events.at(-1), ['weather-city-input', 'change']);
});

test('时钟、搜索、图标和面板的设置独立生效，网格不依赖搜索框', () => {
    const page = fixture();
    page.tab('clock');
    page.choose('clock-style-select', 'mono');
    page.tab('search');
    page.input('show-home-search', false);
    assert.equal(page.controls.get('show-home-icon-grid').checked, true);
    assert.doesNotMatch(read('CSS/styles.css'), /home-search-hidden\s+\.home-icon-grid/);
    page.tab('grid');
    page.choose('gridLook', 'row');
    page.choose('home-icon-grid-sort', 'manual');
    page.tab('panel');
    page.choose('shortcut-panel-layout', 'tiles');
    assert.equal(page.saved().gridLook, 'row');
    assert.deepEqual(page.events.map(([id]) => id), [
        'clock-style-select', 'show-home-search', 'home-icon-grid-sort', 'shortcut-panel-layout'
    ]);
});

test('即使网格已隐藏，首页编辑仍有独立的进入和完成状态', () => {
    const calls = [];
    const document = {
        readyState: 'loading', addEventListener() {}, getElementById() { return null; },
        body: { classList: { toggle: (name, state) => calls.push([name, state]) } }
    };
    const env = vm.createContext({ document, homeWidgetEditor: { setEditing: value => calls.push(value) } });
    vm.runInContext(read('js/home-grid.js'), env);
    env.setHomeEditing(true);
    env.setHomeEditing(true);
    env.setHomeEditing(false);
    assert.deepEqual(calls, [['home-editing', true], true, ['home-editing', false], false]);
});

test('菜单独立于图标和链接，设备徽章只进入文字列', () => {
    const src = read('js/home-render.js');
    assert.match(src, /shell\.prepend\(options\)/);
    assert.doesNotMatch(src, /thumbCol\.(?:append|prepend)\((?:options|device)\)/);
    assert.equal(src.match(/content\.append\(device\)/g)?.length, 2);
    assert.match(read('CSS/navigation.css'), /\.route-settings-button\s*\{\s*position: absolute;\s*inset: 2px auto auto 2px;/);
});
