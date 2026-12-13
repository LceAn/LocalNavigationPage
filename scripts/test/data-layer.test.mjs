// scripts/test/data-layer.test.mjs — 数据层单元测试(node:test,零依赖)
// 覆盖:URL 协议白名单、链接规范化、地址分类、设置存取与迁移。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDataLayer } from './data-harness.mjs';

function fresh(storage) {
  const ctx = loadDataLayer({ storage });
  return ctx.api;
}

// ---------- URL 安全 ----------
test('isSafeUrl:协议白名单放行 http/https/mailto/tel/ftp/file', () => {
  const api = fresh();
  for (const url of ['http://a.com', 'https://a.com', 'mailto:a@b.c', 'tel:123', 'ftp://f.com', 'file:///x']) {
    assert.equal(api.isSafeUrl(url), true, url);
  }
});

test('isSafeUrl:javascript/data/vbscript 一律拒绝;相对路径按当前页解析后放行', () => {
  const api = fresh();
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'jAvAsCrIpT:alert(1)', '']) {
    assert.equal(api.isSafeUrl(url), false, url);
  }
  // 相对 URL 会以 window.location.href 为基准解析(同源相对链接是特性)
  assert.equal(api.isSafeUrl('not a url'), true);
});

test('sanitizeUrl:非法协议回退 #,可指定协议子集', () => {
  const api = fresh();
  assert.equal(api.sanitizeUrl('javascript:x'), '#');
  assert.equal(api.sanitizeUrl('http://ok.com'), 'http://ok.com');
  assert.equal(api.sanitizeUrl('ftp://x', '#', ['http:', 'https:']), '#');
});

// 0.0.0.0 / :: 是「监听所有网卡」的绑定地址，浏览器连不上；读取与导入时统一改写为回环
test('sanitizeUrl:通配监听地址归一化为 127.0.0.1，端口与路径不变', () => {
  const api = fresh();
  assert.equal(api.sanitizeUrl('http://0.0.0.0:8080/'), 'http://127.0.0.1:8080/');
  assert.equal(api.sanitizeUrl('https://0.0.0.0:8443/dashboard?q=1#x'), 'https://127.0.0.1:8443/dashboard?q=1#x');
  assert.equal(api.sanitizeUrl('http://[::]:3001/'), 'http://127.0.0.1:3001/');
  assert.equal(api.sanitizeUrl('http://10.0.0.5:3001/'), 'http://10.0.0.5:3001/', '正常地址不动');
});

test('getSafeLinkUrls:存量数据里的 0.0.0.0 读取时自动改写', () => {
  const api = fresh();
  const urls = api.getSafeLinkUrls({
    urls: [
      { address: 'http://0.0.0.0:3001/', label: '本地', priority: 1 },
      { address: 'http://10.0.0.5:3001/', label: '局域网', priority: 2 }
    ]
  });
  assert.equal(urls[0].address, 'http://127.0.0.1:3001/');
  assert.equal(urls[1].address, 'http://10.0.0.5:3001/');
});

// ---------- AI 模型条目 ----------
test('normalizeLinks: 无地址的 AI 模型条目按 model + serviceId 保留', () => {
  const api = fresh();
  const out = api.normalizeLinks([
    { ID: 1, name: 'qwen2.5:7b', kind: 'ai', model: 'qwen2.5:7b', serviceId: 2, category: 'AI', description: 'Ollama · 7B' },
    { ID: 2, name: 'Ollama', kind: 'ai', urls: [{ address: 'http://10.0.0.142:11434', label: '局域网', priority: 1 }] },
    { ID: 3, name: '没有模型的 AI', kind: 'ai' }
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].model, 'qwen2.5:7b');
  assert.equal(out[0].serviceId, 2);
});

test('getLinkUrls: 模型条目继承所属服务地址，父服务缺失时不报错', () => {
  const api = fresh();
  api.getNavigationItems = () => [
    { ID: 2, name: 'Ollama', kind: 'ai', urls: [
      { address: 'http://10.0.0.142:11434', label: '局域网', priority: 1 },
      { address: 'http://100.119.168.108:11434', label: 'Tailscale', priority: 2 }
    ] }
  ];
  const urls = api.getLinkUrls({ ID: 1, name: 'qwen2.5:7b', kind: 'ai', model: 'qwen2.5:7b', serviceId: 2 });
  assert.equal(urls.length, 2);
  assert.equal(urls[0].address, 'http://10.0.0.142:11434');
  // 父服务被删除：退化为无地址，不抛错
  const orphan = api.getLinkUrls({ ID: 9, name: 'orphan', kind: 'ai', model: 'x', serviceId: 999 });
  assert.equal(orphan.length, 0);
  const a = { ID: 11, kind: 'ai', model: 'one', serviceId: 12 };
  const b = { ID: 12, kind: 'ai', model: 'two', serviceId: 11 };
  api.getNavigationItems = () => [a, b];
  assert.equal(api.getLinkUrls(a).length, 0, '错误的模型循环引用应返回空地址');
});

test('getSafeLinkUrls: 模型条目拿到父服务的可用地址', () => {
  const api = fresh();
  api.getNavigationItems = () => [{ ID: 2, name: 'Ollama', urls: [{ address: 'http://10.0.0.142:11434', label: '局域网' }] }];
  const urls = api.getSafeLinkUrls({ ID: 1, name: 'm', kind: 'ai', model: 'm', serviceId: 2 });
  assert.equal(urls.length, 1);
  assert.equal(urls[0].address, 'http://10.0.0.142:11434');
});

// ---------- 链接规范化 ----------
test('normalizeLinks:丢弃全部地址非法的链接', () => {
  const api = fresh();
  const out = api.normalizeLinks([
    { ID: 1, name: 'evil', url: 'javascript:alert(1)' },
    { ID: 2, name: 'ok', url: 'https://ok.example' }
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'ok');
});

test('normalizeLinks:urls 数组内非法地址被剔除,合法地址保留', () => {
  const api = fresh();
  const out = api.normalizeLinks([{
    ID: 1, name: 'multi',
    urls: [
      { address: 'javascript:x', label: 'bad' },
      { address: 'http://good.example', label: 'good', priority: 1 }
    ]
  }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].urls[0].address, 'http://good.example');
  assert.equal(out[0].urls[0].label, 'good');
});

test('normalizeLinks:重复/非法 ID 自动重排,不丢链接', () => {
  const api = fresh();
  const out = api.normalizeLinks([
    { ID: 5, name: 'a', url: 'http://a.example' },
    { ID: 5, name: 'b', url: 'http://b.example' },
    { ID: -1, name: 'c', url: 'http://c.example' }
  ]);
  assert.equal(out.length, 3);
  // 实现为顺延 nextId:首个 5 保留,冲突的 5→6,非法 -1→7
  assert.deepEqual(out.map(l => l.ID).sort((a, b) => a - b), [5, 6, 7]);
});

test('normalizeLinks:多地址与单地址保留 urls 的标签信息', () => {
  const api = fresh();
  const [multi] = api.normalizeLinks([{ ID: 1, name: 'm', urls: [
    { address: 'http://a.example' }, { address: 'http://b.example' }
  ]}]);
  assert.ok(Array.isArray(multi.urls) && multi.url === undefined);
  const [single] = api.normalizeLinks([{ ID: 2, name: 's', urls: [{ address: 'http://c.example', label: '内网穿透', priority: 3 }] }]);
  assert.equal(single.urls[0].address, 'http://c.example');
  assert.equal(single.urls[0].label, '内网穿透');
  assert.equal(single.urls[0].priority, 3);
});

test('normalizeLinks:缺 name/category 填默认值，enabled 默认保留', () => {
  const api = fresh();
  const [out] = api.normalizeLinks([{ ID: 1, url: 'http://x.example' }]);
  assert.equal(out.name, '未命名');
  assert.equal(out.category, '未分类');
  assert.equal(out.enabled, true);

  const [disabled] = api.normalizeLinks([{ ID: 2, url: 'http://y.example', enabled: false }]);
  assert.equal(disabled.enabled, false);
});

// ---------- 地址分类 ----------
test('getUrlChoiceMeta:私网 IP / 内网标记 → local', () => {
  const api = fresh();
  assert.equal(api.getUrlChoiceMeta({ address: 'http://192.168.1.10:8080' }).type, 'local');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://10.0.0.5' }).type, 'local');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://172.16.0.1' }).type, 'local');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://x.com', label: '本地' }).type, 'local');
});

test('getUrlChoiceMeta:tailscale 标记 → tunnel,其余 → remote', () => {
  const api = fresh();
  assert.equal(api.getUrlChoiceMeta({ address: 'https://x.ts.net', label: 'Tailscale' }).type, 'tunnel');
  assert.equal(api.getUrlChoiceMeta({ address: 'https://public.example' }).type, 'remote');
});

test('getUrlChoiceMeta:Tailscale 域名/CGNAT 段无标签也判为隧道', () => {
  const api = fresh();
  assert.equal(api.getUrlChoiceMeta({ address: 'http://100.100.1.1' }).type, 'tunnel');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://100.127.255.254' }).type, 'tunnel');
  assert.equal(api.getUrlChoiceMeta({ address: 'https://nas.tailnet.ts.net' }).type, 'tunnel');
  assert.equal(api.getUrlChoiceMeta({ address: 'https://nas.ts.net' }).type, 'tunnel');
  // 100.128.0.0 起已超出 Tailscale 使用的 100.64/10
  assert.equal(api.getUrlChoiceMeta({ address: 'http://100.128.0.1' }).type, 'remote');
});

test('getUrlChoiceMeta:主机名优先于标签,lan 不再误伤 Landing', () => {
  const api = fresh();
  // 私网 IP 即使标了 Tailscale 也应该是内网
  assert.equal(api.getUrlChoiceMeta({ address: 'http://192.168.1.5', label: 'Tailscale' }).type, 'local');
  // "lan" 必须作为独立词出现
  assert.equal(api.getUrlChoiceMeta({ address: 'https://public.example', label: 'Landing page' }).type, 'remote');
  assert.equal(api.getUrlChoiceMeta({ address: 'https://public.example', label: '公司 LAN' }).type, 'local');
  // 公网域名靠标签补充语义
  assert.equal(api.getUrlChoiceMeta({ address: 'https://public.example', label: '内网' }).type, 'local');
  assert.equal(api.getUrlChoiceMeta({ address: 'https://public.example', label: 'Tailscale' }).type, 'tunnel');
});

test('isPrivateHost:补充 home.arpa / IPv6 ULA / IPv4-mapped', () => {
  const api = fresh();
  for (const host of ['nas.home.arpa', 'fd00::1', 'fc12:3456::1', '::ffff:192.168.1.5']) {
    assert.equal(api.isPrivateHost(host), true, host);
  }
  // 域名不能被 fc/fd 前缀误判成 IPv6 ULA
  assert.equal(api.isPrivateHost('fcuk.com'), false);
  assert.equal(api.isPrivateHost('fd-example.com'), false);
});

test('getUrlChoiceMeta:IPv6 地址（hostname 带方括号）也能正确分类', () => {
  const api = fresh();
  assert.equal(api.getUrlChoiceMeta({ address: 'http://[::1]:8080' }).type, 'local');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://[fd00::1]' }).type, 'local');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://[fd7a:115c:a1e0::1]' }).type, 'tunnel');
  assert.equal(api.getUrlChoiceMeta({ address: 'http://[2001:db8::1]' }).type, 'remote');
});

// ---------- 渲染前过滤 ----------
test('getSafeLinkUrls:非法地址返回 # 并被过滤', () => {
  const api = fresh();
  const out = api.getSafeLinkUrls({ urls: [
    { address: 'javascript:x' }, { address: 'http://ok.example' }
  ]});
  assert.equal(out.length, 1);
  assert.equal(out[0].address, 'http://ok.example');
});

// ---------- 设置存取与迁移 ----------
test('设置容器:getSetting/setSetting 往返一致,默认值生效', () => {
  const api = fresh();
  assert.equal(api.getSetting('not-exist', 'fallback'), 'fallback');
  api.setSetting('theme', 'dark');
  assert.equal(api.getSetting('theme', null), 'dark');
});

test('v1 散 key 迁移:旧 theme 键并入 lnp:settings 容器', () => {
  const api = fresh({ theme: '"dark"', navigationLinks: '[{"ID":1,"name":"x","url":"http://a.example"}]' });
  assert.equal(api.getSetting('theme', null), 'dark');
});

test('损坏的容器 JSON:回退迁移路径而不崩溃', () => {
  const api = fresh({ 'lnp:settings': '{broken json!!' });
  assert.equal(api.getSetting('anything', 'def'), 'def');
});

// ---------- 探测频率 ----------
test('getProbeIntervalMs:默认 60s,设置可覆盖,0 表示关闭', () => {
  const api = fresh();
  assert.equal(api.getProbeIntervalMs(), 60000);
  api.setSetting('probeIntervalMs', 300000);
  assert.equal(api.getProbeIntervalMs(), 300000);
  api.setSetting('probeIntervalMs', 0);
  assert.equal(api.getProbeIntervalMs(), 0);
});

test('getProbeIntervalMs:非法输入回退默认值', () => {
  const api = fresh();
  api.setSetting('probeIntervalMs', 'abc');
  assert.equal(api.getProbeIntervalMs(), 60000);
});

test('getStatusCacheTtlMs:跟随探测间隔,关闭探测时立即失效', () => {
  const api = fresh();
  assert.equal(api.getStatusCacheTtlMs(), 150000); // 默认 60s × 2.5
  api.setSetting('probeIntervalMs', 300000);
  assert.equal(api.getStatusCacheTtlMs(), 750000); // 5min 档位不能沿用 150s
  api.setSetting('probeIntervalMs', 0);
  assert.equal(api.getStatusCacheTtlMs(), 0); // 关闭后不再信任旧缓存
});

// ---------- 转义与主机分类补充 ----------
test('escapeHTML:转义全部 HTML 元字符', () => {
  const api = fresh();
  assert.equal(api.escapeHTML('<img src=x onerror=alert(1)>"\''),
    '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;');
  // null/undefined 统一输出空串(比渲染 'null' 字符串更干净)
  assert.equal(api.escapeHTML(null), '');
  assert.equal(api.escapeHTML(undefined), '');
});

test('isPrivateHost:覆盖环回/链路本地/IPv6/边界网段', () => {
  const api = fresh();
  const privates = ['localhost', 'nas.local', 'router.lan', '127.0.0.1', '127.255.255.255',
    '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.255',
    '192.168.0.1', '192.168.255.255', '169.254.1.1', '::1', 'fe80::1'];
  for (const h of privates) assert.equal(api.isPrivateHost(h), true, h);
  const publics = ['example.com', '8.8.8.8', '11.0.0.1', '172.32.0.1', '172.15.255.255',
    '192.169.0.1', '169.255.0.1', '2001:db8::1'];
  for (const h of publics) assert.equal(api.isPrivateHost(h), false, h);
});

test('getPreferredUrlInfo:记住上次选择的地址优先', () => {
  const api = fresh();
  const link = { ID: 9, urls: [
    { address: 'http://lan.example', label: '内网', priority: 1 },
    { address: 'https://wan.example', label: '公网', priority: 2 }
  ]};
  // 无记忆:按 priority 取第一个
  assert.equal(api.getPreferredUrlInfo(link).address, 'http://lan.example');
  // 记住公网后:优先公网
  api.rememberLastUsedLinkUrl(link, 'https://wan.example');
  assert.equal(api.getPreferredUrlInfo(link).address, 'https://wan.example');
});

test('getSafeLinkUrls:多地址按 priority 升序', () => {
  const api = fresh();
  const out = api.getSafeLinkUrls({ urls: [
    { address: 'http://b.example', priority: 2 },
    { address: 'http://a.example', priority: 1 }
  ]});
  assert.deepEqual(out.map(u => u.address), ['http://a.example', 'http://b.example']);
});


test('访问线路模式覆盖旧地址记忆，缺少所选线路时回退已有地址', () => {
  const api = fresh();
  const link = { ID: 9, name: '服务', urls: [
    { address: 'http://192.168.1.20', label: '公司', priority: 1 },
    { address: 'http://100.90.1.2', label: 'Tailscale', priority: 2 },
    { address: 'https://example.com', label: '公网', priority: 3 }
  ] };
  api.rememberLastUsedLinkUrl(link, 'http://192.168.1.20');
  api.setSetting('networkMode', 'tunnel');
  assert.equal(api.getPreferredUrlInfo(link).address, 'http://100.90.1.2');
  api.setSetting('networkMode', 'remote');
  assert.equal(api.getPreferredUrlInfo(link).address, 'https://example.com');
  assert.equal(api.getPreferredUrlInfo({ ID: 10, url: 'https://single.example' }).address, 'https://single.example');
});


test('normalizeLinks:保留仅命令或路径的 MCP 和 Skill 入口', () => {
  const api = fresh();
  const result = api.normalizeLinks([
    { ID: 1, name: 'MCP', kind: 'mcp', copyValue: 'node server.mjs', urls: [] },
    { ID: 2, name: '技能', kind: 'skill', copyValue: '/data/skills/example', urls: [] },
    { ID: 3, name: '空网站', kind: 'site', urls: [] }
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].copyValue, 'node server.mjs');
  assert.equal(result[1].copyValue, '/data/skills/example');
});


test('首页默认显示时间天气信息条，并保留后续显式关闭选择', () => {
  const api = fresh();
  assert.equal(api.loadHomeFeatureSettings().showInfoBar, true);
  api.setSetting('homeFeatureSettings', {showInfoBar:false});
  assert.equal(api.loadHomeFeatureSettings().showInfoBar, false);
});
