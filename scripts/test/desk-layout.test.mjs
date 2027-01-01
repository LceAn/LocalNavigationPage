import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../../HTML/js/' + file, import.meta.url), 'utf8');
const context = vm.createContext({});
for (const file of ['desk-layout.js', 'desk-widgets.js']) vm.runInContext(read(file), context, { filename: file });
const { DeskLayout: layout, DeskWidgets: widgets } = context;
const plain = value => JSON.parse(JSON.stringify(value));
const shown = (page, title = true) => [...layout.builtins.filter(key => title || key !== 'title'), ...page.extras];
const samples = ['home', 'work', 'today', 'overview'];

function check(page, keys, max = 128) {
    const { cols } = layout.dimensions(page.grid);
    const seen = [];
    for (const key of keys) {
        const r = page.rects[key];
        const min = layout.sizes(key, cols);
        assert.ok(r && Object.values(r).every(Number.isInteger), key);
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= cols && r.y + r.h <= max, key);
        assert.ok(r.w >= min.w && r.h >= min.h, key);
        for (const [id, prior] of seen) assert.equal(layout.intersects(r, prior), false, key + ' intersects ' + id);
        seen.push([key, r]);
    }
}

test('自由桌面默认关闭，桌面和手机独立，容错后不改写已有设置', () => {
    const desktop = layout.normalize();
    const phone = layout.normalize(null, true);
    assert.equal(desktop.enabled, false);
    assert.equal(desktop.grid, '12x6');
    assert.equal(phone.enabled, false);
    assert.equal(phone.grid, '4x6');
    phone.rects.clock.w = 2;
    assert.equal(desktop.rects.clock.w, 5);
    const raw = {
        enabled: 'yes', grid: '4x1000', extras: ['invalid', 'tasks', 'constructor', 'tasks', 'focus'], gap: 'infinite',
        rects: { clock: { x: -70, y: 505, w: 15.7, h: Infinity }, grid: { x: -30.1, y: -1, w: 0, h: 255 } },
        looks: { clock: { surface: 'url(https://example.org)', round: 6, scale: 999, align: 'space-around' } }
    };
    const snapshot = structuredClone(raw);
    const clean = layout.normalize(raw, true);
    assert.deepEqual(raw, snapshot);
    assert.equal(clean.enabled, false);
    assert.equal(clean.gap, 'normal');
    assert.deepEqual(plain(clean.extras), ['tasks', 'focus']);
    assert.deepEqual(plain(clean.rects.grid), { x: 0, y: 0, w: 4, h: 8 });
    assert.deepEqual(plain(clean.looks.clock), { surface: 'lagoon', detail: false, scale: 100, round: 22, align: 'center' });
    assert.deepEqual(plain(layout.normalize(clean, true)), plain(clean));
});

test('六套网格在显示或隐藏标题时，四种模板都没有碰撞，轻盈刚好装入首屏', () => {
    for (const grid of layout.grids) {
        for (const name of samples) {
            for (const title of [false, true]) {
                const page = layout.template(grid, name, title);
                assert.equal(layout.templateName(page, title), name);
                const max = name === 'home' || grid === '12x6' ? layout.dimensions(grid).rows : 128;
                const keys = shown(page, title);
                check(page, keys, max);
                const clean = layout.normalize(page, false, title);
                assert.deepEqual(plain(clean.rects), plain(page.rects));
                assert.deepEqual(plain(layout.arrange(clean, keys)), plain(clean.rects));
            }
        }
    }
});

test('切换网格时保留模板、字号与组件底色，手动布局按比例转换', () => {
    for (const name of samples) {
        let page = layout.normalize(layout.template('12x6', name));
        page.clockSize = 93;
        page.looks.clock.surface = 'night';
        for (const grid of ['4x4', '4x6', '5x5', '8x6', '12x6']) {
            page = layout.changeGrid(page, grid, shown(page, false), false);
            assert.equal(layout.templateName(page), name);
            assert.equal(page.clockSize, 93);
            assert.equal(page.looks.clock.surface, 'night');
            check(page, shown(page, false));
        }
        page.rects.clock.y = 9;
        assert.equal(layout.templateName(page), '');
        const next = layout.changeGrid(page, '4x4', shown(page, false), false);
        assert.equal(next.rects.clock.y, 6);
        assert.equal(page.rects.clock.y, 9);
        assert.equal(next.looks.clock.surface, 'night');
        assert.equal(layout.changeGrid(page, 'not-a-grid', []), page);
    }
});

test('模板打开标题会为它保留一行，手动摆放过的时钟继续保留原位置', () => {
    for (const grid of layout.grids) {
        const raw = layout.normalize(layout.template(grid));
        const withTitle = layout.adaptTitle(raw, true);
        check(withTitle, shown(withTitle), layout.dimensions(grid).rows);
        assert.deepEqual(plain(layout.adaptTitle(withTitle, false)), plain(raw));
        raw.rects.clock.y = 11;
        assert.equal(layout.adaptTitle(raw, true), raw);
    }
});

test('同尺寸组件会交换位置，隐藏的组件保留位置但不占据网格', () => {
    const page = layout.normalize(layout.template('4x6'));
    const { weather, date } = page.rects;
    const keys = shown(page, false);
    const moved = layout.arrange(page, keys, 'date', weather);
    assert.deepEqual(plain(moved.date), plain(weather));
    assert.deepEqual(plain(moved.weather), plain(date));
    assert.deepEqual(plain(moved.grid), plain(page.rects.grid));
    assert.deepEqual(plain(layout.arrange(page, ['date'], 'date', weather).weather), plain(weather));
    assert.equal(page.rects.date.x, 0);
});

test('拖动与缩放受左右边界、最小组件尺寸与最大行数的约束', () => {
    const rect = { x: 3, y: 0, w: 4, h: 2 };
    assert.deepEqual(plain(layout.delta('clock', rect, 100, 100, false, 12, 7)), { x: 8, y: 7, w: 4, h: 2 });
    assert.deepEqual(plain(layout.delta('clock', rect, -100, -100, true, 12, 7)), { x: 3, y: 0, w: 2, h: 1 });
    assert.deepEqual(plain(layout.delta('clock', rect, 100, 100, true, 12, 7)), { x: 3, y: 0, w: 9, h: 8 });
    for (const [w, h] of [[4, 4], [5, 5], [4, 6]]) {
        const page = layout.normalize(layout.template('12x6'));
        const keys = shown(page, false);
        const desired = { x: 0, y: 0, w, h };
        page.rects = layout.arrange(page, keys, 'clock', desired);
        assert.deepEqual(plain(page.rects.clock), desired);
        check(page, keys);
    }
});

test('默认模板放大时钟时，信息、搜索、图标随剩余宽度重排且保持首屏可见', () => {
    for (const title of [true, false]) {
        const page = layout.normalize({ enabled: true }, false, title);
        const keys = shown(page, title);
        for (const [x, w, h] of [[0, 6, 3], [0, 7, 4], [0, 4, 4], [0, 5, 5], [0, 4, 6], [1, 5, 3], [3, 6, 3], [7, 5, 3], [0, 5, 3]]) {
            const desired = { x, y: Number(title), w, h: h - Number(title) };
            page.rects = layout.arrange(page, keys, 'clock', desired);
            check(page, keys, 6);
            assert.deepEqual(plain(page.rects.clock), desired);
        }
        assert.equal(layout.templateName(page, title), 'home');
        page.rects.weather.w = 3;
        page.rects = layout.arrange(page, keys, 'clock', { ...page.rects.clock, w: 6 });
        assert.equal(page.rects.search.w, 7);
        assert.equal(page.rects.weather.w, 3);
        check(page, keys);
    }
    for (const name of samples.slice(1)) {
        const page = layout.normalize(layout.template('12x6', name));
        const keys = shown(page, false);
        page.rects = layout.arrange(page, keys, 'clock', { ...page.rects.clock, w: 6 });
        check(page, keys, 6);
        assert.equal(page.rects.search.w, 6);
        assert.equal(page.rects.grid.w, 5);
    }
});

test('重复拖放、缩放、重新装载、切换密度均不吞掉组件或积累碰撞', () => {
    let seed = 47;
    const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
    let page = layout.normalize({ extras: layout.extras, enabled: true }, false, true);
    const keys = shown(page);
    for (let i = 0; i < 1050; i++) {
        if (i % 19 === 0) page = layout.changeGrid(page, layout.grids[random(layout.grids.length)], keys, true);
        const key = keys[random(keys.length)];
        const { cols } = layout.dimensions(page.grid);
        const desired = layout.delta(key, page.rects[key], random(21) - 10, random(23) - 11, i % 2, cols, 125);
        const next = layout.arrange(page, keys, key, desired);
        assert.deepEqual(plain(next[key]), plain(desired));
        page.rects = next;
        check(page, keys);
        if (i % 23 === 0) page = layout.normalize(plain(page), false, true);
    }
});

test('导入稀疏旧布局时没有连续空位也能重新收纳全部组件', () => {
    const page = layout.normalize({ grid: '4x6', extras: layout.extras });
    const keys = shown(page);
    keys.forEach((key, i) => { page.rects[key] = { x: 0, y: 1 + Math.min(i, 13) * 9, w: 4, h: 8 }; });
    page.rects = layout.arrange(page, keys, 'clock', page.rects.clock);
    check(page, keys);
    assert.equal(page.rects.clock.y, 10);
});

test('个人布局只保留可信的几何和外观字段，限制套用层级，手机不接受桌面大网格', () => {
    const raw = { ...layout.normalize({ enabled: true }), notes: 'personal', focus: { until: 123 } };
    raw.saved = [{ name: '  日用  ', layout: raw }, { name: '日用', layout: raw }, { name: ' ', layout: raw }, null];
    const page = layout.normalize(raw, true);
    assert.equal(page.grid, '4x6');
    assert.equal(page.saved.length, 1);
    assert.equal(page.saved[0].name, '日用');
    const copy = page.saved[0].layout;
    assert.equal(copy.grid, '4x6');
    assert.ok(!('saved' in copy) && !('notes' in copy) && !('focus' in copy));
    copy.rects.clock.h = 8;
    assert.notEqual(page.rects.clock.h, 8);
    assert.notEqual(raw.rects.clock.h, 8);
    assert.equal(layout.normalize({ saved: Array.from({ length: 9 }, (_, i) => ({ name: String(i), layout: raw })) }).saved.length, 4);
});

test('小组件目录与可持久化的组件一一对应', () => {
    assert.deepEqual(Object.keys(widgets.catalog), [...layout.extras]);
    for (const key of layout.extras) {
        const [label, icon, description, style, alternative] = widgets.catalog[key];
        assert.ok(label && icon && description && style && alternative && style !== alternative);
    }
});

test('倒数日按本地日历日期计算，忽略夏令时、闰日及午夜的小时差', () => {
    const leap = new Date(2028, 1, 28, 23, 58);
    assert.equal(widgets.daysUntil('2028-02-29', leap), 1);
    assert.equal(widgets.daysUntil('2028-02-28', leap), 0);
    assert.equal(widgets.daysUntil('2028-02-27', leap), -1);
    assert.equal(widgets.daysUntil('2027-02-29', leap), null);
    assert.equal(widgets.daysUntil('bad', leap), null);
    assert.equal(widgets.daysUntil('2027-03-15', new Date(2027, 2, 13, 23)), 2);
});

test('月历从周一开始，在跨年与闰年时生成正确的首尾日期', () => {
    const first = widgets.monthCells(2027, 0);
    assert.equal(first.length, 42);
    assert.equal(first.indexOf(1), 4);
    assert.equal(first.indexOf(31), 34);
    assert.equal(widgets.monthCells(2028, 1).filter(Boolean).length, 29);
    assert.deepEqual(plain(widgets.monthCells(2026, 12)), plain(first));
});

test('时间进度按日、周一和当年总天数计算', () => {
    const [day, week, year] = widgets.timeFractions(new Date(2024, 0, 1, 12));
    assert.equal(day, .5);
    assert.equal(week, .5 / 7);
    assert.equal(year, .5 / 366);
    assert.ok(widgets.timeFractions(new Date(2027, 11, 31, 23, 59, 59)).every(n => n < 1 && n > 0));
});

test('专注计时根据截止时间恢复，不依赖标签页的逐秒刷新', () => {
    assert.deepEqual(plain(widgets.timer(null)), { minutes: 25, left: 1500, until: 0 });
    const value = { minutes: 5, until: 300100, left: 300 };
    assert.equal(widgets.timer(value, 190200).left, 110);
    assert.deepEqual(plain(widgets.timer(value, 391100)), { minutes: 5, left: 0, until: 0 });
    assert.equal(widgets.timer({ minutes: 15, left: 37, until: 0 }, 400000).left, 37);
    assert.equal(widgets.timer({ minutes: 5000, left: -1, until: -4 }).left, 0);
});

test('线路概览按地址去重，只统计缓存状态，计入可达但响应不透明的地址', () => {
    const statuses = [null, { online: true, ms: 38 }, { online: false, ms: 0 }, { online: null, ms: 6 }];
    const calls = [];
    const result = widgets.routeSummary([0, 1, 1, 2, 3, 3], i => { calls.push(i); return statuses[i]; });
    assert.deepEqual(calls, [0, 1, 2, 3]);
    assert.deepEqual(plain(result), { online: 2, offline: 1, unknown: 1, fastest: 6 });
});

test('整理空位只收拢可见组件，保留尺寸、隐藏位置和原始对象', () => {
    const source = layout.template('12x6', 'work');
    source.rects.tasks.y = 11;
    source.rects.notes.y = 18;
    const keys = ['tasks', 'notes', 'focus'];
    const before = plain(source);
    const rects = layout.compact(source, [...keys, 'tasks', 'unknown']);
    assert.deepEqual(plain(source), before);
    check({ ...source, rects }, keys);
    assert.equal(rects.notes.y, 0);
    assert.equal(rects.tasks.x, 0);
    assert.equal(rects.tasks.h, 4);
    assert.deepEqual(plain(rects.clock), before.rects.clock);
});

test('所有网格和模板整理后不会增加总高度，空桌面也能执行', () => {
    for (const grid of layout.grids) for (const name of samples) {
        const source = layout.template(grid, name);
        const keys = shown(source, false);
        const bottom = (r) => Math.max(...keys.map(k => r[k].y + r[k].h));
        const rects = layout.compact(source, keys);
        assert.ok(bottom(rects) <= bottom(source.rects));
        check({ ...source, rects }, keys);
        assert.deepEqual(plain(layout.compact(source, [])), plain(source.rects));
    }
});

test('固定组件阻止直接移动和碰撞，整理会绕开它并保留隐藏位置', () => {
    const page = layout.normalize({ ...layout.template('12x6'), pinned: ['date', 'date', 'constructor', 'notes'] });
    assert.deepEqual(plain(page.pinned), ['date']);
    const keys = shown(page, false);
    const before = plain(page.rects);
    const invalid = layout.arrange(page, keys, 'clock', { x: 0, y: 0, w: 7, h: 4 });
    assert.deepEqual(plain(invalid), before);
    assert.deepEqual(plain(layout.arrange(page, keys, 'date', page.rects.weather)), before);
    page.rects.date.y = 10;
    const tidy = layout.compact(page, keys);
    assert.equal(tidy.date.y, 10);
    check({ ...page, rects: tidy }, keys);
    const free = layout.arrange(page, ['clock'], 'clock', page.rects.date);
    assert.equal(free.clock.y, 10);
});

test('固定的布局可正常导入，切换规格后修复冲突并保留固定状态', () => {
    const page = layout.normalize({ ...layout.template('12x6', 'work'), pinned: ['search', 'tasks'] });
    const keys = shown(page, false);
    page.rects.tasks = { ...page.rects.search };
    page.rects = layout.arrange(page, keys);
    check(page, keys);
    for (const grid of layout.grids) {
        const changed = layout.changeGrid(page, grid, keys, false);
        check(changed, keys);
        assert.deepEqual(plain(changed.pinned), ['search', 'tasks']);
    }
});

test('精调四个维度只改变一格，遇边界和固定状态时维持原值', () => {
    const page = layout.normalize({ enabled: true });
    for (const property of ['x', 'y', 'w', 'h']) {
        const plus = layout.step(page, 'clock', property, 1);
        assert.deepEqual(plain(plus), { ...page.rects.clock, [property]: page.rects.clock[property] + 1 });
        const back = layout.step({ ...page, rects: { clock: plus } }, 'clock', property, -1);
        assert.ok(layout.sameBox(back, page.rects.clock));
    }
    for (const [key, prop, sign] of [['clock', 'x', -1], ['clock', 'y', -1], ['grid', 'w', 1], ['grid', 'invalid', 1], ['weather', 'h', 99]]) {
        assert.ok(layout.sameBox(layout.step(page, key, prop, sign), page.rects[key]));
    }
    const locked = { ...page, pinned: ['clock'] };
    assert.ok(layout.sameBox(layout.step(locked, 'clock', 'w', 1), page.rects.clock));
});

test('网格吸附在正负半格附近有回差，连续跨格和异常尺寸均稳定', () => {
    let x = 0;
    const actual = [52, 56, 51, 47, 44, -56, -51, -47, -44, 400, -237]
        .map(offset => (x = layout.snap(offset, 100, x)));
    assert.deepEqual(actual, [0, 1, 1, 1, 0, -1, -1, -1, 0, 4, -2]);
    assert.equal(layout.snap(15, 0, 3), 3);
    assert.equal(layout.snap(NaN, 12, -1), -1);
    assert.equal(layout.snap(7, 12), 0);
    assert.equal(layout.snap(-8, 12), -1);
});

test('九种材质可随布局保存，统一外观只更新可见卡片的底色、玻璃浓度与圆角', () => {
    assert.equal(layout.surfaces.length, 9);
    for (const surface of layout.surfaces) {
        const page = layout.normalize({ looks: {
            clock: { surface, strength: 'soft', round: 32, scale: 70 },
            date: { scale: 110, align: 'end', detail: false }
        } });
        const next = layout.matchSurfaces(page, 'clock', ['clock', 'date', '__proto__']);
        assert.deepEqual(plain(next.date), { surface, strength: 'soft', round: 32, scale: 110, align: 'end', detail: false });
        assert.equal(next.search.surface, 'clear');
        assert.equal(page.looks.date.surface, 'glass');
        assert.deepEqual(plain(layout.normalize({ looks: next }).looks.date), plain(next.date));
    }
    assert.ok(!layout.normalize({ looks: { date: { strength: 'url(...)' } } }).looks.date.strength);
});

test('收藏可原位改名与更新，防止重复名称、递归嵌套和覆盖其他条目', () => {
    let page = layout.normalize(layout.template('12x6', 'work'));
    for (let i = 0; i < 4; i++) page = layout.reviseSaved(page, i, '  示例' + i, true);
    assert.equal(page.saved[0].name, '示例0');
    assert.equal(layout.reviseSaved(page, 4, '满额', true), null);
    assert.equal(layout.reviseSaved(page, 1, '示例2', false), null);
    assert.equal(layout.reviseSaved(page, 0, '  ', false), null);
    const before = plain(page.saved);
    page.gap = 'wide';
    const renamed = layout.reviseSaved(page, 1, '阅读', false);
    assert.equal(renamed.saved[1].layout.gap, 'normal');
    const updated = layout.reviseSaved(renamed, 1, '阅读', true);
    assert.equal(updated.saved[1].layout.gap, 'wide');
    assert.ok(!('saved' in updated.saved[1].layout));
    assert.deepEqual(plain(updated.saved[2]), before[2]);
    assert.deepEqual(plain(page.saved), before);
});

test('布局迁移只携带位置与外观，跳过收藏、链接、私有内容和未知字段', () => {
    const page = layout.normalize(layout.template('12x6', 'work'));
    page.pinned = ['focus'];
    page.looks.tasks.surface = 'pine';
    page.notes = 'private';
    page.saved = [{ name: 'private', layout: page }];
    page.links = [{ url: 'private' }];
    page.looks.clock.unknown = 'private';
    const file = layout.pack(page);
    assert.ok(!JSON.stringify(file).includes('private'));
    assert.deepEqual(plain(layout.unpack(plain(file))), plain(file.layout));
    const phone = layout.unpack(file, true);
    assert.equal(phone.grid, '4x6');
    assert.deepEqual(plain(phone.pinned), ['focus']);
    assert.equal(phone.looks.tasks.surface, 'pine');
    check(phone, shown(phone, false));
});

test('导入布局拒绝其他配置、空数据、破损几何和未来版本，过滤未知外观', () => {
    const file = layout.pack(layout.template('8x6', 'today'));
    for (const raw of [null, {}, { ...file, version: 2 }, { ...file, format: 'unrelated' },
        { ...file, layout: { rects: {}, extras: [], grid: '8x6' } }]) assert.equal(layout.unpack(raw), null);
    file.layout.looks.calendar.surface = 'url(https://example.org)';
    file.layout.extras.push('constructor');
    const restored = layout.unpack(file);
    assert.equal(restored.looks.calendar.surface, 'glass');
    assert.ok(!restored.extras.includes('constructor'));
    delete file.layout.rects.countdown.x;
    assert.equal(layout.unpack(file), null);
});

test('桌面总览按位置排序并折叠空白行，仍能定位远端和固定的组件', () => {
    const page = layout.normalize({ enabled: true, extras: ['notes'], pinned: ['notes'] });
    page.rects.notes = { x: 0, y: 120, w: 4, h: 8 };
    const entries = layout.overview(page, ['notes', 'clock', 'clock', 'invalid', 'grid']);
    assert.deepEqual(plain(entries.map(it => it.key)), ['clock', 'grid', 'notes']);
    assert.equal(entries[2].actual.y, 120);
    assert.equal(entries[2].map.y, 2);
    for (const name of samples) for (const grid of layout.grids) {
        const source = layout.template(grid, name);
        const items = layout.overview(source, shown(source, false));
        for (const [i, item] of items.entries()) {
            assert.ok(item.map.h > 0 && item.map.y >= 0);
            assert.ok(items.slice(0, i).every(prior => !layout.intersects(prior.map, item.map)));
        }
    }
    assert.equal(layout.overview(page, []).length, 0);
});

test('文件与文本走同一个解析入口，容忍 BOM 和首尾空白，拒绝截断或超长内容', () => {
    const json = JSON.stringify(layout.pack(layout.template('12x6', 'today')));
    assert.equal(layout.parseTransfer('\uFEFF \n' + json + '\r\n').grid, '12x6');
    assert.equal(layout.parseTransfer(json, true).grid, '4x6');
    assert.equal(layout.parseTransfer(' '.repeat(131072) + json), null);
    for (const value of [undefined, '', 'null', json.slice(0, -2), '<b>hello</b>']) assert.equal(layout.parseTransfer(value), null);
});

test('带固定项的宽屏自定义桌面导入手机时，搜索保留首屏，服务按原坐标顺序向下排', () => {
    for (const showTitle of [false, true]) {
        const page = layout.normalize(layout.template('12x6', 'overview', showTitle), false, showTitle);
        page.rects.clock.w = 5;
        page.pinned = ['clock', 'world'];
        page.looks.clock.surface = 'pine';
        const file = layout.pack(page, showTitle);
        const actual = layout.unpack(file, true, showTitle);
        const { search, grid, clock, network, world, tools } = actual.rects;
        assert.deepEqual(plain(actual.pinned), ['clock', 'world']);
        assert.ok(search.y + search.h <= grid.y && grid.y <= 4);
        assert.ok(grid.y + grid.h <= network.y && network.y < tools.y && tools.y < world.y);
        assert.equal(clock.w, 4);
        assert.equal(actual.looks.clock.surface, 'pine');
        assert.equal(actual.grid, '4x6');
        check(actual, shown(actual, showTitle));
        assert.deepEqual(plain(layout.unpack(layout.pack(actual, showTitle), true, showTitle)), plain(actual));
        assert.equal(file.layout.grid, '12x6');
    }
});

test('所有模板与全部扩展组件可从宽屏迁移到手机，日期和搜索均在前四行', () => {
    for (const grid of ['6x4', '8x6', '12x6']) for (const name of samples) {
        const original = layout.template(grid, name);
        original.extras = [...layout.extras];
        const actual = layout.unpack(layout.pack(original), true);
        check(actual, shown(actual, false));
        for (const key of ['date', 'clock', 'weather', 'search']) {
            const rect = actual.rects[key];
            assert.ok(rect.y + rect.h <= 4);
        }
        assert.equal(actual.extras.length, 9);
    }
});
