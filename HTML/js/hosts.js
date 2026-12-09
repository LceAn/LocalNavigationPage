/* hosts.js — 主机注册表（纯函数，无 DOM 依赖）
 *
 * 为什么要有主机表：
 *   原来链接只存 device = 主机名。主机名是系统生成的（DESKTOP-70HO5SO），
 *   既不好认，改了名又会和链接脱钩。现在主机是独立记录：
 *     { id: 'h_3f9a1c2d', name: '主力台式机', hostname: 'DESKTOP-70HO5SO' }
 *   链接只存 hostId，改名只动主机表，关联不受影响。
 *
 * 兼容：老数据只有 device 字符串，migrateHostRegistry 会按主机名补建主机并回填 hostId，
 * 再把 device 删掉；重复执行不会产生新记录（幂等）。
 *
 * 浏览器挂 window.HostRegistry；Node 侧 module.exports 供服务端与单元测试直接 require。
 */
(function (global, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (global) global.HostRegistry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const NAME_MAX = 40;
    const HOSTNAME_MAX = 80;
    const ID_MAX = 40;

    function clean(value, max) {
        return String(value == null ? '' : value).trim().replace(/\s+/g, ' ').slice(0, max);
    }

    function makeHostId(used) {
        const taken = used instanceof Set ? used : new Set(used || []);
        let id = '';
        do {
            const uuid = globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
                ? globalThis.crypto.randomUUID().replace(/-/g, '')
                : Math.random().toString(36).slice(2) + Date.now().toString(36);
            id = 'h_' + String(uuid).slice(0, 8);
        } while (taken.has(id));
        return id;
    }

    function stamp() {
        return new Date().toISOString();
    }

    function normalizeHost(raw, options) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const hostname = clean(raw.hostname, HOSTNAME_MAX);
        const name = clean(raw.name, NAME_MAX) || hostname;
        if (!name) return null;
        const used = options && options.usedIds ? options.usedIds : new Set();
        let id = clean(raw.id, ID_MAX);
        // 显式 ID 重复时丢弃整条，而不是悄悄换一个新 ID：换了 ID，原来的链接就成孤儿了
        if (id && used.has(id)) return null;
        if (!id) id = makeHostId(used);
        used.add(id);
        const createdAt = typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
            ? raw.createdAt
            : stamp();
        return {
            id,
            name,
            hostname,
            createdAt,
            updatedAt: typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
                ? raw.updatedAt
                : createdAt
        };
    }

    // 只按 id 去重：hostname 相同的两条记录可能是改名后遗留的，交给「合并」处理，
    // 直接丢掉会让指向它的链接变成孤儿。
    function normalizeHosts(list) {
        const used = new Set();
        const result = [];
        for (const raw of Array.isArray(list) ? list : []) {
            const host = normalizeHost(raw, { usedIds: used });
            if (!host || result.some(item => item.id === host.id)) continue;
            result.push(host);
        }
        return result;
    }

    // 同名主机去重：同一台机器被多次扫描 / 导入，会以不同 id 登记成多条，
    // 界面上看起来就是「好几台 ROG_1070」。按 hostname 分组，保留创建最早的一条，
    // 返回旧 id → 保留 id 的映射，由调用方把链接的 hostId 迁过去（不会产生孤儿）。
    function dedupeHosts(list) {
        const hosts = normalizeHosts(list);
        const groups = new Map();
        for (const host of hosts) {
            const key = String(host.hostname || '').trim().toLowerCase();
            const groupKey = key || ('id:' + host.id);
            if (!groups.has(groupKey)) groups.set(groupKey, []);
            groups.get(groupKey).push(host);
        }
        const kept = [];
        const remap = new Map();
        for (const group of groups.values()) {
            group.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
            const primary = group[0];
            kept.push(primary);
            for (const duplicate of group.slice(1)) remap.set(duplicate.id, primary.id);
        }
        const order = new Map(hosts.map((host, index) => [host.id, index]));
        kept.sort((a, b) => order.get(a.id) - order.get(b.id));
        return { hosts: kept, remap };
    }

    function sameText(left, right) {
        return Boolean(left) && Boolean(right) && left.toLowerCase() === right.toLowerCase();
    }

    // 查找顺序：ID → 主机名 → 名称。主机名优先于名称，因为主机名是自动登记的硬标识。
    function findHost(hosts, query) {
        const list = Array.isArray(hosts) ? hosts : [];
        const id = clean(query && query.id, ID_MAX);
        if (id) {
            const byId = list.find(host => host.id === id);
            if (byId) return byId;
        }
        const hostname = clean(query && query.hostname, HOSTNAME_MAX);
        if (hostname) {
            const byHostname = list.find(host => sameText(host.hostname, hostname));
            if (byHostname) return byHostname;
        }
        const name = clean(query && query.name, NAME_MAX);
        if (name) {
            const byName = list.find(host => sameText(host.name, name));
            if (byName) return byName;
        }
        return null;
    }

    // 找到就复用，找不到就新建。返回 { host, created }。
    function ensureHost(hosts, input) {
        const list = Array.isArray(hosts) ? hosts : [];
        const hostname = clean(input && input.hostname, HOSTNAME_MAX);
        const name = clean(input && input.name, NAME_MAX) || hostname;
        const found = findHost(list, { id: input && input.id, hostname, name });
        if (found) {
            // 老记录只有名称时，顺手补上主机名，后续扫描才能按主机名认出来
            if (hostname && !found.hostname) {
                found.hostname = hostname;
                found.updatedAt = stamp();
            }
            return { host: found, created: false };
        }
        const host = normalizeHost({ name, hostname }, { usedIds: new Set(list.map(item => item.id)) });
        list.push(host);
        return { host, created: true };
    }

    function hostForLink(link, hosts) {
        if (!link) return null;
        return findHost(hosts, { id: link.hostId, hostname: link.device, name: link.device });
    }

    function hostLabel(link, hosts) {
        const host = hostForLink(link, hosts);
        return host ? host.name : clean(link && link.device, NAME_MAX);
    }

    // 老数据迁移：为每个带 device 的链接补建主机、回填 hostId，并删除已无用的 device。
    // 返回 { hosts, changed }；changed=false 时调用方不必写文件。
    function migrateHostRegistry(doc) {
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { hosts: [], changed: false };
        const settings = doc.settings && typeof doc.settings === 'object' && !Array.isArray(doc.settings) ? doc.settings : {};
        const before = Array.isArray(settings.hosts) ? settings.hosts : null;
        const hosts = normalizeHosts(before);
        let changed = JSON.stringify(hosts) !== JSON.stringify(before || []);
        for (const link of Array.isArray(doc.links) ? doc.links : []) {
            if (!link || typeof link !== 'object') continue;
            if (link.hostId && hosts.some(host => host.id === link.hostId)) {
                if (link.device !== undefined) {
                    delete link.device;
                    changed = true;
                }
                continue;
            }
            const device = clean(link.device, HOSTNAME_MAX);
            if (!device) {
                if (link.hostId) {
                    delete link.hostId;
                    changed = true;
                }
                continue;
            }
            const { host } = ensureHost(hosts, { name: device, hostname: device });
            if (link.hostId !== host.id) {
                link.hostId = host.id;
                changed = true;
            }
            if (link.device !== undefined) {
                delete link.device;
                changed = true;
            }
        }
        if (changed) doc.settings = { ...settings, hosts };
        return { hosts, changed };
    }

    function countLinks(hosts, links) {
        const counts = new Map();
        for (const link of Array.isArray(links) ? links : []) {
            const host = hostForLink(link, hosts);
            if (!host) continue;
            counts.set(host.id, (counts.get(host.id) || 0) + 1);
        }
        return counts;
    }

    return {
        NAME_MAX, HOSTNAME_MAX, ID_MAX,
        makeHostId, normalizeHost, normalizeHosts, findHost, ensureHost,
        hostForLink, hostLabel, migrateHostRegistry, countLinks, dedupeHosts
    };
});
