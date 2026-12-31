// scripts/test/storage-quota.test.mjs — 存储配额与探测缓存拆分
// 覆盖：探测缓存独立 key、超量裁剪、配额失败时自动清理可重建缓存后重试、提示节流。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDataLayer } from './data-harness.mjs';

function quotaError() {
    const error = new Error('quota exceeded');
    error.name = 'QuotaExceededError';
    return error;
}

test('探测缓存写入独立 key，不再塞进 lnp:settings', () => {
    const { api, store } = loadDataLayer();
    api.setLinkStatus('http://10.0.0.142:9999', { online: false, ms: null });
    api.flushLinkStatusCache();
    const cache = JSON.parse(store.get('lnp:linkStatusCache'));
    assert.ok(cache['http://10.0.0.142:9999'], '应写入独立缓存 key');
    const settings = JSON.parse(store.get('lnp:settings') || '{}');
    assert.equal('linkStatusCache' in settings, false, '设置包里不应再有探测缓存');
});

test('探测缓存超过 400 条时只保留最近的部分', () => {
    const { api, store } = loadDataLayer();
    for (let i = 0; i < 450; i += 1) {
        api.setLinkStatus(`http://10.0.0.${i}`, { online: true, ms: i });
    }
    api.flushLinkStatusCache();
    const cache = JSON.parse(store.get('lnp:linkStatusCache'));
    assert.ok(Object.keys(cache).length <= 400, '缓存条数应被裁剪');
});

test('配额失败时先清可重建缓存再重试，用户数据保留', () => {
    const { api, sandbox, store } = loadDataLayer();
    const realSet = sandbox.localStorage.setItem.bind(sandbox.localStorage);
    let firstTry = true;
    sandbox.localStorage.setItem = (key, value) => {
        if (key === 'lnp:settings' && firstTry) {
            firstTry = false;
            throw quotaError();
        }
        realSet(key, value);
    };
    const ok = api.setAllSettings({
        linkStatusCache: { 'http://x': { ms: 1 } },
        weatherCache: { shanghai: {} },
        customCategories: ['监控']
    });
    assert.equal(ok, true, '清理缓存后应重试成功');
    const saved = JSON.parse(store.get('lnp:settings'));
    assert.equal('linkStatusCache' in saved, false);
    assert.equal('weatherCache' in saved, false);
    assert.deepEqual(saved.customCategories, ['监控'], '用户数据不能被清掉');
});

test('两次都失败时返回 false，且提示做了节流', () => {
    const { api, sandbox } = loadDataLayer();
    let notices = 0;
    sandbox.showMessage = () => { notices += 1; };
    sandbox.localStorage.setItem = () => { throw quotaError(); };
    assert.equal(api.setAllSettings({ customCategories: [] }), false);
    assert.equal(api.setAllSettings({ customCategories: ['a'] }), false);
    assert.equal(notices, 1, '30 秒内只提示一次');
});

test('批量更新只写一次，保留其他标签页的偏好，失败时缓存和磁盘均保留旧值', () => {
    const { api, sandbox, store } = loadDataLayer();
    api.setSetting('serverSyncedRevision', 'r1');
    const key = 'lnp:settings';
    store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)), theme: 'classic' }));
    let writes = 0;
    sandbox.localStorage.setItem = (key, value) => { writes++; store.set(key, value); };
    assert.equal(api.setSettingsBatch({ serverSyncedRevision: 'r2', customCategories: ['A'] }), true);
    assert.equal(writes, 1);
    assert.equal(api.getSetting('theme'), 'classic');
    const before = store.get(key);
    sandbox.localStorage.setItem = () => { throw quotaError(); };
    assert.equal(api.setSettingsBatch({ serverSyncedRevision: 'r3', customCategories: ['B'] }), false);
    assert.equal(store.get(key), before);
    assert.equal(api.getSetting('serverSyncedRevision'), 'r2');
    assert.deepEqual(api.getSetting('customCategories'), ['A']);
});
