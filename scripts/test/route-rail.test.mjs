// 链路竖栏按延迟排序（v1.60）：延迟最低在最上面，未测到的次之，离线垫底。
// home-render.js 是浏览器脚本，用 vm 加载后直接调用内部纯函数。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function loadHomeRender() {
  const listeners = {};
  const document = {
    addEventListener(name, callback) { (listeners[name] ||= []).push(callback); },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: { dataset: {}, style: { setProperty() {} } },
    body: { classList: { add() {}, remove() {}, contains: () => false }, dataset: {} }
  };
  const context = vm.createContext({
    document,
    addEventListener() {},
    matchMedia: () => ({ matches: true }),
    getSetting: (_key, fallback) => fallback,
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: callback => setTimeout(callback, 0)
  });
  context.window = context;
  vm.runInContext(readFileSync(new URL('../../HTML/js/home-render.js', import.meta.url), 'utf8'), context);
  return { context };
}

test('延迟最低的线路排最上面，未测到的次之，离线垫底', () => {
  const { context } = loadHomeRender();
  const urls = [
    { address: 'http://a', label: '' },
    { address: 'http://b', label: '' },
    { address: 'http://c', label: '' },
    { address: 'http://d', label: '' }
  ];
  const lookup = address => ({
    'http://a': { online: true, ms: 80 },
    'http://b': { online: true, ms: 23 },
    'http://c': { online: false },
    'http://d': { online: true }
  })[address];
  const sorted = Array.from(vm.runInContext('sortRouteUrlsByLatency', context)(urls, lookup));
  assert.deepEqual(sorted.map(url => url.address), ['http://b', 'http://a', 'http://d', 'http://c']);
});

test('全部未探测时保持配置顺序（稳定排序）', () => {
  const { context } = loadHomeRender();
  const urls = [{ address: 'http://x' }, { address: 'http://y' }, { address: 'http://z' }];
  const sorted = Array.from(vm.runInContext('sortRouteUrlsByLatency', context)(urls, () => undefined));
  assert.deepEqual(sorted.map(url => url.address), ['http://x', 'http://y', 'http://z']);
});

test('离线线路不会插队到未探测线路之前', () => {
  const { context } = loadHomeRender();
  const urls = [{ address: 'http://down' }, { address: 'http://fresh' }];
  const lookup = address => address.endsWith('down') ? { online: false, ms: null } : { online: null, ms: 55 };
  const sorted = Array.from(vm.runInContext('sortRouteUrlsByLatency', context)(urls, lookup));
  assert.deepEqual(sorted.map(url => url.address), ['http://fresh', 'http://down']);
});
