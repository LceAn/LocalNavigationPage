/* device-merge.js — 多设备同服务的「展示层」合并（v1.73）
 *
 * 数据层每条仍然独立（device 不同、端口不同都照常保存），这里只负责把
 * 「同一个服务跑在多台设备上」聚合成一张卡片：
 *   - 端口服务：protocol + port 相同即合并（两台机器都装 MySQL 3306 → 一张卡）
 *   - 网页 / AI / MCP：名称（忽略大小写）+ 端口相同才合并（同名不同端口视为两套部署）
 *   - Skills 不合并（copyValue 是各自机器的路径）
 *
 * 关闭设置 mergeDeviceItems 后原样返回，每条一张卡片。
 * 依赖：navigation.js 的 getNavigationItemKind、links-data.js 的 getSafeLinkUrls（调用时已加载）。
 */
(function (global) {
    'use strict';

    function portOfAddress(address) {
        try {
            const parsed = new URL(address);
            return parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
        } catch (error) {
            return '';
        }
    }

    function mergeKeyFor(item, kind) {
        if (kind === 'service') {
            // 端口服务靠端口识别：不同设备同一端口是同一个服务
            return 'service:' + String(item.protocol || 'tcp').toLowerCase() + ':' + String(item.port || '');
        }
        if (kind === 'skill') return '';
        const name = String(item.name || '').trim().toLowerCase();
        if (!name) return '';
        const urls = typeof global.getSafeLinkUrls === 'function'
            ? global.getSafeLinkUrls(item)
            : (Array.isArray(item.urls) ? item.urls : (item.url ? [{ address: item.url }] : []));
        const first = urls && urls[0] && urls[0].address;
        return 'link:' + kind + ':' + name + ':' + (first ? portOfAddress(first) : '');
    }

    function deviceLabelOf(item) {
        const host = typeof global.getLinkHost === 'function' ? global.getLinkHost(item) : null;
        return String((host && host.name) || item.device || item.hostId || '').trim();
    }

    /**
     * 把条目按「同一服务」聚合。返回的每项展开 primary 的字段（category/name/ID 等），
     * 并额外带 members（所有设备上的条目）与 deviceCount。
     * @param {Array} items
     * @param {boolean} enabled 关闭时每条独立成组
     */
    function mergeDeviceItems(items, enabled) {
        const list = Array.isArray(items) ? items : [];
        if (!enabled) {
            return list.map(item => ({ ...item, members: [item], deviceCount: 1 }));
        }
        const groups = new Map();
        list.forEach(item => {
            const kind = typeof global.getNavigationItemKind === 'function'
                ? global.getNavigationItemKind(item)
                : (item.kind || 'site');
            const key = mergeKeyFor(item, kind);
            if (!key) {
                groups.set('id:' + item.ID, { primary: item, members: [item] });
                return;
            }
            if (!groups.has(key)) groups.set(key, { primary: item, members: [] });
            groups.get(key).members.push(item);
        });
        return [...groups.values()].map(group => {
            const devices = new Set(group.members.map(deviceLabelOf).filter(Boolean));
            return {
                ...group.primary,
                members: group.members,
                deviceCount: devices.size || 1
            };
        });
    }

    global.mergeDeviceItems = mergeDeviceItems;

    if (typeof module === 'object' && module.exports) module.exports = { mergeDeviceItems };
})(typeof window !== 'undefined' ? window : globalThis);
