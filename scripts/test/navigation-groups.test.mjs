// scripts/test/navigation-groups.test.mjs — 快捷方式分组
// 覆盖：空分类归组、名称/数量/手动序排序、组内 customTileOrder 优先
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function groupsFixture(settings = {}) {
    const context = vm.createContext({
        console,
        getSetting(name, fallback) {
            return Object.prototype.hasOwnProperty.call(settings, name) ? settings[name] : fallback;
        },
        setSetting(name, value) { settings[name] = value; },
        getCustomCategoryIcons: () => ({}),
        categoryIconFor: () => 'ri-folder-2-line',
        document: { addEventListener() {}, querySelectorAll: () => [] },
        addEventListener() {},
        innerWidth: 1440,
        innerHeight: 900
    });
    context.window = context;
    vm.runInContext(readFileSync(new URL('../../HTML/js/home-render.js', import.meta.url), 'utf8'), context);
    return context;
}

test('groupNavigationItems：按分类归组，空分类落到「未分类」', () => {
    const api = groupsFixture();
    const groups = api.groupNavigationItems([
        { ID: 1, name: 'B', category: '媒体' },
        { ID: 2, name: 'A', category: '   ' },
        { ID: 3, name: 'C', category: '媒体' },
        { ID: 4, name: 'D' }
    ]);
    assert.deepEqual([...groups.keys()], ['媒体', '未分类']);
    assert.equal(groups.get('媒体').length, 2);
    assert.equal(groups.get('未分类').length, 2);
});

test('sortNavGroups：默认按名称（中文拼音）排序', () => {
    const api = groupsFixture({ groupSortMode: 'name' });
    const sorted = api.sortNavGroups(new Map([
        ['云服务', [1]],
        ['安全', [1]],
        ['媒体', [1]]
    ]));
    assert.deepEqual(Array.from(sorted, ([name]) => name), ['安全', '媒体', '云服务']);
});

test('sortNavGroups：按数量排序时条目多的在前', () => {
    const api = groupsFixture({ groupSortMode: 'count' });
    const sorted = api.sortNavGroups(new Map([
        ['A', [1]],
        ['B', [1, 2, 3]],
        ['C', [1, 2]]
    ]));
    assert.deepEqual(Array.from(sorted, ([name]) => name), ['B', 'C', 'A']);
});

test('sortNavGroups：手动序优先，未记录的分组按名称附后', () => {
    const api = groupsFixture({ groupSortMode: 'custom', customCategoryOrder: ['云服务', '安全'] });
    const sorted = api.sortNavGroups(new Map([
        ['安全', [1]],
        ['媒体', [1]],
        ['云服务', [1]]
    ]));
    assert.deepEqual(Array.from(sorted, ([name]) => name), ['云服务', '安全', '媒体']);
});

test('sortNavCategoryItems：customTileOrder 优先，否则按名称', () => {
    const api = groupsFixture({ customTileOrder: { 媒体: [3, 1] } });
    const ordered = api.sortNavCategoryItems('媒体', [
        { ID: 1, name: 'A' },
        { ID: 2, name: 'B' },
        { ID: 3, name: 'C' }
    ]);
    assert.deepEqual(Array.from(ordered, item => item.ID), [3, 1, 2]);

    const byName = api.sortNavCategoryItems('其他', [
        { ID: 1, name: 'C' },
        { ID: 2, name: 'A' },
        { ID: 3, name: 'B' }
    ]);
    assert.deepEqual(Array.from(byName, item => item.ID), [2, 3, 1]);
});
