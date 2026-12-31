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
      addEventListener() {}, querySelector() { return null; }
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
    setSettingsBatch: patch => {
      for (const [key, value] of Object.entries(patch)) settings.set(key, value);
      return true;
    },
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

const model = (ID, serviceId) => ({ ID, name: 'Model', kind: 'ai', model: 'sample', serviceId });

test('撞号后模型引用和排序随本机服务迁移，远端与外部引用不变', () => {
  const local = {
    links: [model(2, '1'), entry(1, '本机'), model(3, 1), model(4, 'catalog:1')],
    settings: { customTileOrder: { Tools: [2, '1', 4] } }
  };
  const remote = { links: [entry(1, '其他设备'), model(2, '1')], settings: { customTileOrder: { Work: [1] } } };
  const snapshot = structuredClone([local, remote]);
  const merged = merge(config([]), local, remote);
  const service = merged.links.find(link => link.name === '本机');
  const byId = id => merged.links.find(link => link.ID === id);
  assert.equal(merged.links.length, 6);
  assert.equal(byId(2).serviceId, '1');
  assert.equal(byId(3).serviceId, service.ID);
  assert.equal(byId(4).serviceId, 'catalog:1');
  const [first, second] = merged.settings.customTileOrder.Tools;
  assert.equal(byId(first).serviceId, String(service.ID));
  assert.equal(second, String(service.ID));
  assert.deepEqual(merged.settings.customTileOrder.Work, [1]);
  assert.deepEqual([local, remote], snapshot);
});

test('两个设备编辑不同组的图标和顺序可合并，同一组的冲突仍需确认', () => {
  const before = { links: [], settings: { customCategoryIcons: { A: 'a', B: 'b' }, customTileOrder: { A: [1], B: [2] } } };
  const ours = structuredClone(before), theirs = structuredClone(before);
  delete ours.settings.customCategoryIcons.A;
  ours.settings.customTileOrder.A = [3, 1];
  theirs.settings.customCategoryIcons.B = 'c';
  theirs.settings.customTileOrder.B = [4, 2];
  assert.deepEqual(merge(before, ours, theirs).settings, {
    customCategoryIcons: { B: 'c' }, customTileOrder: { A: [3, 1], B: [4, 2] }
  });
  theirs.settings.customTileOrder.A = [1, 5];
  assert.throws(() => merge(before, ours, theirs), /其他设备修改/);
});

test('相同的新建记录只保留一份，重新分配不复用刚移除的服务 ID', () => {
  const shared = entry(2, '共同创建');
  const merged = merge(config([entry(3, '移除')]),
    config([entry(1, '本机'), shared]), config([entry(1, '远端'), shared]));
  assert.deepEqual(merged.links.map(link => link.ID), [1, 2, 4]);
});

test('保存时发生撞号，等待响应期间的再次改名和新增条目仍指向正确的服务', async () => {
  const { context, settings, requests } = draftFixture();
  const base = settings.get('navigationServerBase');
  const local = entry(3, '本机服务');
  const remote = { ...config([...base.links, entry(3, '其他服务')]), revision: 'r2' };
  await context.loadNavigationSource();
  context.links = [...base.links, local];
  settings.set('recentLinks', { 3: 15 });
  settings.set('linkVisitCounts', { 3: 19 });
  settings.set('lastUsedLinkUrls', { 3: local.url });
  settings.set('linkDefaultUrls', { 3: local.url, 'catalog:3': 'ext' });
  const writes = [];
  context.fetch = async (_path, options) => {
    if (options.method !== 'PUT') return { ok: true, json: async () => remote };
    writes.push({ revision: options.headers['If-Match'], ...JSON.parse(options.body) });
    if (writes.length === 1) return { ok: false, status: 409 };
    if (writes.length === 2) {
      context.links = [...base.links, { ...local, name: '已改名' }, model(4, 3)];
      settings.set('recentLinks', { 3: 15, 4: 25 });
      settings.set('customTileOrder', { A: [4, 3] });
      context.markNavigationDirty();
    }
    return { ok: true, json: async () => ({ revision: writes.length === 2 ? 'r3' : 'r4' }) };
  };
  await context.flushNavigationChanges();
  assert.equal(settings.get('navigationServerBase').revision, 'r3');
  assert.equal(settings.get('navigationDirty'), true);
  const mappedService = writes[1].links.find(entry => entry.name === '本机服务').ID;
  const pending = context.links.find(entry => entry.name === 'Model');
  assert.equal(pending.serviceId, mappedService);
  assert.notEqual(pending.ID, mappedService);
  assert.deepEqual({ ...settings.get('recentLinks') }, { [mappedService]: 15, [pending.ID]: 25 });
  assert.deepEqual({ ...settings.get('linkVisitCounts') }, { [mappedService]: 19 });
  assert.deepEqual({ ...settings.get('lastUsedLinkUrls') }, { [mappedService]: local.url });
  assert.deepEqual({ ...settings.get('linkDefaultUrls') }, { [mappedService]: local.url, 'catalog:3': 'ext' });
  await context.flushNavigationChanges();
  assert.deepEqual(writes.map(write => write.revision), ['r1', 'r2', 'r3']);
  assert.deepEqual(writes[2].settings.customTileOrder.A, [pending.ID, mappedService]);
  assert.equal(writes[2].links.find(link => link.ID === 3).name, '其他服务');
  assert.equal(writes[2].links.find(link => link.ID === mappedService).name, '已改名');
  assert.equal(writes[2].links.length, 5);
  assert.equal(settings.get('navigationDirty'), false);
  assert.equal(requests.length, 1);
});

test('服务端确认后本机写入失败，不发布半份配置或重复提交同一草稿', async () => {
  const { context, settings, requests } = draftFixture();
  await context.loadNavigationSource();
  const oldDraft = settings.get('navigationLinks');
  context.setSettingsBatch = () => false;
  await context.flushNavigationChanges();
  assert.equal(settings.get('navigationDirty'), true);
  assert.equal(settings.get('navigationLinks'), oldDraft);
  assert.equal(settings.get('navigationServerBase').revision, 'r1');
  assert.equal(context.document.getElementById('server-sync-status').dataset.state, 'error');
  const count = requests.length;
  context.setSettingsBatch = patch => {
    for (const [key, value] of Object.entries(patch)) settings.set(key, value);
    return true;
  };
  await context.flushNavigationChanges();
  assert.equal(requests.length, count);
  assert.equal(settings.get('navigationServerBase').revision, 'r3');
  assert.equal(settings.get('navigationDirty'), false);
});

test('撞号后响应丢失，重新读取已写入的快照，不再生成第二份本机服务', async () => {
  const { context, settings } = draftFixture();
  const before = settings.get('navigationServerBase');
  let server = { ...config([...before.links, entry(3, '其他设备')]), revision: 'r2' };
  await context.loadNavigationSource();
  context.links = [...before.links, entry(3, '本机'), model(4, 3)];
  let writes = 0;
  context.fetch = async (_, options) => {
    if (options.method !== 'PUT') return { ok: true, json: async () => structuredClone(server) };
    if (options.headers['If-Match'] !== server.revision) return { ok: false, status: 409 };
    server = { ...JSON.parse(options.body), revision: 'r' + (3 + writes++) };
    if (writes === 1) throw new Error('连接中断');
    return { ok: true, json: async () => ({ revision: server.revision }) };
  };
  await context.flushNavigationChanges();
  assert.equal(settings.get('navigationDirty'), true);
  await context.flushNavigationChanges();
  assert.equal(writes, 1);
  assert.equal(server.links.length, 5);
  assert.equal(settings.get('navigationDirty'), false);
  assert.equal(context.links.find(item => item.name === 'Model').serviceId,
    server.links.find(item => item.name === '本机').ID);
});

test('强制读取服务器前先保留草稿，写入失败保留原状态和可操作的错误', async () => {
  const { context, settings } = draftFixture();
  await context.loadNavigationSource();
  context.confirm = () => true;
  const save = context.setSettingsBatch;
  context.setSettingsBatch = () => false;
  await context.refreshNavigationFromServer(true);
  assert.equal(context.links[0].name, '本机改名');
  assert.equal(settings.get('navigationDirty'), true);
  assert.match(context.document.getElementById('server-sync-status').textContent, /空间/);
  context.setSettingsBatch = save;
  await context.refreshNavigationFromServer(true);
  assert.equal(settings.get('navigationRecovery').links[0].name, '本机改名');
  assert.equal(settings.get('navigationServerBase').revision, 'r2');
  assert.equal(context.document.getElementById('server-recover').hidden, false);
  assert.equal(settings.get('navigationDirty'), false);
});
