/* link-icons.js — 卡片图标来源解析（经典脚本，零依赖）
 *
 * 背景：外部 favicon 服务（Google S2 / DuckDuckGo）访问不到内网与 Tailscale 地址，
 * 旧逻辑对这类服务直接放弃，只剩一个首字母方块；而 homelab 里的服务几乎都在
 * 自己的 origin 上提供 /favicon.ico 或在首页 <link rel="icon"> 里声明 logo。
 *
 * 本项目始终由 Node 服务承载，因此新增同源代理 GET /api/favicon?url=<origin>：
 * 由服务端去访问目标服务、解析它声明的图标并回传，前端只加载同源 URL。
 * 这样既拿得到服务自己的 logo，又规避了混合内容（https 页面加载 http 图片）与跨域问题，
 * 内网拓扑也不会泄露给第三方。
 *
 * 解析结果是一串「候选地址」，渲染层按顺序尝试，全部失败再回退首字母方块。
 * 全部为纯函数，方便在无 DOM 的测试里直接断言。
 */
(function (global) {
    'use strict';

    var LNP_ICON_MODES = ['auto', 'service', 'legacy', 'letter'];
    var LNP_MSHOTS_HOST = 's0.wp.com';
    var LNP_PROXY_PATH = '/api/favicon';

    // 「重新获取图标」时递增，作为代理 URL 的 r 参数绕过服务端与浏览器缓存。
    var lnpIconCacheBust = 0;

    function lnpBaseHref() {
        try { return global.location && global.location.href ? global.location.href : 'http://localhost/'; }
        catch (_) { return 'http://localhost/'; }
    }

    function lnpNormalizeIconMode(value) {
        return LNP_ICON_MODES.indexOf(value) >= 0 ? value : 'auto';
    }

    // 自动生成的 mshots 网页截图不是用户手填的图标：内网地址访问不到，也不该挡住服务 logo。
    function lnpIsMshotsUrl(url) {
        if (!url) return false;
        try { return new URL(String(url), lnpBaseHref()).hostname === LNP_MSHOTS_HOST; }
        catch (_) { return false; }
    }

    function lnpOriginOf(address) {
        try {
            var parsed = new URL(String(address || ''), lnpBaseHref());
            return ['http:', 'https:'].indexOf(parsed.protocol) >= 0 ? parsed.origin : '';
        } catch (_) { return ''; }
    }

    function lnpHostOf(address) {
        try { return new URL(String(address || ''), lnpBaseHref()).hostname; }
        catch (_) { return ''; }
    }

    // 同源代理地址：只传 origin，不带路径，避免把目标 URL 当成一个可任意填写的抓取入口。
    function lnpFaviconProxyUrl(address, bust) {
        var origin = lnpOriginOf(address);
        if (!origin) return '';
        var suffix = bust ? '&r=' + encodeURIComponent(String(bust)) : '';
        return LNP_PROXY_PATH + '?url=' + encodeURIComponent(origin) + suffix;
    }

    // 在线 favicon 服务只用于公网域名：内网主机名发过去既取不到，也会泄露内网拓扑。
    function lnpThirdPartyFaviconUrl(host, provider) {
        if (!host) return '';
        return provider === 'duckduckgo'
            ? 'https://icons.duckduckgo.com/ip3/' + encodeURIComponent(host) + '.ico'
            : 'https://www.google.com/s2/favicons?domain=' + encodeURIComponent(host) + '&sz=64';
    }

    /* 构造有序图标候选链。
     * link            : 链接对象（读 thumbnail）
     * preferredAddress: 当前默认访问地址
     * options         : { mode, faviconProvider, isRemote, cacheBust }
     *   mode = auto    服务自身 logo → mshots 截图（公网）→ 在线 favicon（公网）  [默认]
     *          service 只用服务自身 logo
     *          legacy  旧行为：mshots 截图（公网）→ 在线 favicon（公网），内网只有首字母
     *          letter  只用首字母（返回空数组）
     */
    function lnpBuildLinkIconSources(link, preferredAddress, options) {
        var opts = options || {};
        var mode = lnpNormalizeIconMode(opts.mode);
        if (mode === 'letter') return [];

        var out = [];
        var seen = Object.create(null);
        function push(src, kind) {
            if (!src || seen[src]) return;
            seen[src] = 1;
            out.push({ src: src, kind: kind });
        }

        var custom = String((link && link.thumbnail) || '').trim();
        var isRemote = Boolean(opts.isRemote);
        var host = lnpHostOf(preferredAddress);

        if (mode === 'legacy') {
            if (custom && isRemote) push(custom, 'thumbnail');
            if (isRemote) push(lnpThirdPartyFaviconUrl(host, opts.faviconProvider), 'provider');
            return out;
        }

        // 用户手动填写的图片最高优先；自动生成的 mshots 不算手动指定。
        if (custom && !lnpIsMshotsUrl(custom)) push(custom, 'custom');
        // 服务自身的 logo：内网 / 隧道 / 公网一视同仁，服务端同源代理去取。
        push(lnpFaviconProxyUrl(preferredAddress, opts.cacheBust || lnpIconCacheBust), 'service');
        if (mode === 'auto') {
            if (custom && lnpIsMshotsUrl(custom) && isRemote) push(custom, 'thumbnail');
            if (isRemote) push(lnpThirdPartyFaviconUrl(host, opts.faviconProvider), 'provider');
        }
        return out;
    }

    function lnpBumpIconCacheBust() {
        lnpIconCacheBust += 1;
        return lnpIconCacheBust;
    }

    function lnpGetIconCacheBust() {
        return lnpIconCacheBust;
    }

    Object.assign(global, {
        LNP_ICON_MODES: LNP_ICON_MODES,
        normalizeLinkIconMode: lnpNormalizeIconMode,
        isMshotsThumbnail: lnpIsMshotsUrl,
        faviconProxyUrl: lnpFaviconProxyUrl,
        thirdPartyFaviconUrl: lnpThirdPartyFaviconUrl,
        buildLinkIconSources: lnpBuildLinkIconSources,
        bumpLinkIconCacheBust: lnpBumpIconCacheBust,
        getLinkIconCacheBust: lnpGetIconCacheBust
    });
})(typeof window !== 'undefined' ? window : globalThis);
