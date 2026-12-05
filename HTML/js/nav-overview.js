/* nav-overview.js — 快捷方式面板顶部的总览（v1.79）
 *
 * 「现在到底有多少台设备、多少入口、各类多少」不该靠人自己数：打开面板就能看到。
 * 这里只做纯统计，类型判定由调用方传入（浏览器传 getNavigationItemKind，测试传 mock），
 * 便于单测且不依赖 DOM。
 */
(function (global) {
    'use strict';

    var KIND_KEYS = ['site', 'service', 'ai', 'mcp', 'skill'];

    function countNavigationOverview(items, kindOf) {
        var list = Array.isArray(items) ? items : [];
        var kindFn = typeof kindOf === 'function'
            ? kindOf
            : function (item) { return (item && item.kind) || 'site'; };
        var seenHosts = Object.create(null);
        var counts = { site: 0, service: 0, ai: 0, model: 0, mcp: 0, skill: 0 };
        var hostCount = 0;

        list.forEach(function (item) {
            if (!item) return;
            // 设备：优先 hostId（稳定），旧数据退化为 device 名称；同一台机器只算一次
            var key = '';
            if (item.hostId) key = 'id:' + String(item.hostId);
            else if (item.device) key = 'name:' + String(item.device).trim().toLowerCase();
            if (key && !seenHosts[key]) {
                seenHosts[key] = true;
                hostCount += 1;
            }

            // AI 模型单独计数：kind 仍是 ai，但看板上「服务」与「模型」要分开看
            if (String(item.model || '').trim()) {
                counts.model += 1;
                return;
            }
            var kind = kindFn(item);
            if (KIND_KEYS.indexOf(kind) !== -1) counts[kind] += 1;
        });

        return { hostCount: hostCount, total: list.length, counts: counts };
    }

    global.countNavigationOverview = countNavigationOverview;

    if (typeof module === 'object' && module.exports) module.exports = { countNavigationOverview };
})(typeof window !== 'undefined' ? window : globalThis);
