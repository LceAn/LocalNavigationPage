// scripts/favicon-service.mjs — 服务自身 Logo 抓取（零依赖，可注入 fetch 便于测试）
//
// 浏览器里的 <img> 无法读取目标服务首页 HTML，也就找不到 <link rel="icon"> 声明的图标；
// 而内网服务根本不会被第三方 favicon 服务收录。这里由 Node 服务端替前端跑一趟：
//   1. 只接受「已登记在 links.json 里的地址」的 origin，避免 /api/favicon 变成任意 URL 抓取器；
//   2. 读目标服务首页，解析它自己声明的 icon 链接；
//   3. 再依次尝试 /favicon.ico 等常见路径；
//   4. 校验响应确实是图片（content-type + 魔数），挡住 SPA 把 404 回成 HTML 的情况；
//   5. 回传二进制，由 serve.mjs 做内存缓存与同源响应。
//
// 所有重定向都手动跟随并校验 origin，绝不把请求带到白名单之外。
import { createHash } from 'node:crypto';
import { isPrivateIpv4 } from './net-rules.mjs';

// 只保留最常见的三个：候选越多，离线服务拖住面板的时间越长。
// 首页 <link rel="icon"> 声明过的图标会排在前面，这里只做兜底。
export const FAVICON_FALLBACK_PATHS = [
    '/favicon.ico',
    '/favicon.png',
    '/favicon.svg'
];

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

export function originOf(address) {
    try {
        const parsed = new URL(String(address || ''));
        return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : '';
    } catch { return ''; }
}

// 汇总配置里所有链接地址（含多地址 urls[]）的 origin，作为抓取白名单。
export function registeredOrigins(links) {
    const origins = new Set();
    for (const link of links || []) {
        const addresses = [];
        if (Array.isArray(link.urls)) addresses.push(...link.urls.map(item => item && item.address));
        if (link.url) addresses.push(link.url);
        for (const address of addresses) {
            const origin = originOf(address);
            if (origin) origins.add(origin);
        }
    }
    return [...origins];
}

// 白名单按 host 比较（含端口），同时挡掉导航页自己，避免自己抓自己形成回环。
export function isAllowedFaviconTarget(target, origins, blockedHosts = []) {
    let parsed;
    try { parsed = new URL(String(target || '')); } catch { return false; }
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (parsed.username || parsed.password) return false;
    const allowed = new Set();
    for (const item of origins || []) {
        try { allowed.add(new URL(item).host); } catch { /* 忽略非法项 */ }
    }
    if (!allowed.has(parsed.host)) return false;
    const blocked = (blockedHosts || []).map(host => String(host).toLowerCase());
    return !blocked.includes(parsed.host.toLowerCase());
}

function readAttribute(tag, name) {
    const match = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
    if (!match) return '';
    return match[1] ?? match[2] ?? match[3] ?? '';
}

// 从首页 HTML 解析 <link rel="...icon..." href="...">；只保留服务自身 origin 的链接。
export function parseIconLinks(html, baseUrl) {
    if (!html || typeof html !== 'string') return [];
    const baseOrigin = originOf(baseUrl);
    if (!baseOrigin) return [];
    const found = [];
    const seen = new Set();
    for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
        const tag = match[0];
        const rel = readAttribute(tag, 'rel').toLowerCase();
        if (!rel.includes('icon')) continue;
        const href = readAttribute(tag, 'href');
        if (!href || /^data:/i.test(href)) continue;
        let resolved;
        try { resolved = new URL(href, baseUrl); } catch { continue; }
        if (!['http:', 'https:'].includes(resolved.protocol)) continue;
        if (resolved.origin !== baseOrigin) continue;
        if (seen.has(resolved.href)) continue;
        seen.add(resolved.href);
        found.push(resolved.href);
        if (found.length >= 6) break;
    }
    return found;
}

export function iconCandidateUrls(origin, html, baseUrl) {
    const out = [];
    const seen = new Set();
    const push = url => {
        if (!url || seen.has(url)) return;
        seen.add(url);
        out.push(url);
    };
    for (const href of parseIconLinks(html, baseUrl)) push(href);
    for (const path of FAVICON_FALLBACK_PATHS) push(origin + path);
    return out.slice(0, 10);
}

export function isImageContentType(contentType) {
    return String(contentType || '').split(';')[0].trim().toLowerCase().startsWith('image/');
}

// SPA 常把 /favicon.ico 的 404 回成 HTML 首页；仅凭 content-type=image/x-icon 会误收，
// 因此同时看内容魔数 / 文本特征，确保回给 <img> 的确实是图片。
export function looksLikeImage(contentType, buffer) {
    if (!buffer || buffer.length < 4) return false;
    const type = String(contentType || '').split(';')[0].trim().toLowerCase();
    const text = buffer.subarray(0, 2048).toString('utf8');
    const trimmed = text.replace(/^\s+/, '');
    const isSvg = /<svg[\s>]/i.test(trimmed.slice(0, 512)) && /^(<\?xml|<svg|<!--)/i.test(trimmed);
    if (isSvg) return true;
    if (/^(<!doctype html|<html|\{\s*")/i.test(trimmed)) return false;
    // 不少老服务用 text/plain 或 octet-stream 返回 .ico：这些交给魔数判断，
    // 只有明确是 HTML/JSON 等文本类型才直接拒绝。
    const typeOk = !type || type.startsWith('image/') ||
        ['application/octet-stream', 'binary/octet-stream', 'text/plain', 'text/xml', 'application/xml'].includes(type);
    if (!typeOk) return false;
    const b = buffer;
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;   // PNG
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;                     // JPEG
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return true;                     // GIF
    if (b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x01 && b[3] === 0x00) return true;   // ICO
    if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return true;
    return isImageContentType(type);
}

export function faviconCacheKey(target) {
    return createHash('sha1').update(String(target)).digest('hex').slice(0, 20);
}

export function isLoopbackHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/* 把回环目标改写成同端口、已在白名单里的非回环地址。
 * Docker 部署时浏览器选的首选地址常是 127.0.0.1:端口（对用户浏览器最快），
 * 但代理请求落在容器里——容器访问自己的回环拿不到宿主机服务。
 * 用同一条链接登记的局域网 / Tailscale 地址替换后就能真正抓到图标。
 */
export function rewriteLoopbackTarget(target, origins) {
    let parsed;
    try { parsed = new URL(String(target || '')); } catch { return target; }
    if (!isLoopbackHost(parsed.hostname)) return target;
    const portOf = url => url.port || (url.protocol === 'https:' ? '443' : '80');
    const port = portOf(parsed);
    const alternatives = (origins || [])
        .map(item => { try { return new URL(item); } catch { return null; } })
        .filter(Boolean)
        .filter(item => portOf(item) === port && !isLoopbackHost(item.hostname));
    if (!alternatives.length) return target;
    const lan = alternatives.find(item => isPrivateIpv4(item.hostname));
    return (lan || alternatives[0]).origin;
}

/* 抓取一个服务自身的图标。
 * 返回 { contentType, body: Buffer, sourceUrl } 或 null。
 * 可注入 fetchImpl / timeoutMs / maxBytes / origins / blockedHosts。
 */
export async function resolveServiceIcon(target, options = {}) {
    const fetchImpl = options.fetchImpl || globalThis.fetch;
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 1200;
    const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : 256 * 1024;
    const origins = options.origins || [];
    const blockedHosts = options.blockedHosts || [];
    if (!isAllowedFaviconTarget(target, origins, blockedHosts)) return null;

    const origin = originOf(target);
    if (!origin) return null;

    async function get(url, limit) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const headers = { 'User-Agent': 'LocalNavigationPage/favicon', 'Accept': 'text/html,image/*' };
            let response = await fetchImpl(url, { signal: controller.signal, redirect: 'manual', headers });
            // 手动跟随同源重定向：绝不跟随到白名单之外的地址（SSRF 防护）
            if (response && REDIRECT_CODES.has(response.status) && typeof response.headers?.get === 'function') {
                const location = response.headers.get('location');
                if (location) {
                    let next;
                    try { next = new URL(location, url); } catch { /* 非法 Location */ }
                    if (next && next.origin === origin && next.href !== url) {
                        response = await fetchImpl(next.href, { signal: controller.signal, redirect: 'manual', headers });
                    }
                }
            }
            if (!response || !response.arrayBuffer) return null;
            const buffer = Buffer.from(await response.arrayBuffer()).subarray(0, limit);
            return { body: buffer, contentType: response.headers?.get?.('content-type') || '' };
        } catch { return null; }
        finally { clearTimeout(timer); }
    }

    // 首页只读前 64KB：图标声明都在 <head> 里，没必要把整个页面搬回来。
    const home = await get(origin + '/', 64 * 1024);
    const html = home ? home.body.toString('utf8') : '';
    const candidates = iconCandidateUrls(origin, html, origin + '/');
    // 首页都连不上（超时 / 拒绝连接）说明主机不可达：再逐个试候选只会让用户多等好几秒，
    // 只试最可能的 /favicon.ico 就收手。首页能响应（哪怕 404）时才会走完整候选链。
    const attempts = home ? candidates : candidates.slice(0, 1);
    for (const url of attempts) {
        const candidate = await get(url, maxBytes);
        if (!candidate || !looksLikeImage(candidate.contentType, candidate.body)) continue;
        const contentType = isImageContentType(candidate.contentType)
            ? candidate.contentType.split(';')[0].trim().toLowerCase()
            : (/<svg[\s>]/i.test(candidate.body.toString('utf8').slice(0, 512)) ? 'image/svg+xml' : 'image/png');
        return { contentType, body: candidate.body, sourceUrl: url };
    }
    return null;
}
