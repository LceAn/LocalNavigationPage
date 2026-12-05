/* address-pick.js — AI 收集提示词的「对外地址」择优（v1.74）
 *
 * 多网卡机器的常见坑：物理网卡 + Wi-Fi + Docker / WSL / Hyper-V / VMware 虚拟网卡
 * 全被当成「局域网」，AI 于是给每个服务都写一长串地址，卡片上的线路列直接爆掉。
 * 这里统一规则：
 *   - 只保留 IPv4（域名与 IPv6 不进多地址）
 *   - 排除服务端已识别的虚拟网卡；容器里看到的 172.x 一律当 Docker 网桥
 *   - 局域网最多 2 条（有线 + Wi-Fi / 两个网段），Tailscale 最多 1 条，合计最多 3 条
 */
(function (global) {
    'use strict';

    var IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

    function isTailscale(parts) {
        return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
    }

    function isLan(parts) {
        return parts[0] === 10 ||
            (parts[0] === 192 && parts[1] === 168) ||
            (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31);
    }

    /**
     * @param {Array} list /api/server/status 的 listening + observed 合集
     * @param {{container?: boolean}} options 是否运行在容器里
     * @returns {Array<{address: string, label: string}>} 最多 3 条
     */
    function pickPromptAddresses(list, options) {
        var container = Boolean(options && options.container);
        var lan = [];
        var tunnel = [];
        var seen = Object.create(null);
        (Array.isArray(list) ? list : []).forEach(function (item) {
            var address = String((item && item.address) || '').trim();
            if (!address || seen[address]) return;
            // 服务端已识别的虚拟网卡（Docker / WSL / Hyper-V / VMware）直接跳过
            if (item.label === '虚拟网卡' || item.virtual === true) return;
            var match = IPV4.exec(address);
            if (!match) return; // 只收 IPv4：域名与 IPv6 不进多地址
            var parts = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
            if (parts.some(function (value) { return value > 255; })) return;
            var tunnelAddress = isTailscale(parts);
            // 容器里看到的 172.x 都是 Docker 网桥；宿主机快照里的真实地址不带这个网段特征
            if (container && !tunnelAddress && parts[0] === 172) return;
            if (!tunnelAddress && !isLan(parts)) return;
            seen[address] = true;
            (tunnelAddress ? tunnel : lan).push({
                address: address,
                label: tunnelAddress ? 'Tailscale' : '局域网'
            });
        });
        return lan.slice(0, 2).concat(tunnel.slice(0, 1));
    }

    global.pickPromptAddresses = pickPromptAddresses;

    if (typeof module === 'object' && module.exports) module.exports = { pickPromptAddresses };
})(typeof window !== 'undefined' ? window : globalThis);
