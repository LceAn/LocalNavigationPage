import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../HTML/js/launcher.js', import.meta.url), 'utf8');

function fixture(search = '') {
    const frames = new Set(), timers = new Set(), events = {};
    let hidden = true;
    function node() {
        return {
            hidden, classList: { add() {}, remove() {} },
            value: '', setAttribute(k, val) { this[k] = val; }, removeAttribute(k) { delete this[k]; },
            focus() { env.document.activeElement = this; }, contains(el) { return el === input; },
            addEventListener(type, handler) { events[type] = handler; },
            querySelectorAll() { return []; }, querySelector() { return null; }
        };
    }
    const overlay = node(), input = node(), results = node(), prior = node();
    const dom = { launcher: overlay, 'launcher-input': input, 'launcher-results': results };
    const links = [{ name: '文件', ID: 1 }, { name: '工作台', ID: 2 }];
    const env = {
        document: { getElementById: id => dom[id], activeElement: prior },
        requestAnimationFrame(fn) { frames.add(fn); return fn; },
        cancelAnimationFrame(fn) { frames.delete(fn); },
        setTimeout(fn) { timers.add(fn); return fn; },
        clearTimeout(fn) { timers.delete(fn); },
        getNavigationItems: () => links, getRecentLinks: () => ({}),
        getPreferredUrlInfo: () => ({ address: 'https://example.org' }),
        getNavigationItemKind: l => l.kind || 'site', getUrlChoiceMeta: () => ({ type: 'remote' }),
        escapeHTML: String, URLSearchParams, location: { search }
    };
    env.window = env;
    env.document.addEventListener = () => {};
    vm.runInNewContext(readFileSync(new URL('../../HTML/js/navigation.js', import.meta.url), 'utf8'), env);
    env.getNavigationItems = () => links;
    vm.runInNewContext(src, env);
    return { env, overlay, input, results, links, prior, events,
        flush() { for (const group of [frames, timers]) { group.forEach(fn => fn()); group.clear(); } } };
}

test('启动器按名称精确和前缀匹配优先，支持全角、多词、设备与模型字段，跳过停用项', () => {
    const { env } = fixture();
    const input = [
        { ID: 1, name: '云盘', device: 'NAS', model: 'Alpha' },
        { ID: 2, name: 'NAS 服务' }, { ID: 3, name: 'NAS' },
        { ID: 4, name: 'NAS', enabled: false }
    ];
    const ids = term => Array.from(env.rankLauncherLinks(term, input, { 1: 10, 2: 5 }), l => l.ID);
    assert.deepEqual(ids('Ｎａｓ'), [3, 2, 1]);
    assert.deepEqual(ids('NAS  ALPHA'), [1]);
    assert.deepEqual(ids(''), [1, 2, 3]);
    assert.deepEqual(ids('missing'), []);
    assert.equal(input[0].ID, 1);
});

test('地址栏预填保留到首帧之后，异步加载的链接会补上候选', () => {
    const t = fixture('?q=' + encodeURIComponent('项目'));
    t.flush();
    assert.equal(t.input.value, '项目');
    assert.match(t.results.innerHTML, /没有匹配/);
    t.links.push({ name: '项目组', ID: 3 });
    t.env.refreshOpenLauncher();
    assert.match(t.results.innerHTML, /项目组/);
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-0');
});

test('中文选词时不触发回车，关闭后归还焦点，快速重开不会被上次的超时隐藏', () => {
    const t = fixture();
    t.env.openLauncher();
    t.flush();
    assert.equal(t.env.document.activeElement, t.input);
    t.events.keydown({ key: 'Enter', isComposing: true });
    t.events.keydown({ key: 'Enter', keyCode: 229 });
    t.env.closeLauncher();
    assert.equal(t.env.document.activeElement, t.prior);
    t.env.openLauncher('工作');
    t.flush();
    assert.equal(t.overlay.hidden, false);
    assert.equal(t.input.value, '工作');
    t.env.closeLauncher();
    t.flush();
    assert.equal(t.overlay.hidden, true);
});

test('按 > 或全角符号查找桌面操作，用户确认前不切换，中文名字可匹配', () => {
    const t = fixture();
    const calls = [];
    t.env.homeDesk = { savedNames: () => ['居家', '服务桌面'], switchSaved: name => calls.push(name) };
    t.env.openLauncher('＞ 居家');
    t.flush();
    assert.match(t.results.innerHTML, /切换布局/);
    assert.deepEqual(calls, []);
    t.env.launchSelectedItem();
    assert.deepEqual(calls, ['居家']);
    t.env.openNavigation = kind => calls.push(kind);
    t.env.openLauncher('> mcp');
    t.flush();
    t.env.launchSelectedItem();
    assert.deepEqual(calls, ['居家', 'mcp']);
    assert.equal(t.env.launcherCommands('不存在的名字').length, 0);
});

test('最近使用统一处理 ID 和老地址，移除失效或停用项目后再截取', () => {
    const { env } = fixture();
    const items = [{ ID: 2, url: 'a' }, { ID: 3, urls: [{ address: 'b' }] }, { ID: 4, enabled: false }, { ID: 5 }];
    const visits = { 4: 99, a: 100, 2: 3, b: 5, 5: -1 };
    assert.deepEqual(Array.from(env.recentNavigationItems(items, visits, 2), item => item.ID), [3, 2]);
    assert.deepEqual(Array.from(env.rankLauncherLinks('', items, visits), item => item.ID), [3, 2, 5]);
    assert.equal(env.lastNavigationVisit({ ID: 'constructor' }, {}), 0);
});

test('网格、最近和启动器的资源入口进入详情，普通站点打开最新选路，空地址不跳转', () => {
    const { env } = fixture();
    const calls = [];
    env.openResourceDetails = link => calls.push(link.kind);
    env.openLinkUrl = (link, address) => calls.push(address);
    env.getPreferredUrlInfo = item => ({ address: item.url || '#' });
    for (const kind of ['ai', 'mcp', 'skill', 'model', 'service']) env.activateNavigationItem({ kind });
    env.activateNavigationItem({ kind: 'site', url: 'https://example.org' });
    env.activateNavigationItem({ kind: 'site' });
    env.activateNavigationItem({ kind: 'ai', enabled: false });
    assert.deepEqual(calls, ['ai', 'mcp', 'skill', 'model', 'service', 'https://example.org']);
});

test('异步目录优先显示最匹配的首项，手动选中后按 ID 保持，消失后回到第一项', () => {
    const t = fixture();
    t.links.splice(0, 2, { ID: 10, name: '目录', category: 'MCP' });
    t.env.openLauncher('MCP');
    t.links.push({ ID: 11, name: 'MCP 工具箱' });
    t.env.refreshOpenLauncher();
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-0');
    assert.match(t.results.innerHTML, /MCP 工具箱[\s\S]*目录/);
    t.events.keydown({ target: t.input, key: 'ArrowDown', preventDefault() {} });
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-1');
    t.links.push({ ID: 12, name: 'MCP' });
    t.env.refreshOpenLauncher();
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-2');
    t.links.shift();
    t.env.refreshOpenLauncher();
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-0');
});

test('操作模式支持全角关键词，刷新后继续选中已定位的同名分类', () => {
    const t = fixture();
    const names = ['设备', '居家'];
    t.env.homeDesk = { savedNames: () => names };
    t.env.openLauncher('＞ ＭＣＰ');
    assert.equal(t.input['aria-label'], '查找操作');
    assert.match(t.results.innerHTML, /MCP 工具/);
    t.env.openLauncher('>切换');
    t.env.selectLauncherItem(1);
    names.unshift('办公');
    t.env.refreshOpenLauncher();
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-2');
    t.env.openLauncher('工作');
    assert.equal(t.input['aria-label'], '搜索链接');
    assert.equal(t.input['aria-activedescendant'], 'launcher-option-0');
});
