/* Service Worker — 本地导航页离线缓存
 *
 * 策略：
 *  - HTML 导航请求：网络优先，失败回退缓存（保证入口最新）
 *  - data/links.json：网络优先，失败回退缓存（数据尽量新鲜，离线可用）
 *  - 其余同源 GET（CSS/JS/字体/图标，均带 ?v= 版本参数）：
 *    按版本清单读取，缓存缺失时重试一次临时网络错误
 *  - 跨域请求（缩略图、favicon、状态探测）一律不拦截
 *
 * 发版时同步修改 CACHE_VERSION，激活时会自动清理旧缓存。
 */
const CACHE_VERSION = 'lnp-v1.102.0';
// 预缓存清单必须与 HTML/index.html 引用的本地资源完全一致（scripts/validate.mjs 会核对）。
// addAll 是整体成败：少一个文件，离线时页面就缺脚本起不来。
const APP_SHELL = [
    './',
    './index.html',
    './CSS/tokens.css?v=1.102.0',
    './CSS/styles.css?v=1.102.0',
    './CSS/search_input.css?v=1.102.0',
    './CSS/settings_box.css?v=1.102.0',
    './CSS/fonts.css?v=1.102.0',
    './CSS/remixicon.css?v=1.102.0',
    './CSS/navigation.css?v=1.102.0',
    './CSS/resource-details.css?v=1.102.0',
    './CSS/toolbar.css?v=1.102.0',
    './CSS/weather-effects.css?v=1.102.0',
    './CSS/settings-panel.css?v=1.102.0',
    './CSS/home-customization.css?v=1.102.0',
    './CSS/home-scene.css?v=1.102.0',
    './CSS/classic.css?v=1.102.0',
    './CSS/desk.css?v=1.102.0',
    './CSS/desk-widgets.css?v=1.102.0',
    './assets/logo.svg',
    './assets/fonts/manrope-latin.woff2',
    './manifest.webmanifest?v=1.102.0',
    // 与 index.html 中的 <script> 加载顺序一致
    './js/storage.js?v=1.102.0',
    './js/hosts.js?v=1.102.0',
    './js/service-meta.js?v=1.102.0',
    './js/links-data.js?v=1.102.0',
    './js/device-merge.js?v=1.102.0',
    './js/view-tabs.js?v=1.102.0',
    './js/link-icons.js?v=1.102.0',
    './js/ai-models.js?v=1.102.0',
    './js/scan-panel.js?v=1.102.0',
    './js/server-panel.js?v=1.102.0',
    './js/api-panel.js?v=1.102.0',
    './js/network-environments.js?v=1.102.0',
    './js/navigation.js?v=1.102.0',
    './js/nav-overview.js?v=1.102.0',
    './js/host-status.js?v=1.102.0',
    './js/home-grid.js?v=1.102.0',
    './js/appearance.js?v=1.102.0',
    './js/desk-layout.js?v=1.102.0',
    './js/desk-widgets.js?v=1.102.0',
    './js/desk.js?v=1.102.0',
    './js/widget-editor.js?v=1.102.0',
    './js/context-menu.js?v=1.102.0',
    './js/about-changelog.js?v=1.102.0',
    './js/unified-search.js?v=1.102.0',
    './js/server-sync.js?v=1.102.0',
    './js/catalog.js?v=1.102.0',
    './js/resource-details.js?v=1.102.0',
    './js/home-render.js?v=1.102.0',
    './js/settings-links.js?v=1.102.0',
    './js/settings-search.js?v=1.102.0',
    './js/hosts-settings.js?v=1.102.0',
    './js/weather-effects.js?v=1.102.0',
    './js/display.js?v=1.102.0',
    './js/search-engines.js?v=1.102.0',
    './js/launcher.js?v=1.102.0',
    './js/skills-repo.js?v=1.102.0',
    './js/main.js?v=1.102.0',
    './js/address-pick.js?v=1.102.0',
    './js/ai-collect-prompt.js?v=1.102.0',
    './js/ai-collect.js?v=1.102.0',
    './js/interaction-settings.js?v=1.102.0',
    './js/ambient-particles.js?v=1.102.0',
    './js/atmosphere-settings.js?v=1.102.0',
    './js/toolbar.js?v=1.102.0',
    './js/darkMode.js?v=1.102.0',
    './assets/fonts/remixicon.woff2',
    './assets/fonts/inter-var-latin.woff2'
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then(cache => cache.addAll(APP_SHELL))
            .then(() => self.skipWaiting())
    );
});

// 只读写这个应用的缓存。页面升级期间，新版 HTML 可能先于新版 worker 到达。
const assets = new Set(APP_SHELL.slice(2).map(file => new URL(file, self.location.href).href));
const indexURL = new URL('./index.html', self.location.href).href;

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(key => key.startsWith('lnp-v') && key !== CACHE_VERSION).map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

async function fromCache(key) {
    try {
        const cache = await caches.open(CACHE_VERSION);
        return await cache.match(key);
    } catch { return undefined; }
}

async function saveResponse(key, response) {
    try {
        const cache = await caches.open(CACHE_VERSION);
        await cache.put(key, response);
    } catch { /* 本机缓存空间不足时，仍将网络响应交给页面 */ }
}

async function loadAsset(request) {
    const cached = await fromCache(request);
    if (cached?.ok) return cached;
    let response;
    try {
        response = await fetch(request);
    } catch {
        // 仅对本站应用资源重试一次，避免并发加载中一次断线令后续模块全部失效。
    }
    if (!response || response.status >= 500) response = await fetch(request, { cache: 'reload' });
    if (response.ok) await saveResponse(request, response.clone());
    return response;
}

async function loadPage(request, navigation) {
    let response;
    try {
        response = await fetch(request);
        if (response.ok) {
            // 导航地址可能带私人搜索词。离线入口始终使用安装时的同版 HTML。
            if (!navigation) await saveResponse(request, response.clone());
            return response;
        }
        if (response.status < 500) return response;
    } catch { /* 网络中断时尝试已保存的同版资源 */ }
    return await fromCache(navigation ? indexURL : request) || response || Response.error();
}

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
    const navigation = request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === '/';
    if (navigation || /\/data\/(?:links|catalog)\.json(?:\.default)?$/.test(url.pathname)) {
        event.respondWith(loadPage(request, navigation));
    } else if (assets.has(request.url)) {
        event.respondWith(loadAsset(request));
    }
});
