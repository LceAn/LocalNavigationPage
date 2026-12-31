/* Service Worker — 本地导航页离线缓存
 *
 * 策略：
 *  - HTML 导航请求：网络优先，失败回退缓存（保证入口最新）
 *  - data/links.json：网络优先，失败回退缓存（数据尽量新鲜，离线可用）
 *  - 其余同源 GET（CSS/JS/字体/图标，均带 ?v= 版本参数）：
 *    缓存优先 + 后台更新（stale-while-revalidate）
 *  - 跨域请求（缩略图、favicon、状态探测）一律不拦截
 *
 * 发版时同步修改 CACHE_VERSION，激活时会自动清理旧缓存。
 */
const CACHE_VERSION = 'lnp-v1.100.1';
// 预缓存清单必须与 HTML/index.html 引用的本地资源完全一致（scripts/validate.mjs 会核对）。
// addAll 是整体成败：少一个文件，离线时页面就缺脚本起不来。
const APP_SHELL = [
    './',
    './index.html',
    './CSS/tokens.css?v=1.100.1',
    './CSS/styles.css?v=1.100.1',
    './CSS/search_input.css?v=1.100.1',
    './CSS/settings_box.css?v=1.100.1',
    './CSS/fonts.css?v=1.100.1',
    './CSS/remixicon.css?v=1.100.1',
    './CSS/navigation.css?v=1.100.1',
    './CSS/resource-details.css?v=1.100.1',
    './CSS/toolbar.css?v=1.100.1',
    './CSS/weather-effects.css?v=1.100.1',
    './CSS/settings-panel.css?v=1.100.1',
    './CSS/home-customization.css?v=1.100.1',
    './CSS/home-scene.css?v=1.100.1',
    './CSS/classic.css?v=1.100.1',
    './assets/logo.svg',
    './assets/fonts/manrope-latin.woff2',
    './manifest.webmanifest?v=1.100.1',
    // 与 index.html 中的 <script> 加载顺序一致
    './js/storage.js?v=1.100.1',
    './js/hosts.js?v=1.100.1',
    './js/service-meta.js?v=1.100.1',
    './js/links-data.js?v=1.100.1',
    './js/device-merge.js?v=1.100.1',
    './js/view-tabs.js?v=1.100.1',
    './js/link-icons.js?v=1.100.1',
    './js/ai-models.js?v=1.100.1',
    './js/scan-panel.js?v=1.100.1',
    './js/server-panel.js?v=1.100.1',
    './js/api-panel.js?v=1.100.1',
    './js/network-environments.js?v=1.100.1',
    './js/navigation.js?v=1.100.1',
    './js/nav-overview.js?v=1.100.1',
    './js/host-status.js?v=1.100.1',
    './js/home-grid.js?v=1.100.1',
    './js/appearance.js?v=1.100.1',
    './js/widget-editor.js?v=1.100.1',
    './js/context-menu.js?v=1.100.1',
    './js/about-changelog.js?v=1.100.1',
    './js/unified-search.js?v=1.100.1',
    './js/server-sync.js?v=1.100.1',
    './js/catalog.js?v=1.100.1',
    './js/resource-details.js?v=1.100.1',
    './js/home-render.js?v=1.100.1',
    './js/settings-links.js?v=1.100.1',
    './js/settings-search.js?v=1.100.1',
    './js/hosts-settings.js?v=1.100.1',
    './js/weather-effects.js?v=1.100.1',
    './js/display.js?v=1.100.1',
    './js/search-engines.js?v=1.100.1',
    './js/launcher.js?v=1.100.1',
    './js/skills-repo.js?v=1.100.1',
    './js/main.js?v=1.100.1',
    './js/address-pick.js?v=1.100.1',
    './js/ai-collect-prompt.js?v=1.100.1',
    './js/ai-collect.js?v=1.100.1',
    './js/interaction-settings.js?v=1.100.1',
    './js/ambient-particles.js?v=1.100.1',
    './js/atmosphere-settings.js?v=1.100.1',
    './js/toolbar.js?v=1.100.1',
    './js/darkMode.js?v=1.100.1',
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

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(key => key !== CACHE_VERSION).map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return;
    if (url.origin !== self.location.origin) return; // 跨域（缩略图/favicon/探测）不拦截

    // HTML 导航与数据文件：网络优先
    if (request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname === '/' ||
        url.pathname.endsWith('/data/links.json') || url.pathname.endsWith('/data/catalog.json') ||
        url.pathname.endsWith('/data/catalog.json.default')) {
        event.respondWith(
            fetch(request)
                .then(response => {
                    if (response.ok) {
                        const clone = response.clone();
                        caches.open(CACHE_VERSION).then(cache => cache.put(request, clone));
                    }
                    return response;
                })
                .catch(() => caches.match(request, { ignoreSearch: request.mode === 'navigate' })
                    .then(cached => cached || (request.mode === 'navigate'
                        ? caches.match('./index.html')
                        : undefined)))
        );
        return;
    }

    // 其余同源静态资源：缓存优先 + 后台更新
    event.respondWith(
        caches.match(request).then(cached => {
            const network = fetch(request)
                .then(response => {
                    if (response.ok) {
                        const clone = response.clone();
                        caches.open(CACHE_VERSION).then(cache => cache.put(request, clone));
                    }
                    return response;
                })
                .catch(() => cached);
            return cached || network;
        })
    );
});
