import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../HTML/js/desk-widgets.js', import.meta.url), 'utf8');

function fixture() {
    const data = new Map();
    const handlers = {};
    const notices = [];
    let writable = true;
    let confirms = 0;
    class Element {
        constructor(tag) {
            this.tag = tag;
            this.children = [];
            this.dataset = {};
            this.listeners = {};
            this.value = this.textContent = '';
            this.style = { setProperty() {} };
        }
        setAttribute(name, value) { this[name] = value; }
        append(...children) { this.children.push(...children); }
        add(child) { this.append(child); }
        prepend(...children) { this.children.unshift(...children); }
        get firstElementChild() { return this.children[0]; }
        replaceChildren(...children) { this.children = [...children]; }
        addEventListener(type, fn) { this.listeners[type] = fn; }
        fire(type) { this.listeners[type]({ target: this, preventDefault() {} }); }
        focus() { document.activeElement = this; }
        blur() { document.activeElement = null; this.fire('blur'); }
        findAll(test) {
            return [this, ...this.children.flatMap(c => c instanceof Element ? c.findAll(test) : [])].filter(test);
        }
        get(label) {
            const el = this.findAll(c => c['aria-label'] === label)[0];
            assert.ok(el, 'missing ' + label);
            return el;
        }
        querySelectorAll(tag) { return this.findAll(c => c.tag === tag); }
        input(value) { this.value = value; this.fire('input'); }
    }
    const document = {
        createElement: tag => new Element(tag), addEventListener() {}, hidden: true,
        body: { classList: { contains() { return false; } } }
    };
    const host = {
        document, clearTimeout() {},
        Option: class extends Element {
            constructor(text, value) { super('option'); this.textContent = text; this.value = value; }
        },
        addEventListener(type, handler) { handlers[type] = handler; },
        confirm() { confirms++; return false; },
        showMessage(text) { notices.push(text); },
        localStorage: {
            getItem(key) { return data.get(key) ?? null; },
            setItem(key, value) {
                if (!writable) throw new Error('QuotaExceededError');
                data.set(key, value);
            }
        }
    };
    vm.runInNewContext(source, host);
    return {
        data, notices, host,
        block(value) { writable = !value; },
        confirmations() { return confirms; },
        mount(key) {
            host.DeskWidgets.unmount(key);
            return host.DeskWidgets.mount(key, new Element('div'));
        },
        storage(key, value) {
            data.set('lnp:desk:' + key, JSON.stringify(value));
            handlers.storage({ key: 'lnp:desk:' + key });
        }
    };
}

test('待办草稿跨抽屉保留，提交、勾选和移除只影响本机组件', () => {
    const page = fixture();
    let tasks = page.mount('tasks');
    tasks.get('添加待办').input('  读书  ');
    tasks = page.mount('tasks');
    assert.equal(tasks.get('添加待办').value, '  读书  ');
    tasks.querySelectorAll('form')[0].fire('submit');
    assert.equal(tasks.get('添加待办').value, '');
    const checkbox = tasks.querySelectorAll('input').find(el => el.type === 'checkbox');
    checkbox.checked = true;
    checkbox.fire('change');
    assert.equal(JSON.parse(page.data.get('lnp:desk:tasks'))[0].done, true);
    tasks.get('删除待办 读书').fire('click');
    assert.deepEqual([...page.data.keys()], ['lnp:desk:tasks']);
    assert.deepEqual(JSON.parse(page.data.get('lnp:desk:tasks')), []);
});

test('便签写入失败保留未保存草稿，重新挂载和下一次输入可以恢复', () => {
    const page = fixture();
    const field = page.mount('notes').get('便签内容');
    field.input('原文');
    page.block(true);
    field.input('本地草稿');
    assert.equal(JSON.parse(page.data.get('lnp:desk:notes')), '原文');
    assert.ok(page.notices.at(-1).includes('尚未保存'));
    const reopened = page.mount('notes').get('便签内容');
    assert.equal(reopened.value, '本地草稿');
    page.block(false);
    reopened.input('本地草稿已完成');
    assert.equal(page.mount('notes').get('便签内容').value, '本地草稿已完成');
});

test('另一标签更新时保留手头正在编辑的便签，取消覆盖后载入最新文本', () => {
    const page = fixture();
    const field = page.mount('notes').get('便签内容');
    field.focus();
    field.input('草稿 A');
    page.storage('notes', '另一页 B');
    assert.equal(field.value, '草稿 A');
    field.input('草稿 A2');
    assert.equal(JSON.parse(page.data.get('lnp:desk:notes')), '另一页 B');
    field.blur();
    assert.equal(page.confirmations(), 1);
    assert.equal(field.value, '另一页 B');
});

test('倒数日的半成品不会因重新展开首页丢失，保存后读取日期及名称', () => {
    const page = fixture();
    let widget = page.mount('countdown');
    widget.get('事件名称').value = '周末出行';
    widget.get('目标日期').value = '2033-10-22';
    widget.querySelectorAll('form')[0].fire('input');
    widget = page.mount('countdown');
    assert.equal(widget.get('事件名称').value, '周末出行');
    assert.equal(widget.get('目标日期').value, '2033-10-22');
    widget.querySelectorAll('form')[0].fire('submit');
    assert.deepEqual(JSON.parse(page.data.get('lnp:desk:countdown')), { name: '周末出行', date: '2033-10-22' });
    assert.equal(page.mount('countdown').querySelectorAll('form')[0].hidden, true);
});

test('AI 工具箱显示分类数量并使用现有导航入口', () => {
    const page = fixture();
    const opened = [];
    Object.assign(page.host, {
        getNavigationItems: () => ['web', 'mcp', 'mcp', 'ai', 'skill', 'model'],
        getNavigationItemKind: key => key,
        openNavigation: key => opened.push(key)
    });
    const box = page.mount('tools');
    assert.equal(box.get('打开 MCP').querySelectorAll('small')[0].textContent, 2);
    assert.equal(box.get('打开 AI').querySelectorAll('small')[0].textContent, 2);
    for (const key of ['AI', 'MCP', 'Skills']) box.get('打开 ' + key).fire('click');
    assert.deepEqual(opened, ['ai', 'mcp', 'skill']);
    assert.equal(page.data.size, 0);
});

test('线路卡复用浏览器已有探测结果，自动排除本地路径和重复地址', () => {
    const page = fixture();
    const lookedUp = [];
    Object.assign(page.host, {
        getNavigationItems: () => ['https://app.test/', 'file:///example', 'https://app.test/', 'http://server.test/'],
        getSafeLinkUrls: address => [{ address }],
        getProbeIntervalMs: () => 60000,
        getCachedStatusForUrl(address) {
            lookedUp.push(address);
            return address.startsWith('https:') ? { online: true, ms: 23.1 } : null;
        }
    });
    const card = page.mount('network');
    assert.deepEqual(lookedUp, ['https://app.test/', 'http://server.test/']);
    assert.equal(card.querySelectorAll('small')[0].textContent, '最快 23 ms');
    assert.deepEqual(card.querySelectorAll('strong').slice(1).map(n => n.textContent), [1, 0, 1]);
    assert.equal(page.data.size, 0);
});

test('待办可改名与置顶，保留输入草稿，跳过并发更改', () => {
    const page = fixture();
    const t = page.mount('tasks');
    const form = t.querySelectorAll('form')[0];
    for (const label of ['阅读', '旅行']) {
        t.get('添加待办').input(label);
        form.fire('submit');
    }
    t.get('置顶待办 阅读').fire('click');
    assert.equal(t.querySelectorAll('label')[0].children[1].textContent, '阅读');
    t.get('添加待办').input('未提交的草稿');
    t.get('编辑待办 阅读').fire('click');
    t.get('编辑待办').input('阅读半小时');
    form.fire('submit');
    assert.equal(t.get('添加待办').value, '未提交的草稿');
    t.get('编辑待办 阅读半小时').fire('click');
    t.get('编辑待办').input('新草稿');
    page.storage('tasks', []);
    form.fire('submit');
    assert.equal(page.data.get('lnp:desk:tasks'), '[]');
    assert.equal(t.get('编辑待办').value, '新草稿');
});

test('只看未完成、清理和撤销保留原顺序，存储失败时可以再次撤销', () => {
    const page = fixture();
    const rows = ['甲','乙','丙'].map((text, i) => ({ text, done: i !== 1, id: text }));
    page.storage('tasks', rows);
    const t = page.mount('tasks');
    t.get('只看未完成').fire('click');
    assert.equal(t.querySelectorAll('label').length, 1);
    t.get('清理已完成待办').fire('click');
    assert.equal(JSON.parse(page.data.get('lnp:desk:tasks')).length, 1);
    page.block(true);
    t.get('撤销上次删除').fire('click');
    assert.equal(JSON.parse(page.data.get('lnp:desk:tasks')).length, 1);
    page.block(false);
    t.get('撤销上次删除').fire('click');
    assert.deepEqual(JSON.parse(page.data.get('lnp:desk:tasks')), rows);
});

test('三页便签保留旧版第一张，当前页独立于别的标签，空白页可存回空串', () => {
    const t = fixture();
    t.storage('notes', '旧内容');
    const n = t.mount('notes');
    const field = n.get('便签内容');
    assert.equal(field.value, '旧内容');
    n.get('便签 2').fire('click');
    assert.equal(field.value, '');
    field.input('二');
    n.get('便签 3').fire('click');
    field.input('三');
    t.storage('notes-2', '别人改二');
    assert.equal(field.value, '三');
    n.get('便签 2').fire('click');
    assert.equal(field.value, '别人改二');
    field.input('');
    n.get('便签 1').fire('click');
    assert.equal(field.value, '旧内容');
    assert.equal(t.data.get('lnp:desk:notes-2'), '""');
    assert.equal(JSON.parse(t.data.get('lnp:desk:notes-3')), '三');
});

test('一页便签配额失败与切页不会串写，跨页覆盖检查保留基准版本', () => {
    const t = fixture();
    const n = t.mount('notes');
    t.block(true);
    n.get('便签内容').input('一号草稿');
    n.get('便签 3').fire('click');
    t.storage('notes', '一号已更新');
    t.block(false);
    n.get('便签内容').input('三号已保存');
    n.get('便签 1').fire('click');
    assert.equal(n.get('便签内容').value, '一号草稿');
    n.get('便签内容').blur();
    assert.equal(t.confirmations(), 1);
    assert.equal(n.get('便签内容').value, '一号已更新');
    assert.equal(JSON.parse(t.data.get('lnp:desk:notes-3')), '三号已保存');
});

test('自定专注时长在预设之间自由设置，支持三位数、放弃修改和恢复计时', () => {
    const page = fixture();
    let widget = page.mount('focus');
    function change(value) {
        const select = widget.get('计时时长');
        select.value = value;
        select.fire('change');
    }
    change('custom');
    const form = widget.querySelectorAll('form')[0];
    const field = widget.get('自定专注时长（分钟）');
    for (const value of ['0', '181', '1.5', '']) {
        field.input(value);
        form.fire('submit');
        assert.equal(page.data.size, 0);
        assert.equal(form.hidden, false);
    }
    field.input('120');
    widget = page.mount('focus');
    assert.equal(widget.get('自定专注时长（分钟）').value, '120');
    widget.querySelectorAll('form')[0].fire('submit');
    assert.equal(widget.get('计时时长').value, '120');
    assert.equal(widget.findAll(el => el.className === 'desk-remaining')[0].textContent, '120:00');
    change('custom');
    widget.get('取消修改时长').fire('click');
    assert.equal(widget.get('计时时长').value, '120');
    change('5');
    widget.get('开始专注').fire('click');
    assert.ok(widget.get('计时时长').disabled);
    widget = page.mount('focus');
    widget.get('暂停专注').fire('click');
    page.storage('focus', { minutes: 17, left: 137 });
    widget.get('继续专注').fire('click');
    assert.ok(JSON.parse(page.data.get('lnp:desk:focus')).until > Date.now());
    widget.get('重置专注计时').fire('click');
    assert.deepEqual(JSON.parse(page.data.get('lnp:desk:focus')), { minutes: 17 });
});

test('计时在另一页启动时收起编辑器，写入失败时保留自定值', () => {
    const page = fixture();
    const widget = page.mount('focus');
    const select = widget.get('计时时长');
    select.value = 'custom';
    select.fire('change');
    widget.get('自定专注时长（分钟）').input('38');
    page.block(true);
    widget.querySelectorAll('form')[0].fire('submit');
    assert.ok(select.hidden);
    assert.equal(page.notices.length, 1);
    page.storage('focus', { minutes: 21, until: Date.now() + 50000 });
    assert.equal(select.hidden, false);
    assert.ok(select.disabled);
    assert.equal(select.value, '21');
});

test('月历在倒数日挂载后可以选日，点击只更新草稿，确认才落盘并标记', () => {
    const page = fixture();
    const calendar = page.mount('calendar');
    const days = () => calendar.findAll(el => el.className === 'desk-day' && el.tag === 'button');
    assert.equal(days().length, 0);
    const countdown = page.mount('countdown');
    assert.ok(days().length >= 28);
    assert.equal(days().filter(el => el.tabIndex === 0).length, 1);
    countdown.get('事件名称').value = '出游';
    days()[4].fire('click');
    assert.equal(page.data.size, 0);
    const iso = countdown.get('目标日期').value;
    assert.ok(iso.endsWith('-05'));
    countdown.querySelectorAll('form')[0].fire('submit');
    const saved = { name: '出游', date: iso };
    assert.deepEqual(JSON.parse(page.data.get('lnp:desk:countdown')), saved);
    assert.equal(days()[4].dataset.event, 'true');
    days()[8].fire('click');
    countdown.get('取消修改倒数日').fire('click');
    assert.equal(countdown.get('目标日期').value, iso);
    assert.equal(countdown.querySelectorAll('form')[0].hidden, true);
    page.host.DeskWidgets.unmount('countdown');
    assert.equal(days().length, 0);
    assert.equal(calendar.findAll(el => el.dataset.event === 'true').length, 1);
});

test('跨月定位、闰日和更新冲突不会覆盖另一个窗口的倒数日', () => {
    const page = fixture();
    page.storage('countdown', { date: '2032-02-29', name: '周日' });
    const countdown = page.mount('countdown');
    const calendar = page.mount('calendar');
    calendar.get('查看倒数日所在月份').fire('click');
    assert.equal(calendar.get('2032-02-29 周日 · 填入倒数日').tabIndex, 0);
    calendar.get('2032-02-16 填入倒数日').fire('click');
    page.storage('countdown', { date: '2032-03-05', name: '外出' });
    assert.equal(calendar.findAll(el => el.dataset.event === 'true').length, 0);
    const again = page.mount('countdown');
    again.querySelectorAll('form')[0].fire('submit');
    assert.equal(page.confirmations(), 1);
    assert.equal(again.get('目标日期').value, '2032-02-16');
    again.get('取消修改倒数日').fire('click');
    assert.equal(again.get('目标日期').value, '2032-03-05');
    assert.equal(countdown.get('事件名称').value, '周日');
});

test('世界时钟按设备所在日历计算跨日时差，包含夏令时与四十五分时区', () => {
    const { host, mount } = fixture();
    const at = (timeZone, now) => {
        const format = new Intl.DateTimeFormat('en-GB', {
            timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
            year: 'numeric', month: '2-digit', day: '2-digit'
        });
        // 固定本机为 UTC，使断言和运行 CI 的时区无关。
        for (const key of ['FullYear', 'Month', 'Date', 'Hours', 'Minutes']) now['get' + key] = now['getUTC' + key];
        return host.DeskWidgets.zoneTime(format, now);
    };
    const winter = new Date('2027-01-01T03:20:00Z');
    const summer = new Date('2027-07-01T19:20:00Z');
    assert.equal(at('America/New_York', winter).hint, '昨天 · −5h');
    assert.equal(at('America/New_York', summer).hint, '−4h');
    assert.equal(at('Asia/Shanghai', summer).hint, '明天 · +8h');
    assert.equal(at('Asia/Kathmandu', winter).hint, '+5:45');
    assert.equal(at('Asia/Kathmandu', winter).text, '09:05');
    assert.equal(at('UTC', winter).hint, '同本地');
    const world = mount('world');
    assert.equal(world.querySelectorAll('small').length, 2);
    assert.ok(world.get('时区 1').children.length > 22);
});

test('静态组件不计时，时区与进度只在整分刷新，专注只在运行时每秒刷新', () => {
    const page = fixture();
    const timeouts = new Map();
    let id = 0;
    const base = Date.parse('2027-01-01T12:01:21.000Z');
    const { host } = page;
    host.Date = class extends Date { static now() { return base; } };
    host.document.hidden = false;
    host.setTimeout = (fn, ms) => { timeouts.set(++id, ms); return id; };
    host.clearTimeout = id => timeouts.delete(id);
    page.mount('tasks');
    page.mount('notes');
    const focus = page.mount('focus');
    assert.equal(timeouts.size, 0);
    page.mount('world');
    page.mount('progress');
    assert.deepEqual([...timeouts.values()], [39008]);
    focus.get('开始专注').fire('click');
    assert.deepEqual([...timeouts.values()], [39008, 1000]);
    focus.get('暂停专注').fire('click');
    assert.deepEqual([...timeouts.values()], [39008]);
    host.document.hidden = true;
    host.DeskWidgets.schedule();
    assert.equal(timeouts.size, 0);
});

test('线路可按内网、隧道和公网查看本机最快响应，切换分布不触发探测', async () => {
    const page = fixture();
    let probes = 0;
    let enabled = true;
    const items = ['local', 'local', 'tunnel', 'remote', 'loop', 'local2'];
    Object.assign(page.host, {
        getNavigationItems: () => items,
        getSafeLinkUrls: label => [{ address: 'https://' + label, label }],
        getUrlChoiceMeta: url => ({ type: url.label.replace('2', '') }),
        isClientLoopback: address => address.endsWith('loop'),
        getCachedStatusForUrl: address => address.endsWith('remote') ? { online: false, ms: 1 }
            : address.endsWith('tunnel') ? null : { online: null, ms: address.endsWith('2') ? 8 : 27 },
        getProbeIntervalMs: () => enabled ? 60000 : 0,
        probeLinkStatuses: async links => { assert.equal(links, items); probes++; }
    });
    const card = page.mount('network');
    card.get('按访问方式查看线路').fire('click');
    const speeds = () => card.querySelectorAll('b').map(node => node.textContent);
    assert.deepEqual(speeds(), ['8 ms', '待测', '离线']);
    assert.equal(card.querySelectorAll('small')[1].textContent, '2/2 可达');
    assert.equal(probes, 0);
    const retry = card.get('刷新本机线路');
    await Promise.all([retry.listeners.click(), retry.listeners.click()]);
    assert.equal(probes, 1);
    enabled = false;
    page.host.DeskWidgets.refresh();
    assert.ok(retry.hidden);
    assert.deepEqual(speeds(), ['—', '—', '—']);
    await retry.listeners.click();
    assert.equal(probes, 1);
});

test('目录异步加载后原地更新工具数量，保留未提交的待办', () => {
    const page = fixture();
    Object.assign(page.host, {
        getNavigationItems: () => ['ai'],
        getNavigationItemKind: kind => kind
    });
    const card = page.mount('tools');
    const tasks = page.mount('tasks');
    tasks.get('添加待办').input('不受网络刷新影响');
    page.host.DeskWidgets.refreshCatalog(['model', 'ai', 'skill', 'mcp', 'mcp', 'mcp']);
    assert.deepEqual(card.querySelectorAll('small').map(n => n.textContent), [2, 3, 1]);
    assert.equal(tasks.get('添加待办').value, '不受网络刷新影响');
    assert.equal(page.data.size, 0);
});
