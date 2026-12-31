import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../../HTML/' + path, import.meta.url), 'utf8');
const html = read('index.html');
const boot = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(([, code]) => code.includes('interfaceTheme'))[1];

// 运行首屏脚本和实际的本地设置读写，DOM 仅提供界面选项与原生事件。
function fixture(initial = {}, systemDark = false) {
    const values = new Map([
        ['lnp:keysRenamed', '1'],
        ['lnp:settings', JSON.stringify({ schemaVersion: 2, ...initial })]
    ]);
    let readOnly = false;
    const writes = [];
    const localStorage = {
        getItem: key => values.get(key) ?? null,
        setItem(key, value) {
            if (readOnly) throw new Error('quota');
            writes.push(key);
            values.set(key, value);
        }
    };
    const ids = new Map();
    class Element extends EventTarget {
        dataset = {};
        style = { setProperty(key, value) { this[key] = value; } };
        children = [];
        classes = new Set();
        classList = {
            add: (...names) => names.forEach(name => this.classes.add(name)),
            remove: (...names) => names.forEach(name => this.classes.delete(name)),
            contains: name => this.classes.has(name),
            toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name)
        };
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        after(group) { this.group = group; }
        setAttribute(key, value) { this[key] = value; }
        getAttribute(key) { return this[key]; }
        click() { this.dispatchEvent(new Event('click')); }
    }
    const controls = (attr, key) => Array.from(html.matchAll(new RegExp(attr + '="([^"]+)"', 'g')), ([, id]) => {
        const button = new Element();
        button.dataset[key] = id;
        return button;
    });
    const themes = controls('data-interface-choice', 'interfaceChoice');
    const modes = controls('data-theme', 'theme');
    for (const [, id] of html.matchAll(/id="(theme-swatches|theme-icon|toggle-mode|home-(?:background-style|glass-effect|liquid-effect|deep-shadow|blur-strength|blur-value))"/g)) {
        ids.set(id, new Element());
    }
    const get = id => ids.get(id);
    const select = get('home-background-style');
    const options = html.split('id="home-background-style"')[1].split('</select>')[0];
    select.options = Array.from(options.matchAll(/<option value="(\w+)"[^>]*>([^<]+)/g),
        ([, value, textContent]) => ({ value, textContent }));
    const body = new Element();
    body.dataset.interfaceTheme = 'tide';
    const document = Object.assign(new EventTarget(), {
        body, documentElement: new Element(), head: { appendChild: el => ids.set(el.id, el) },
        createElement: () => new Element(), getElementById: get,
        querySelector: () => null, querySelectorAll: selector => ({
            '[data-interface-choice]': themes, '.appearance-modes [data-theme]': modes
        })[selector]
    });
    const media = Object.assign(new EventTarget(), { matches: systemDark });
    const bus = new EventTarget();
    const context = vm.createContext({
        localStorage, document, Event, matchMedia: () => media,
        addEventListener: bus.addEventListener.bind(bus), dispatchEvent: bus.dispatchEvent.bind(bus)
    });
    context.window = context;
    vm.runInContext(boot, context);
    const firstFrame = { theme: body.dataset.interfaceTheme, classes: new Set(body.classes) };
    for (const file of ['storage', 'appearance', 'darkMode']) vm.runInContext(read('js/' + file + '.js'), context);
    document.dispatchEvent(new Event('DOMContentLoaded'));
    const group = key => ({
        interfaceChoice: themes, theme: modes, scene: select.group.children, preset: get('theme-swatches').children
    })[key];
    const choose = (key, id) => group(key).find(el => el.dataset[key] === id).click();
    const selected = key => group(key).filter(el => el['aria-pressed'] === 'true').map(el => el.dataset[key]);
    const state = () => ['interfaceChoice', 'theme', 'scene', 'preset'].flatMap(selected);
    const saved = () => JSON.parse(values.get('lnp:settings'));
    const external = changes => {
        const newValue = JSON.stringify({ ...saved(), ...changes });
        values.set('lnp:settings', newValue);
        bus.dispatchEvent(Object.assign(new Event('storage'), { key: 'lnp:settings', newValue }));
    };
    return { body, get, media, state, choose, saved, writes, external, bus, firstFrame, lock: () => { readOnly = true; } };
}

test('升级保留已设颜色、玻璃和背景，无偏好时使用晴海，读取不写入', () => {
    const blank = fixture();
    assert.deepEqual(blank.state(), ['tide', 'light', 'tide', 'blue']);
    const before = { customPrimary: 'violet', homeVisualSettings: { backgroundStyle: 'focus', glassEffect: false, blurStrength: 0 } };
    const page = fixture(before);
    assert.deepEqual(page.state(), ['tide', 'light', 'focus', 'violet']);
    assert.equal(page.get('home-glass-effect').checked, false);
    assert.equal(page.get('home-blur-value').textContent, '0px');
    assert.deepEqual(page.writes, []);
    assert.deepEqual(blank.writes, []);
    assert.deepEqual(page.saved(), { schemaVersion: 2, ...before });
});

test('经典和晴海各自保存配色、场景和模糊强度，切换和重载保留导航数据', () => {
    const before = { navigationLinks: [{ name: '工作台', icon: '/logo.svg' }], homeVisualSettings: { backgroundStyle: 'clean' } };
    const p = fixture(before);
    let changes = 0;
    p.bus.addEventListener('lnp:interface-theme', () => changes++);
    p.choose('interfaceChoice', 'classic');
    assert.deepEqual(p.state(), ['classic', 'light', 'soft', 'indigo']);
    p.choose('preset', 'teal');
    p.choose('scene', 'mesh');
    const slider = p.get('home-blur-strength');
    slider.value = '18';
    slider.dispatchEvent(new Event('input'));
    assert.equal(p.get('home-blur-value').textContent, '18px');
    slider.dispatchEvent(new Event('change'));
    p.choose('interfaceChoice', 'tide');
    assert.deepEqual(p.state(), ['tide', 'light', 'clean', 'blue']);
    assert.equal(p.get('home-blur-value').textContent, '12px');
    p.choose('interfaceChoice', 'classic');
    p.choose('interfaceChoice', 'classic');
    assert.equal(changes, 3);
    assert.deepEqual(p.saved().navigationLinks, before.navigationLinks);
    assert.deepEqual(p.saved().homeVisualSettings, before.homeVisualSettings);
    const reload = fixture(p.saved());
    assert.deepEqual(reload.state(), ['classic', 'light', 'mesh', 'teal']);
    assert.equal(reload.firstFrame.theme, 'classic');
    assert.ok(reload.firstFrame.classes.has('homepage-background-mesh'));
    assert.equal(reload.get('home-blur-value').textContent, '18px');
});

test('显示模式独立于界面，跟随系统响应变化，工具栏和设置同步', () => {
    const p = fixture({ theme: 'auto' }, true);
    assert.ok(p.firstFrame.classes.has('dark-mode'));
    p.choose('interfaceChoice', 'classic');
    assert.ok(p.body.classes.has('dark-mode'));
    p.media.matches = false;
    p.media.dispatchEvent(new Event('change'));
    assert.ok(!p.body.classes.has('dark-mode'));
    p.get('toggle-mode').click();
    assert.deepEqual(p.state(), ['classic', 'dark', 'soft', 'indigo']);
    assert.ok(p.get('theme-icon').classes.has('ri-moon-line'));
    p.choose('theme', 'light');
    assert.equal(p.saved().darkMode, 'disabled');
    assert.ok(p.get('theme-icon').classes.has('ri-sun-line'));
});

test('跨标签同步只在更换界面时通知布局模块，存储失败时保留原选择', () => {
    const p = fixture();
    let changes = 0;
    p.bus.addEventListener('lnp:interface-theme', () => changes++);
    p.external({ interfaceTheme: 'classic', theme: 'dark', classicCustomPrimary: 'green' });
    p.external({ unrelated: true });
    assert.equal(changes, 1);
    assert.deepEqual(p.state(), ['classic', 'dark', 'soft', 'green']);
    p.lock();
    p.choose('interfaceChoice', 'tide');
    p.choose('scene', 'focus');
    p.choose('theme', 'light');
    assert.deepEqual(p.state(), ['classic', 'dark', 'soft', 'green']);
    assert.deepEqual(p.writes, []);
});

test('旧深色配置、无效主题和越界值在首帧及加载完成后均有有效默认值', () => {
    const p = fixture({ interfaceTheme: 'constructor', theme: 'other', darkMode: 'enabled', customPrimary: '__proto__',
        homeVisualSettings: { backgroundStyle: 'other', blurStrength: 1000 } });
    assert.deepEqual(p.state(), ['tide', 'dark', 'tide', 'blue']);
    assert.ok(p.firstFrame.classes.has('dark-mode'));
    assert.ok(p.firstFrame.classes.has('homepage-background-tide'));
    assert.equal(p.get('home-blur-value').textContent, '24px');
    assert.deepEqual(p.writes, []);
});
