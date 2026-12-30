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
 * 渲染层按顺序尝试候选地址。自动模式缺图时先按用途显示本地图标，未知用途仍用首字母。
 * 地址和图标选择逻辑均为纯函数，最后由 paintLinkFallback 负责节点渲染。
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

    // 仅匹配服务名称或类型，不根据主机名推断，不访问外部服务。
    const kindGlyphs = new Map([
        ['ai', 'robot-2'], ['model', 'cpu'], ['mcp', 'plug-2'], ['skill', 'puzzle'], ['service', 'server']
    ]);
    const glyphRules = [
        [/相册|照片|图库|摄影|photo|immich|piwigo/i, 'image-2'],
        [/音乐|播客|music|navidrome|audio/i, 'headphone'],
        [/影音|媒体库|视频|电影|jellyfin|emby|plex|video/i, 'film'],
        [/下载|种子|传输|torrent|aria2|download|transmission/i, 'download-cloud-2'],
        [/代码|版本库|git(?:lab|hub|ea)?\b|forgejo|codeberg/i, 'git-branch'],
        [/笔记|备忘|便笺|notes?|memos|obsidian/i, 'sticky-note'],
        [/知识库|书库|阅读|wiki|bookstack|calibre/i, 'book-2'],
        [/文档|表格|办公|office|docs?|paperless/i, 'file-text'],
        [/日程|日历|日历表|待办|calendar|agenda|todo/i, 'calendar-2'],
        [/智能家居|家庭自动化|home\s?assistant|homebridge|homekit/i, 'home-4'],
        [/数据库|数据中心|database|postgres|mysql|redis/i, 'database-2'],
        [/云盘|网盘|文件|存储|备份|nextcloud|syncthing|filebrowser|\bnas\b/i, 'folder-3'],
        [/路由|网关|网络|openwrt|router|tailscale|adguard|\bdns\b/i, 'router'],
        [/终端|命令行|terminal|\bssh\b/i, 'terminal'],
        [/控制台|管理面板|仪表盘|dashboard|grafana|portainer/i, 'dashboard-3'],
        [/服务器|虚拟机|宿主机|docker|server|proxmox/i, 'server'],
        [/导航|书签|收藏|bookmark|homepage/i, 'compass-3'],
        [/工具|tools?|utilit(?:y|ies)/i, 'tools']
    ];

    function linkFallbackGlyph(item, mode) {
        if (lnpNormalizeIconMode(mode) !== 'auto') return '';
        const glyph = kindGlyphs.get(item?.kind) || glyphRules.find(([pattern]) => pattern.test(item?.name || ''))?.[1];
        return glyph ? 'ri-' + glyph + '-line' : '';
    }

    const TILE_HUES = [268, 212, 160, 25, 340, 292, 180, 45];
    function tileHueClass(name) {
        let hash = 0;
        for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
        return 'tile-hue-' + TILE_HUES[hash % TILE_HUES.length];
    }

    // 仅作装饰，服务的可访问名称由按钮或链接本身提供。
    function paintLinkFallback(element, item) {
        const glyph = linkFallbackGlyph(item, global.getSetting?.('linkIconMode', 'auto'));
        element.setAttribute('aria-hidden', 'true');
        element.classList.add(tileHueClass(item.name));
        element.classList.toggle('has-glyph', Boolean(glyph));
        element.textContent = '';
        if (glyph) {
            const icon = global.document.createElement('i');
            icon.className = glyph;
            element.append(icon);
        } else {
            element.textContent = Array.from(String(item.name || '').trim())[0]?.toUpperCase() || '?';
        }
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
        linkFallbackGlyph, tileHueClass, paintLinkFallback,
        bumpLinkIconCacheBust: lnpBumpIconCacheBust,
        getLinkIconCacheBust: lnpGetIconCacheBust
    });
})(typeof window !== 'undefined' ? window : globalThis);
