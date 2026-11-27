// 端口服务子视图：视图标签与类型识别
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function fixture() {
  const tabs = { hidden: true, innerHTML: '', querySelectorAll: () => [] };
  const document = {
    addEventListener() {},
    getElementById: id => id === 'view-tabs' ? tabs : null,
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: { dataset: {}, style: { setProperty() {} } },
    body: { classList: { add() {}, remove() {}, contains: () => false }, dataset: {} }
  };
  const context = vm.createContext({
    document, addEventListener() {}, matchMedia: () => ({ matches: true }),
    getSetting: (_key, fallback) => fallback,
    setTimeout, clearTimeout, setInterval, clearInterval,
    requestAnimationFrame: callback => setTimeout(callback, 0)
  });
  context.window = context;
  vm.runInContext(readFileSync(new URL('../../HTML/js/home-render.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../../HTML/js/navigation.js', import.meta.url), 'utf8'), context);
  return { context, tabs };
}

test('视图标签栏新增「端口服务」视图', () => {
  const { context, tabs } = fixture();
  vm.runInContext('renderViewTabs()', context);
  assert.equal(tabs.hidden, false);
  assert.match(tabs.innerHTML, /data-kind="service"/);
  assert.match(tabs.innerHTML, /端口服务/);
});

test('kind=service 的条目被识别为端口服务类型', () => {
  const { context } = fixture();
  const kind = vm.runInContext('getNavigationItemKind({kind:"service", port:3306})', context);
  assert.equal(kind, 'service');
});
