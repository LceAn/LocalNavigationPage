import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../../HTML/js/server-sync.js', import.meta.url), 'utf8');
const merge = new Function('window', 'document', source + '\nreturn mergeNavigationConfig;')({}, { addEventListener() {} });
const entry = (ID, name) => ({ ID, name, url: 'https://example.com/' + ID });
const config = links => ({ links, settings: {} });

test('自动保存合并不同设备修改的不同链接', () => {
  const base = config([entry(1, 'A'), entry(2, 'B')]);
  const local = config([entry(1, '本机 A'), entry(2, 'B')]);
  const remote = config([entry(1, 'A'), entry(2, '远程 B')]);
  assert.deepEqual(merge(base, local, remote).links.map(item => item.name), ['本机 A', '远程 B']);
});
test('同时新增发生 ID 冲突时保留两条链接', () => {
  const result = merge(config([]), config([entry(1, '本机')]), config([entry(1, '远程')]));
  assert.equal(result.links.length, 2);
  assert.equal(new Set(result.links.map(item => item.ID)).size, 2);
});
test('同一链接不同字段的修改可以合并', () => {
  const base = config([entry(1, 'A')]);
  const local = config([{ ...base.links[0], name: '本机名称' }]);
  const remote = config([{ ...base.links[0], category: 'AI' }]);
  assert.deepEqual(merge(base, local, remote).links[0], { ...local.links[0], category: 'AI' });
});
test('同一字段并发修改保留冲突并要求合并', () => {
  assert.throws(() => merge(config([entry(1, 'A')]), config([entry(1, '本机')]), config([entry(1, '远程')])), /其他设备修改/);
});
test('删除与远程编辑冲突时保留服务器数据', () => {
  assert.throws(() => merge(config([entry(1, 'A')]), config([]), config([entry(1, '远程')])), /删除操作已保留为草稿/);
  assert.throws(() => merge(config([entry(1, 'A')]), config([entry(1, '本机')]), config([])), /已被其他设备删除/);
});
test('正常删除与新增保留远程新增项', () => {
  const result = merge(config([entry(1, 'A')]), config([entry(2, '本机新建')]), config([entry(1, 'A'), entry(3, '远程新建')]));
  assert.deepEqual(result.links.map(item => item.ID), [3, 2]);
});
test('共享分类的修改保留其他设备新增的设置', () => {
  const result = merge({ ...config([]), settings: { customCategories: [] } }, { ...config([]), settings: { customCategories: ['AI'] } }, { ...config([]), settings: { customCategories: [], customCategoryIcons: { AI: 'ri-robot-line' } } });
  assert.deepEqual(result.settings, { customCategories: ['AI'], customCategoryIcons: { AI: 'ri-robot-line' } });
});

function draftFixture({ offline = false } = {}) {
  const base = { ...config([entry(1, '原名称'), entry(2, '原分组')]), revision: 'r1' };
  const draft = [entry(1, '本机改名'), base.links[1]];
  const remote = { ...config([base.links[0], entry(2, '远端改名')]), revision: 'r2' };
  const settings = new Map([
    ['navigationLinks', { links: draft }],
    ['navigationServerBase', base],
    ['navigationDirty', true]
  ]);
  const requests = [];
  const response = data => ({ ok: true, json: async () => data });
  const elements = new Map();
  const context = vm.createContext({
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { dataset: {} });
        return elements.get(id);
      },
      addEventListener() {}
    },
    AbortSignal, Event,
    fetch: async (path, options) => {
      requests.push({ path, options });
      if (offline) throw new Error('离线');
      if (path === 'api/config' && options.method !== 'PUT') return response(remote);
      if (path === 'data/links.json') return response(config([]));
      if (options.headers['If-Match'] === 'r1') return { ok: false, status: 409 };
      return response({ revision: 'r3' });
    },
    setTimeout() {},
    clearTimeout() {},
    getSetting: (key, fallback) => settings.get(key) ?? fallback,
    setSetting: (key, value) => settings.set(key, value),
    getDefaultNetworkEnvironments: () => [],
    loadStoredLinks: () => draft,
    LINKS_STORAGE_KEY: 'navigationLinks',
    fallbackLinks: [],
    links: [],
    normalizeLinks: links => links,
    renderLinksByCategory() {},
    renderRecentLinks() {},
    renderLinksInSettingsIfVisible() {},
    restartStatusMonitor() {},
    dispatchEvent() {}
  });
  context.window = context;
  vm.runInContext(source, context);
  return { context, settings, requests, connect: () => { offline = false; } };
}

async function verifyDraftRecovery(offline) {
  const { context, settings, requests, connect } = draftFixture({ offline });
  await context.flushNavigationChanges();
  assert.equal(requests.length, 0);
  await context.loadNavigationSource();
  if (offline) context.links = context.loadStoredLinks();
  assert.equal(context.links[0]?.name, '本机改名');
  connect();
  await context.flushNavigationChanges();
  const writes = requests.filter(request => request.options.method === 'PUT');
  assert.deepEqual(writes.map(request => request.options.headers['If-Match']), ['r1', 'r2']);
  assert.deepEqual(JSON.parse(writes[1].options.body).links.map(item => item.name), ['本机改名', '远端改名']);
  assert.equal(settings.get('navigationServerBase').revision, 'r3');
  assert.equal(settings.get('navigationDirty'), false);
}

test('带草稿刷新时显示本机修改并恢复自动保存', () => verifyDraftRecovery(false));
test('带草稿离线打开后重连仍能合并保存', () => verifyDraftRecovery(true));
