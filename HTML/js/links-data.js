/* links-data.js — 链接数据层（自 main.js 拆出，加载顺序：storage.js 之后、main.js 之前）
 * 职责：链接数据模型与规范化、URL 协议白名单、多地址选择、状态探测缓存、
 *       分类与首页布局设置、escapeHTML 等基础工具。 */
let links = [];
let bundledLinks = [];

const fallbackLinks = [
    {
        ID: 1,
        name: '路由器管理',
        url: 'http://192.168.1.1',
        category: '网络设备',
        tag: '本地',
        thumbnail: 'https://s0.wp.com/mshots/v1/192.168.1.1?w=240&h=240'
    },
    {
        ID: 2,
        name: 'NAS 管理',
        urls: [
            { address: 'http://192.168.1.100:5000', label: '本地网络', priority: 1 },
            { address: 'https://your-nas.tailnet.ts.net', label: 'Tailscale', priority: 2 }
        ],
        category: '云服务',
        tag: '存储',
        thumbnail: 'https://s0.wp.com/mshots/v1/example.com?w=240&h=240'
    },
    {
        ID: 3,
        name: 'Google',
        url: 'https://www.google.com',
        category: '常用网站',
        tag: '搜索',
        thumbnail: 'https://s0.wp.com/mshots/v1/www.google.com?w=240&h=240'
    }
];

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}


function isSafeUrl(value, allowedProtocols = ['http:', 'https:', 'mailto:', 'tel:', 'ftp:', 'file:']) {
    const url = String(value ?? '').trim();
    if (!url) return false;

    try {
        const parsed = new URL(url, window.location.href);
        return allowedProtocols.includes(parsed.protocol);
    } catch (error) {
        return false;
    }
}

// 0.0.0.0 / :: / [::] 是「监听所有网卡」的绑定地址，不是可访问地址：
// 直接当 url 用会打不开（浏览器连接被拒）。统一改写成 127.0.0.1，端口与路径保持不变。
const UNROUTABLE_HOSTNAMES = new Set(['0.0.0.0', '[::]', '::']);
function normalizeUnroutableHost(value) {
    try {
        const parsed = new URL(value);
        if (!UNROUTABLE_HOSTNAMES.has(parsed.hostname)) return value;
        return parsed.protocol + '//127.0.0.1' +
            (parsed.port ? ':' + parsed.port : '') +
            parsed.pathname + parsed.search + parsed.hash;
    } catch (error) {
        return value;
    }
}

function sanitizeUrl(value, fallback = '#', allowedProtocols) {
    const url = String(value ?? '').trim();
    return isSafeUrl(url, allowedProtocols) ? normalizeUnroutableHost(url) : fallback;
}

/* 链接打开方式：new-tab（默认，新标签页）/ current（当前页面）。
   导航卡片、线路按钮、最近使用、主机页服务都跟随这个设置。 */
function getLinkOpenMode() {
    return getSetting('linkOpenMode', 'new-tab') === 'current' ? 'current' : 'new-tab';
}

function linkTargetAttr() {
    return getLinkOpenMode() === 'current' ? '_self' : '_blank';
}

function linkRelAttr() {
    return linkTargetAttr() === '_blank' ? 'noopener noreferrer' : '';
}

/* 设置切换后，把已经渲染出来的导航链接同步到新 target；
   尚未渲染的卡片在下次渲染时会自动读取设置。 */
function refreshLinkOpenTargets() {
    const target = linkTargetAttr();
    const rel = linkRelAttr();
    document.querySelectorAll('.recent-link, #link-container .route-chip, .host-service-chip[href]').forEach(node => {
        if (node.tagName !== 'A') return;
        node.target = target;
        if (rel) node.setAttribute('rel', rel);
        else node.removeAttribute('rel');
    });
}

function openSafeUrl(url) {
    const safeUrl = sanitizeUrl(url);
    if (safeUrl === '#') {
        window.showMessage?.('链接地址无效');
        return;
    }
    // 「当前页面」直接在同一个标签页导航；默认仍开新标签页
    if (getLinkOpenMode() === 'current') {
        window.location.assign(safeUrl);
        return;
    }
    window.open(safeUrl, '_blank', 'noopener');
}

function getLastUsedLinkUrls() {
    const saved = getSetting(LAST_USED_LINK_URLS_KEY, {});
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function rememberLastUsedLinkUrl(link, url) {
    if (!link?.ID || !isSafeUrl(url)) return;
    const saved = getLastUsedLinkUrls();
    saved[String(link.ID)] = url;
    setSetting(LAST_USED_LINK_URLS_KEY, saved);
}

// 最近使用记录：每个链接按 ID 记录最近访问时间戳，用于首页「最近使用」行
const RECENT_LINKS_KEY = 'recentLinks';
const LINK_VISIT_COUNTS_KEY = 'linkVisitCounts';

function recordVisitCount(linkId) {
    if (!linkId) return;
    const counts = getSetting(LINK_VISIT_COUNTS_KEY, {}) || {};
    counts[String(linkId)] = (counts[String(linkId)] || 0) + 1;
    // 只保留前 50,防止无限增长
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 50);
    setSetting(LINK_VISIT_COUNTS_KEY, Object.fromEntries(top));
}

const SEARCH_HISTORY_KEY = 'searchHistory';
const SEARCH_HISTORY_MAX = 8;

function recordSearchTerm(term) {
    const t = String(term || '').trim();
    if (!t || t.startsWith('/')) return; // 前缀搜索不入历史
    const list = getSetting(SEARCH_HISTORY_KEY, []) || [];
    const next = [t, ...list.filter(x => x !== t)].slice(0, SEARCH_HISTORY_MAX);
    setSetting(SEARCH_HISTORY_KEY, next);
}

function getSearchHistory() {
    return getSetting(SEARCH_HISTORY_KEY, []) || [];
}

function getVisitCounts() {
    return getSetting(LINK_VISIT_COUNTS_KEY, {}) || {};
}

function recordRecentLink(link) {
    if (!link?.ID) return;
    const recent = { ...getSetting(RECENT_LINKS_KEY, {}) };
    recent[String(link.ID)] = Date.now();
    // 只保留最近 8 条，避免无限增长
    const sorted = Object.entries(recent).sort((a, b) => b[1] - a[1]).slice(0, 8);
    setSetting(RECENT_LINKS_KEY, Object.fromEntries(sorted));
}
function getRecentLinks() {
    return getSetting(RECENT_LINKS_KEY, {}) || {};
}

// ============ 链接状态监控（P0-2）============
// 从当前浏览器探测每个 HTTP(S) 地址的可达性，结果按 URL 独立缓存。
// 探测结果单独存一个 key：以前塞在 lnp:settings 里，每探测一个地址都要重写整个设置包
// （含全部链接和服务端快照），写入量大、频率高，配额一紧就反复报「存储已满」。
const LINK_STATUS_CACHE_KEY = 'lnp:linkStatusCache';
const LINK_STATUS_CACHE_LIMIT = 400;
const LINK_STATUS_PROBE_VERSION = 3;
const PROBE_TIMEOUT_MS = 3000;
const PROBE_INTERVAL_MS = 60000;

// 探测状态是高频读写：一次刷新要读几十次（每个状态点、每个设备汇总）。
// 放在内存里，写入用 debounce 批量落盘，避免反复 JSON.parse / 序列化整张表。
let linkStatusCacheMemory = null;
let linkStatusCacheDirty = false;
let linkStatusFlushTimer = 0;

function hydrateLinkStatusCache() {
    const stored = readJSONStorage(LINK_STATUS_CACHE_KEY, null);
    if (stored && typeof stored === 'object') return stored;
    // 旧版本把探测缓存塞在 settings 里：搬到独立 key，之后不再拖累设置写入
    const legacy = getSetting('linkStatusCache', null);
    if (legacy && typeof legacy === 'object' && Object.keys(legacy).length) {
        writeStorage(LINK_STATUS_CACHE_KEY, JSON.stringify(legacy));
        return legacy;
    }
    return {};
}

function getLinkStatusCache() {
    if (!linkStatusCacheMemory) linkStatusCacheMemory = hydrateLinkStatusCache();
    return linkStatusCacheMemory;
}

function flushLinkStatusCache() {
    if (linkStatusFlushTimer) {
        clearTimeout(linkStatusFlushTimer);
        linkStatusFlushTimer = 0;
    }
    if (!linkStatusCacheDirty || !linkStatusCacheMemory) return;
    linkStatusCacheDirty = false;
    writeStorage(LINK_STATUS_CACHE_KEY, JSON.stringify(linkStatusCacheMemory));
}

// 一轮探测几十个地址，合并成一次落盘（400ms 内的多次更新只写一次）
function scheduleLinkStatusFlush() {
    linkStatusCacheDirty = true;
    if (linkStatusFlushTimer) return;
    linkStatusFlushTimer = setTimeout(() => {
        linkStatusFlushTimer = 0;
        if (linkStatusCacheDirty) flushLinkStatusCache();
    }, 400);
}

function trimLinkStatusCache(cache) {
    const entries = Object.entries(cache);
    if (entries.length <= LINK_STATUS_CACHE_LIMIT) return cache;
    // 只保留最近探测的若干条，避免地址越加越多时缓存无限膨胀
    return Object.fromEntries(entries
        .sort((a, b) => (Number(b[1]?.ts) || 0) - (Number(a[1]?.ts) || 0))
        .slice(0, LINK_STATUS_CACHE_LIMIT));
}

function setLinkStatus(url, status) {
    const cache = getLinkStatusCache();
    cache[url] = { ...status, probeVersion: LINK_STATUS_PROBE_VERSION, ts: Date.now() };
    linkStatusCacheMemory = trimLinkStatusCache(cache);
    scheduleLinkStatusFlush();
}

// 丢弃内存副本，下次读取重新加载（跨标签同步与测试都走这里）
function invalidateLinkStatusCache() {
    linkStatusCacheMemory = null;
}
// 简化测试沙箱可能没有 addEventListener，用可选调用兜住
window.addEventListener?.('storage', event => {
    if (event.key === LINK_STATUS_CACHE_KEY) invalidateLinkStatusCache();
});
// 页面隐藏/关闭前把未落盘的结果写完，避免丢最后一轮
window.addEventListener?.('pagehide', flushLinkStatusCache);

// 探测单个 URL：online=可达, ms=响应毫秒, 仅对 http(s) 有效
async function probeUrl(url) {
    if (!isSafeUrl(url, ['http:', 'https:'])) return { online: false, ms: null };
    const clock = window.performance || performance;
    let start = clock.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
        const options = { cache: 'no-store', credentials: 'omit', signal: controller.signal, redirect: 'follow' };
        let response;
        try {
            response = await window.fetch(url, { ...options, mode: 'cors' });
        } catch (error) {
            if (controller.signal.aborted) throw error;
            start = clock.now();
            response = await window.fetch(url, { ...options, mode: 'no-cors' });
        }
        const ms = Math.max(1, Math.round(clock.now() - start));
        void response.body?.cancel().catch(() => {});
        // 跨域不透明响应无法读取 HTTP 状态，独立展示为未确认。
        if (response.type === 'opaque' || response.type === 'opaqueredirect') return { online: null, ms };
        const httpStatus = response.status;
        const online = (httpStatus >= 200 && httpStatus < 400) || httpStatus === 401 || httpStatus === 403;
        return { online, ms, httpStatus };
    } catch (error) {
        return { online: false, ms: null };
    } finally {
        clearTimeout(timer);
    }
}

// 远程打开导航时，回环地址指向当前浏览器所在的电脑。
// 保留手动直达和固定地址，不在后台探测这台电脑上碰巧同端口的服务。
function isLoopbackHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    return host === 'localhost' || host.endsWith('.localhost') || host === '::1'
        || host === '::' || host === '0.0.0.0' || /^127(?:\.\d+){3}$/.test(host)
        || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(host);
}

function isClientLoopback(address) {
    try {
        const page = window.location;
        if (!page.hostname || isLoopbackHost(page.hostname)) return false;
        const url = new URL(address, page.href);
        return /^https?:$/.test(url.protocol) && isLoopbackHost(url.hostname);
    } catch { return false; }
}

function isProbingUrl(urlObj) {
    return isSafeUrl(urlObj?.address, ['http:', 'https:']) && !isClientLoopback(urlObj.address);
}

let probeTimer = null;
let initialProbeTimer = null;
const pendingUrlProbes = new Map();
const urlProbeQueue = [];
let activeUrlProbes = 0;

function getUrlProbeState(address) {
    if (isClientLoopback(address)) return { state: 'local-only', text: '仅当前电脑 · 手动访问' };
    if (!isProbingUrl({ address })) return { state: 'unsupported', text: '不支持探测' };
    if (getProbeIntervalMs() === 0) return { state: 'off', text: '探测已关闭' };
    if (pendingUrlProbes.has(address)) return { state: 'checking', text: '检测中' };
    const cached = getCachedStatusForUrl(address);
    if (!cached) return { state: 'unknown', text: '未检测' };
    if (cached.online === null) return { state: 'unconfirmed', text: '有响应 · 未确认' + (cached.ms == null ? '' : ' · ' + cached.ms + 'ms'), ms: cached.ms };
    // 同机服务共享一条命：设备层面已判定离线时，这里直接给结论，不再等单条地址的结果
    if (cached.hostOffline) return { state: 'unreachable', text: '设备离线' };
    if (cached.online) {
        const text = cached.httpStatus === 401 || cached.httpStatus === 403 ? `需认证 · HTTP ${cached.httpStatus}` : '可达';
        return { state: 'online', text: text + (cached.ms == null ? '' : ' · ' + cached.ms + 'ms'), ms: cached.ms };
    }
    return { state: 'unreachable', text: cached.httpStatus ? `HTTP ${cached.httpStatus}` : '未响应' };
}

// 所有刷新入口共用最多六个探测任务，重复 URL 共用同一个结果。
function startQueuedUrlProbes() {
    while (activeUrlProbes < 6 && urlProbeQueue.length) {
        const { address, resolve, reject } = urlProbeQueue.shift();
        if (getProbeIntervalMs() === 0) {
            pendingUrlProbes.delete(address);
            resolve();
            continue;
        }
        activeUrlProbes += 1;
        probeUrl(address).then(result => {
            setLinkStatus(address, result);
        }).finally(() => {
            pendingUrlProbes.delete(address);
            activeUrlProbes -= 1;
            window.scheduleRefreshLinkStatusDots?.();
            startQueuedUrlProbes();
        }).then(resolve, reject);
    }
}

function queueUrlProbe(address) {
    if (pendingUrlProbes.has(address)) return pendingUrlProbes.get(address);
    const task = new Promise((resolve, reject) => urlProbeQueue.push({ address, resolve, reject }));
    pendingUrlProbes.set(address, task);
    startQueuedUrlProbes();
    return task;
}

// ---- 设备级在线状态（v1.88）----
// 按实际检测到的地址汇总主机状态。
function getLinkHostId(link) {
    return typeof link?.hostId === 'string' ? link.hostId : '';
}

function collectHostAddresses(allLinks, hostId) {
    const addresses = new Set();
    for (const link of allLinks) {
        if (getLinkHostId(link) !== hostId) continue;
        for (const url of getSafeLinkUrls(link)) {
            if (isProbingUrl(url)) addresses.add(url.address);
        }
    }
    return [...addresses];
}

function isHostKnownOffline(hostId, allLinks) {
    if (!hostId) return false;
    const addresses = collectHostAddresses(allLinks, hostId);
    if (!addresses.length) return false;
    let checked = 0;
    for (const address of addresses) {
        const cached = getCachedStatusForUrl(address);
        if (!cached) return false;
        if (cached.online === true || cached.online === null) return false;
        checked += 1;
    }
    return checked === addresses.length;
}

function markAddressesHostOffline(addresses) {
    const cache = getLinkStatusCache();
    const now = Date.now();
    for (const address of addresses) {
        const previous = cache[address];
        // 已经有「可达」记录的地址不覆盖：可能只是单条线路挂了，设备还在
        if (previous && previous.online === true && !previous.hostOffline) continue;
        cache[address] = { online: false, ms: null, hostOffline: true, probeVersion: LINK_STATUS_PROBE_VERSION, ts: now };
    }
    linkStatusCacheMemory = cache;
    scheduleLinkStatusFlush();
}

// 设备状态汇总：给徽章和悬浮列表用。任一地址可达即在线。
function getHostStatusSummary(hostId, allLinks) {
    const links = typeof allLinks === 'undefined'
        ? (typeof getNavigationItems === 'function' ? getNavigationItems(undefined, true) : [])
        : allLinks;
    const addresses = hostId ? collectHostAddresses(links, hostId) : [];
    let online = 0;
    let checked = 0;
    let pending = 0;
    let fastest = null;
    for (const address of addresses) {
        if (pendingUrlProbes.has(address)) { pending += 1; continue; }
        const cached = getCachedStatusForUrl(address);
        if (!cached) continue;
        checked += 1;
        if (cached.online === true || cached.online === null) {
            online += 1;
            if (typeof cached.ms === 'number' && Number.isFinite(cached.ms) && cached.ms >= 0) {
                fastest = fastest == null ? cached.ms : Math.min(fastest, cached.ms);
            }
        }
    }
    // 只有「全部地址都检测过且都不通」才判定设备离线；
    // 还有地址没测时最多算「未检测」，不能因为一条离线就否定整台机器
    const state = !addresses.length ? 'unknown'
        : pending ? 'checking'
        : online ? 'online'
        : checked === addresses.length ? 'offline'
        : 'unknown';
    return { state, online, total: addresses.length, checked, pending, ms: fastest };
}

async function probeLinkStatuses(allLinks) {
    if (getProbeIntervalMs() === 0) return;
    // 各端口、局域网与隧道可以独立离线。每轮都重试，轮流为各主机排队，
    // 避免第一台离线主机的超时挡住其余主机。
    const groups = new Map();
    const seen = new Set();
    for (const link of allLinks) {
        if (link.enabled === false) continue;
        const key = getLinkHostId(link) || link;
        for (const url of getSafeLinkUrls(link)) {
            if (seen.has(url.address) || !isProbingUrl(url)) continue;
            seen.add(url.address);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(url.address);
        }
    }
    const tasks = [];
    for (let i = 0; groups.size; i++) {
        for (const [key, addresses] of groups) {
            tasks.push(queueUrlProbe(addresses[i]));
            if (i + 1 === addresses.length) groups.delete(key);
        }
    }
    if (!tasks.length) return;
    window.refreshLinkStatusDots?.();
    // 慢线路超时期间也能看到已有结果。只在收到新结果后刷新。
    let completed = 0;
    let displayed = 0;
    const update = setInterval(() => {
        if (displayed === completed) return;
        displayed = completed;
        window.DeskWidgets?.refreshRoutes?.();
        window.refreshAutomaticRoutes?.();
        window.refreshNetworkEnvironmentIndicator?.();
    }, 1000);
    try {
        await Promise.all(tasks.map(task => task.then(() => { completed += 1; })));
    } finally {
        clearInterval(update);
    }
    window.refreshAutomaticRoutes?.();
    window.DeskWidgets?.refreshRoutes?.();
    window.refreshNetworkEnvironmentIndicator?.();
    window.refreshHostStatusBadges?.();
}

// 探测频率（毫秒）：从设置读取，0 = 关闭探测，默认 60s
function getProbeIntervalMs() {
    const saved = Number(getSetting('probeIntervalMs', PROBE_INTERVAL_MS));
    return Number.isFinite(saved) && saved >= 0 ? saved : PROBE_INTERVAL_MS;
}

// 状态缓存有效期：跟随用户配置的探测间隔（至少按 30s 计），
// 关闭探测时旧缓存立即失效（返回 0 表示不再信任）
function getStatusCacheTtlMs() {
    const interval = getProbeIntervalMs();
    if (interval === 0) return 0;
    return Math.max(interval, 30000) * 2.5;
}

// 启动定期轮询
function startStatusMonitor(allLinks) {
    if (probeTimer) clearInterval(probeTimer);
    if (initialProbeTimer) clearTimeout(initialProbeTimer);
    window.refreshLinkStatusDots?.();
    window.refreshNetworkEnvironmentIndicator?.();
    window.refreshAutomaticRoutes?.();
    window.DeskWidgets?.refreshRoutes?.();
    const interval = getProbeIntervalMs();
    if (interval === 0) return;
    const run = () => {
        void probeLinkStatuses(typeof getNavigationItems === 'function' ? getNavigationItems() : allLinks);
        void window.checkNetworkEnvironments?.();
    };
    initialProbeTimer = setTimeout(run, 0);
    probeTimer = setInterval(() => {
        if (!document.hidden) run();
    }, interval);
}

// 链接数组被整体替换后（导入 / 重置 / 书签导入）重启探测循环，
// 否则计时器闭包里仍持有旧数组，新链接不会被探测
function restartStatusMonitor() {
    startStatusMonitor(links);
}

// 读取某个 URL 的缓存状态（供卡片显示）
function getCachedStatusForUrl(url) {
    if (getProbeIntervalMs() === 0 || isClientLoopback(url)) return null;
    const cache = getLinkStatusCache();
    const entry = cache[url];
    if (!entry || entry.probeVersion !== LINK_STATUS_PROBE_VERSION) return null;
    // 过期阈值跟随探测间隔，避免 5 分钟档位下一半时间显示「检测中…」
    if (Date.now() - (entry.ts || 0) > getStatusCacheTtlMs()) return null;
    return entry;
}

function getFastestMeasuredUrl(urls) {
    return urls.map(url => ({ url, status: getCachedStatusForUrl(url.address) }))
        .filter(({ url, status }) => isProbingUrl(url) && status && (status.online === true || status.online === null) && typeof status.ms === 'number' && Number.isFinite(status.ms) && status.ms >= 0)
        .sort((a, b) => a.status.ms - b.status.ms)[0]?.url || null;
}

// 模型条目（kind=ai + model + serviceId）不存自己的地址：始终跟随所属 AI 服务。
// 服务换地址、加线路、改默认地址时，模型卡片的调用地址自动跟着变，不需要两处维护。
function resolveParentService(serviceId) {
    if (typeof window.getNavigationItems !== 'function') return null;
    try {
        const items = window.getNavigationItems(undefined, true) || [];
        return items.find(item => String(item.ID) === String(serviceId)) || null;
    } catch (error) {
        return null;
    }
}

function getLinkUrls(link) {
    if (link && String(link.model || '').trim() && link.serviceId != null) {
        const parent = resolveParentService(link.serviceId);
        // 模型只继承服务，不沿模型之间的错误引用递归。
        if (parent && !parent.model && String(parent.ID) !== String(link.ID)) return getLinkUrls(parent);
    }
    if (link.urls && Array.isArray(link.urls)) {
        // 新格式：多 URL，按优先级排序
        return [...link.urls].sort((a, b) => (a.priority || 999) - (b.priority || 999));
    } else if (link.url) {
        // 旧格式：单 URL
        return [{ address: link.url, label: '默认', priority: 1 }];
    }
    return [];
}

function getSafeLinkUrls(link) {
    return getLinkUrls(link)
        .map((url, index) => ({
            ...url,
            address: sanitizeUrl(url.address),
            label: String(url.label || `地址 ${index + 1}`).trim()
        }))
        .filter(url => url.address !== '#');
}

const LINK_DEFAULT_URLS_KEY = 'linkDefaultUrls';

function getDefaultLinkUrls() {
    const saved = getSetting(LINK_DEFAULT_URLS_KEY, {});
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function getLinkRoutePreferenceKey(link) {
    return String(link.catalogKey || link.ID);
}

function getPinnedLinkUrl(link, safeUrls = getSafeLinkUrls(link)) {
    const saved = getDefaultLinkUrls();
    return safeUrls.find(url => url.address === saved[getLinkRoutePreferenceKey(link)])?.address || '';
}

function setDefaultLinkUrl(link, address) {
    if (address && !getSafeLinkUrls(link).some(url => url.address === address)) return false;
    const saved = { ...getDefaultLinkUrls() };
    saved[getLinkRoutePreferenceKey(link)] = address;
    setSetting(LINK_DEFAULT_URLS_KEY, saved);
    return true;
}

function getPreferredUrlInfo(link, safeUrls = getSafeLinkUrls(link), preferredType = '') {
    if (!safeUrls.length) return { address: '#', label: '默认' };

    const pinned = getPinnedLinkUrl(link, safeUrls);
    if (pinned) return safeUrls.find(url => url.address === pinned);

    const networkUrls = safeUrls.filter(url => !isClientLoopback(url.address));
    if (networkUrls.length) safeUrls = networkUrls;

    const mode = preferredType || getSetting('networkMode', 'auto');
    if (['local', 'tunnel', 'remote'].includes(mode)) {
        const candidates = safeUrls.filter(url => getUrlChoiceMeta(url).type === mode && getCachedStatusForUrl(url.address)?.online !== false);
        const match = getFastestMeasuredUrl(candidates) || candidates[0];
        if (match) return match;
    }

    const fastest = getFastestMeasuredUrl(safeUrls);
    if (fastest) return fastest;

    const remaining = safeUrls.filter(url => getCachedStatusForUrl(url.address)?.online !== false);
    const candidates = remaining.length ? remaining : safeUrls;

    // 用户手动选过的地址优先（记住上次选择）
    const savedUrl = getLastUsedLinkUrls()[String(link?.ID)];
    const savedMatch = candidates.find(url => url.address === savedUrl);
    const defaults = getDefaultLinkUrls();
    if (savedMatch && !Object.hasOwn(defaults, getLinkRoutePreferenceKey(link))) return savedMatch;

    return candidates[0];
}

function getUrlDisplayLabel(urlObj, index) {
    return String(urlObj?.label || `地址 ${index + 1}`).trim();
}

function isPrivateHost(hostname) {
    // URL.hostname 对 IPv6 会带方括号（[::1]），先剥掉再判断
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.home.arpa')) return true;
    // IPv6：环回 ::1、链路本地 fe80::/10、唯一本地地址 fc00::/7
    if (host === '::1' || host.startsWith('fe80:') || /^f[cd][0-9a-f]{0,2}:/.test(host)) return true;
    // IPv4-mapped IPv6（::ffff:192.168.1.5）
    if (host.startsWith('::ffff:')) return isPrivateHost(host.slice('::ffff:'.length));
    const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!match) return false;
    const parts = match.slice(1).map(Number);
    if (parts.some(part => part < 0 || part > 255)) return false;
    return parts[0] === 10
        || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
        || (parts[0] === 192 && parts[1] === 168)
        || (parts[0] === 127)
        || (parts[0] === 169 && parts[1] === 254); // IPv4 链路本地
}

// Tailscale：MagicDNS 域名 + 100.64.0.0/10 CGNAT 段。
// 这些地址用公网 IP 段承载内网服务，必须归到「隧道」而不是「公网」。
function isTunnelHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (host.endsWith('.ts.net') || host.endsWith('.tailscale.net')) return true;
    // Tailscale 的 IPv6 ULA 段（fd7a:115c:a1e0::/48），否则会被当成普通私网
    if (host.startsWith('fd7a:115c:a1e0:')) return true;
    const match = host.match(/^(\d{1,3})\.(\d{1,3})\./);
    if (!match) return false;
    return Number(match[1]) === 100 && Number(match[2]) >= 64 && Number(match[2]) <= 127;
}

// 标签是人工补充：只在主机名无法判断时使用。
// "lan" 加边界，避免 "Landing page" 这类标签被误判成内网。
const LOCAL_LABEL_PATTERN = /内网|本地|局域|local|(?:^|[^a-z])lan(?:[^a-z]|$)/i;
const TUNNEL_LABEL_PATTERN = /tailscale|zerotier|wireguard|vpn|隧道|内网穿透|frp/i;

function getUrlChoiceMeta(urlObj) {
    const label = String(urlObj?.label || '');
    let hostname = '';
    try {
        hostname = new URL(urlObj.address, window.location.href).hostname;
    } catch (error) {
        hostname = '';
    }

    // 主机名优先：私网地址恒为内网，Tailscale 域名/CGNAT 恒为隧道。
    // 这样即使标签写成「Tailscale」，192.168.x 也不会被误标成隧道。
    if (isTunnelHost(hostname)) {
        return { icon: 'ri-shield-keyhole-line', type: 'tunnel' };
    }
    if (isPrivateHost(hostname)) {
        return { icon: 'ri-home-wifi-line', type: 'local' };
    }
    if (TUNNEL_LABEL_PATTERN.test(label)) {
        return { icon: 'ri-shield-keyhole-line', type: 'tunnel' };
    }
    if (LOCAL_LABEL_PATTERN.test(label)) {
        return { icon: 'ri-home-wifi-line', type: 'local' };
    }

    return { icon: 'ri-global-line', type: 'remote' };
}

// 新链接的默认缩略图：外部截图服务访问不到内网/Tailscale 地址，
// 这两类留空走首字母 + favicon 兜底，避免注定失败的请求
function defaultThumbnailFor(address) {
    return getUrlChoiceMeta({ address }).type === 'remote'
        ? `https://s0.wp.com/mshots/v1/${encodeURIComponent(address)}?w=240&h=240`
        : '';
}

function openLinkUrl(link, url, { direct = false } = {}) {
    let chosen = url;
    if (!direct && !getPinnedLinkUrl(link) && getSetting('networkMode', 'auto') === 'auto') {
        chosen = getPreferredUrlInfo(link).address;
    }
    const safeUrl = sanitizeUrl(chosen);
    if (safeUrl === '#') {
        openSafeUrl(safeUrl);
        return;
    }
    if (!direct) rememberLastUsedLinkUrl(link, safeUrl);
    recordRecentLink(link);
    recordVisitCount(link.ID);
    openSafeUrl(safeUrl);
}

function normalizeLinks(rawLinks) {
    const usedIds = new Set();
    let nextId = 1;

    return (Array.isArray(rawLinks) ? rawLinks : []).map(link => {
        let id = Number(link?.ID);
        if (!Number.isInteger(id) || id <= 0 || usedIds.has(id)) {
            while (usedIds.has(nextId)) nextId += 1;
            id = nextId;
        }

        usedIds.add(id);
        nextId = Math.max(nextId, id + 1);

        const normalized = {
            ...link,
            ID: id,
            name: String(link?.name || '未命名'),
            category: String(link?.category || '未分类'),
            tag: String(link?.tag || ''),
            enabled: link?.enabled !== false
        };
        // 任何类型的入口都不落盘凭据（AI 收集 / 第三方写入可能夹带）
        const sensitive = window.ServiceMeta?.SENSITIVE_FIELD_PATTERN;
        if (sensitive) {
            for (const key of Object.keys(normalized)) {
                if (sensitive.test(key)) delete normalized[key];
            }
        }

        // 一句话说明 + 主机归属（可选字段，空值不写入以保持数据干净）
        if (typeof link?.description === 'string' && link.description.trim()) {
            normalized.description = link.description.trim().slice(0, 120);
        } else {
            delete normalized.description;
        }
        // 新格式只存 hostId；device 是 1.57 之前的旧字段，由主机表迁移接管
        if (typeof link?.hostId === 'string' && link.hostId.trim()) {
            normalized.hostId = link.hostId.trim().slice(0, 40);
        } else {
            delete normalized.hostId;
        }
        if (typeof link?.device === 'string' && link.device.trim()) {
            normalized.device = link.device.trim().slice(0, 80);
        } else {
            delete normalized.device;
        }

        // AI 模型条目：模型名 + 所属服务 ID；地址从服务继承，本身不需要 urls
        if (typeof link?.model === 'string' && link.model.trim()) {
            normalized.model = link.model.trim().slice(0, 120);
        } else {
            delete normalized.model;
        }
        const serviceId = link?.serviceId;
        if (serviceId !== undefined && serviceId !== null && String(serviceId).trim()) {
            normalized.serviceId = typeof serviceId === 'number' ? serviceId : String(serviceId).trim();
        } else {
            delete normalized.serviceId;
        }

        if (Array.isArray(link?.urls)) {
            normalized.urls = link.urls
                .filter(url => url && String(url.address || '').trim() && isSafeUrl(String(url.address).trim()))
                .map((url, index) => ({
                    address: String(url.address).trim(),
                    label: String(url.label || `地址 ${index + 1}`),
                    priority: Number.parseInt(url.priority, 10) || index + 1
                }));
            if (normalized.urls.length) delete normalized.url;
        } else if (link?.url) {
            normalized.url = String(link.url).trim();
        }

        // 扫描目录的资源会携带空 url，命令与路径仍属于有效入口。
        if (normalized.url !== undefined && !String(normalized.url).trim()) delete normalized.url;

        // 单地址旧格式同样过协议白名单；地址全部非法的链接直接丢弃
        if (normalized.url !== undefined) {
            if (!isSafeUrl(normalized.url)) {
                return null;
            }
        } else if (!Array.isArray(normalized.urls) || normalized.urls.length === 0) {
            if (normalized.kind === 'service') {
                // 端口服务：用同一份白名单清洗，剥掉可能随 AI 写入的密码/令牌字段
                const cleaned = window.ServiceMeta?.sanitizeServiceLink?.(normalized);
                if (!cleaned) return null;
                return cleaned;
            }
            // AI 模型条目本身没有地址（继承所属服务），有 model + serviceId 就是有效入口
            if (normalized.kind === 'ai' && normalized.model && normalized.serviceId !== undefined) {
                return normalized;
            }
            if (!['mcp', 'skill'].includes(normalized.kind) || !String(normalized.copyValue || '').trim()) return null;
        }

        if (link?.thumbnail) {
            normalized.thumbnail = String(link.thumbnail).trim();
        }

        return normalized;
    }).filter(Boolean);
}

// ================= 主机注册表 =================
// 主机与链接解耦：链接只记 hostId，改名只改主机表。老数据的 device 字段仍可只读兜底。
function getHosts() {
    const list = getSetting('hosts', []);
    return Array.isArray(list) ? list : [];
}

function saveHosts(list) {
    setSetting('hosts', Array.isArray(list) ? list : []);
    window.markNavigationDirty?.();
}

function getLinkHost(link) {
    if (!window.HostRegistry || !link) return null;
    return window.HostRegistry.hostForLink(link, getHosts());
}

function getLinkHostName(link) {
    const host = getLinkHost(link);
    if (host) return host.name;
    return typeof link?.device === 'string' ? link.device : '';
}

// 按名称（或主机名）取主机，没有就登记一台。编辑弹窗里输入新名字时走这里。
function ensureHostRecord(name) {
    const text = String(name || '').trim();
    if (!text || !window.HostRegistry) return null;
    const list = getHosts();
    const { host, created } = window.HostRegistry.ensureHost(list, { name: text, hostname: text });
    if (created) saveHosts(list);
    return host;
}

// 把链接上的旧 device 并进主机表（读取旧备份、导入旧 JSON 后调用）
function migrateHostsInPlace() {
    if (!window.HostRegistry) return false;
    const list = getHosts();
    const before = JSON.stringify(list);
    let changed = false;
    for (const link of links) {
        if (link.hostId && list.some(host => host.id === link.hostId)) continue;
        const name = String(link.device || '').trim();
        if (!name) {
            if (link.hostId) {
                delete link.hostId;
                changed = true;
            }
            continue;
        }
        const { host } = window.HostRegistry.ensureHost(list, { name, hostname: name });
        link.hostId = host.id;
        delete link.device;
        changed = true;
    }
    // 同名主机去重：历史数据里同一台机器可能被登记多次（不同 id），
    // 界面上就是「好几台 ROG_1070」。合并后把链接的 hostId 迁到保留的那条。
    const deduped = window.HostRegistry.dedupeHosts(list);
    if (deduped.remap.size) {
        for (const link of links) {
            const nextId = deduped.remap.get(link.hostId);
            if (nextId) {
                link.hostId = nextId;
                changed = true;
            }
        }
        saveHosts(deduped.hosts);
    } else if (JSON.stringify(list) !== before) {
        saveHosts(list);
    }
    return changed;
}

function loadStoredLinks(defaultLinks) {
    const stored = getSetting(LINKS_STORAGE_KEY, null);
    const storedLinks = Array.isArray(stored) ? stored : stored?.links;
    return normalizeLinks(storedLinks || defaultLinks);
}

function persistLinks() {
    setSetting(LINKS_STORAGE_KEY, { links });
    setSetting('lastUpdate', new Date().toISOString());
    window.markNavigationDirty?.();
}

function getCustomCategoryIcons() {
    const map = getSetting('customCategoryIcons', {});
    return map && typeof map === 'object' ? map : {};
}

function setCategoryIcon(category, iconClass) {
    const map = getCustomCategoryIcons();
    if (iconClass && /^ri-[a-z0-9-]+$/i.test(iconClass)) {
        map[category] = iconClass;
    } else {
        delete map[category]; // 清空 = 回退自动推断
    }
    setSetting('customCategoryIcons', map);
}

function getCustomCategories() {
    const categories = getSetting(CUSTOM_CATEGORIES_KEY, []);
    return Array.isArray(categories)
        ? categories.map(category => String(category).trim()).filter(Boolean)
        : [];
}

function saveCustomCategories(categories) {
    setSetting(CUSTOM_CATEGORIES_KEY, [...new Set(categories.filter(Boolean))]);
}

function getAllCategoryNames(sourceLinks = links) {
    const names = [...new Set([
        ...sourceLinks.map(link => link.category || '未分类'),
        ...getCustomCategories()
    ])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    // 手动排序模式下按 customCategoryOrder 排列(与首页分组卡片同序)
    if (getSetting('groupSortMode', 'name') === 'custom') {
        const order = getSetting('customCategoryOrder', []);
        const rank = new Map((Array.isArray(order) ? order : []).map((name, i) => [name, i]));
        names.sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9) || a.localeCompare(b, 'zh-CN'));
    }
    return names;
}

const defaultHomeLayoutSettings = {
    density: 'balanced'
};

function applyContentPosition(position = getSetting('contentPosition', 'default')) {
    const value = ['top', 'default', 'bottom'].includes(position) ? position : 'default';
    const container = document.querySelector('main.container');
    container.classList.remove('content-position-default', 'content-position-top', 'content-position-bottom');
    container.classList.add('content-position-' + value);
    const select = document.getElementById('page-position-select');
    if (select) select.value = value;
    return value;
}

function loadHomeLayoutSettings() {
    const saved = getSetting(HOME_LAYOUT_SETTINGS_KEY, {}) || {};
    let density;
    if (['balanced', 'compact', 'ultra', 'spacious'].includes(saved?.density)) {
        density = saved.density;
    } else if (saved?.density === undefined && getSetting('compactMode', false) === true) {
        // 旧「紧凑模式」开关（1.34.0 起并入密度档位）：开启过的用户自动落入「极紧凑」
        density = 'ultra';
    } else {
        density = defaultHomeLayoutSettings.density;
    }
    return { density };
}

function saveHomeLayoutSettings(settings) {
    setSetting(HOME_LAYOUT_SETTINGS_KEY, {
        ...defaultHomeLayoutSettings,
        ...settings
    });
}

// 所有分组常显，不再有收起/展开托盘
function applyHomeCategoryDisplayMode(settings = loadHomeLayoutSettings()) {
    const body = document.body;
    if (!body) return;

    const density = settings.density || defaultHomeLayoutSettings.density;
    body.classList.remove('home-density-balanced', 'home-density-compact', 'home-density-ultra', 'home-density-spacious');
    body.classList.add(`home-density-${density}`);
    body.classList.remove('home-categories-open');

    window.updateCategoryActionButtonState?.();
}

const defaultHomeFeatureSettings = {
    showTitle: false,
    showInfoBar: true,
    showSearch: true,
    showIconGrid: true,
    iconGridLimit: 12,
    iconGridSort: 'visits',
    iconGridShowName: true,
    iconGridSize: 'md',
    iconGridColumns: 0,
    iconGridOrder: [],
    iconGridHidden: []
};

function loadHomeFeatureSettings() {
    const saved = getSetting(HOME_FEATURE_SETTINGS_KEY, {}) || {};
    return {
        showTitle: saved?.showTitle ?? false,
        showInfoBar: saved?.showInfoBar ?? true,
        showSearch: saved?.showSearch !== false,
        // 首页图标网格（v1.93 / 1.94）：常用入口直接铺在搜索框下方
        showIconGrid: saved?.showIconGrid !== false,
        iconGridLimit: Number.isFinite(Number(saved?.iconGridLimit)) ? Number(saved.iconGridLimit) : 12,
        iconGridSort: ['visits', 'recent', 'manual'].includes(saved?.iconGridSort) ? saved.iconGridSort : 'visits',
        iconGridShowName: saved?.iconGridShowName !== false,
        iconGridSize: ['sm', 'md', 'lg'].includes(saved?.iconGridSize) ? saved.iconGridSize : 'md',
        iconGridColumns: [0, 4, 6, 8].includes(Number(saved?.iconGridColumns)) ? Number(saved.iconGridColumns) : 0,
        iconGridOrder: Array.isArray(saved?.iconGridOrder) ? saved.iconGridOrder.map(String) : [],
        iconGridHidden: Array.isArray(saved?.iconGridHidden) ? saved.iconGridHidden.map(String) : []
    };
}

function saveHomeFeatureSettings(settings) {
    // 必须合并当前值：调用方经常只传一个 patch（如 { iconGridOrder }），
    // 直接 {...default, ...settings} 会把其它开关全部重置成默认。
    setSetting(HOME_FEATURE_SETTINGS_KEY, {
        ...defaultHomeFeatureSettings,
        ...(getSetting(HOME_FEATURE_SETTINGS_KEY, {}) || {}),
        ...settings
    });
}

function applyHomeFeatureSettings(settings = loadHomeFeatureSettings()) {
    document.body.classList.toggle('home-title-hidden', settings.showTitle === false);
    document.body.classList.toggle('home-info-hidden', settings.showInfoBar === false);
    document.body.classList.toggle('home-search-hidden', settings.showSearch === false);
}

