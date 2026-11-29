// scripts/test/link-open-mode.test.mjs — 链接打开方式（新标签页 / 当前页面）
// 覆盖：设置读取归一化、target/rel 派生、openSafeUrl 的两条打开路径。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDataLayer } from './data-harness.mjs';

test('getLinkOpenMode：默认新标签页，只有 current 才切换，非法值回退', () => {
    const { api } = loadDataLayer();
    assert.equal(api.getLinkOpenMode(), 'new-tab');
    api.setSetting('linkOpenMode', 'current');
    assert.equal(api.getLinkOpenMode(), 'current');
    api.setSetting('linkOpenMode', 'nonsense');
    assert.equal(api.getLinkOpenMode(), 'new-tab');
});

test('linkTargetAttr / linkRelAttr：与打开方式一致，当前页面不带 rel', () => {
    const { api } = loadDataLayer();
    assert.equal(api.linkTargetAttr(), '_blank');
    assert.equal(api.linkRelAttr(), 'noopener noreferrer');
    api.setSetting('linkOpenMode', 'current');
    assert.equal(api.linkTargetAttr(), '_self');
    assert.equal(api.linkRelAttr(), '');
});

test('openSafeUrl：新标签页走 window.open，当前页面走 location.assign', () => {
    const { api } = loadDataLayer();
    const opened = [];
    const assigned = [];
    api.open = (url, target) => opened.push([url, target]);
    api.location.assign = url => assigned.push(url);

    api.openSafeUrl('https://example.com/a');
    assert.deepEqual(opened, [['https://example.com/a', '_blank']]);
    assert.deepEqual(assigned, []);

    api.setSetting('linkOpenMode', 'current');
    api.openSafeUrl('https://example.com/b');
    assert.deepEqual(assigned, ['https://example.com/b']);
    assert.equal(opened.length, 1, '当前页面模式不应再开新标签');
});

test('openSafeUrl：非法地址不跳转也不新开', () => {
    const { api } = loadDataLayer();
    const opened = [];
    const messages = [];
    api.open = (...args) => opened.push(args);
    api.location.assign = () => { throw new Error('不应导航'); };
    api.showMessage = message => messages.push(message);
    api.openSafeUrl('javascript:alert(1)');
    assert.equal(opened.length, 0);
    assert.equal(messages.length, 1);
});
