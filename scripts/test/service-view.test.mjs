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

test('标签统计更新独立于线路选择，重复渲染保持当前焦点和滚动', () => {
  const { context, tabs } = fixture();
  const device = {};
  const find = context.document.getElementById;
  context.document.getElementById = id => id === 'navigation-devices' ? device : find(id);
  context.getVisibleViewTabItems = () => [
    {id:'all',kind:'',label:'全部'},
    {id:'ai',kind:'ai',label:'AI & 模型'},
    {id:'x" role="none',kind:'embed',label:'<测试>'}
  ];
  let rendered = 0, html = '';
  Object.defineProperty(tabs, 'innerHTML', {
    set(value) { rendered++; html = value; tabs.scrollLeft = 0; }, get() { return html; }
  });
  const overview = {total: 4, counts: {ai:1,model:2},hostCount:2};
  context.renderViewTabs(overview);
  assert.match(html, /AI &amp; 模型<span[^>]*>3<\/span>/);
  assert.match(html, /&lt;测试&gt;/);
  assert.doesNotMatch(html,/role="none"|network-mode|navigation-select/);
  assert.equal(device.hidden,false);
  assert.equal(device.textContent,'2 台设备');
  tabs.scrollLeft = 103;
  context.renderViewTabs({...overview,hostCount:0});
  assert.equal(rendered,1);
  assert.equal(tabs.scrollLeft,103);
  assert.equal(device.hidden,true);
});

test('左右键在标签间移动焦点，不触发选择或拦截浏览器后退', () => {
  const { context, tabs } = fixture();
  let focus = -1;
  const buttons = ['all', 'site', 'ai'].map((viewId, index) => ({
    dataset: {viewId}, addEventListener(name, callback) { this[name] = callback; },
    focus() { focus = index; }, getAttribute() { return 'false'; }
  }));
  tabs.querySelectorAll = () => buttons;
  context.renderViewTabs();
  buttons[0].keydown({key:'ArrowLeft',preventDefault() {}});
  assert.equal(focus,2);
  buttons[2].keydown({key:'ArrowRight',preventDefault() {}});
  assert.equal(focus,0);
  buttons[0].keydown({key:'ArrowLeft',altKey:true,preventDefault:assert.fail});
  assert.equal(focus,0);
});

test('AI 视图的型号数量与筛选结果一致，保留当前检索词', () => {
  const { context, tabs } = fixture();
  const names = [];
  const list = {append(node) { names.push(node.name); }};
  const container = {replaceChildren(){}, dataset:{descWatch:'1'}};
  const items = [{name:'云 AI',kind:'ai'}, {name:'云模型',kind:'model'}, {name:'本机模型',kind:'model'}, {name:'云盘',kind:'site'}];
  Object.assign(context, {
    getSetting: (key, fallback) => key === 'shortcutGrouping' ? 'flat' : fallback,
    closeRoutePopover() {}, getNavigationItems: () => items, getLinkSearchText: item => item.name,
    getSafeLinkUrls: () => [], createCatalogTile: item => item,
    applyHomeCategoryDisplayMode() {}, refreshLinkStatusDots() {}
  });
  context.document.getElementById = id => ({'link-container':container, 'view-tabs':tabs}[id]);
  context.document.createElement = tag => { assert.equal(tag,'ul'); return list; };
  vm.runInContext("navigationKind = 'ai'; navigationQuery = '云'; renderLinksByCategory([])", context);
  assert.deepEqual(names,['云 AI','云模型']);
});
