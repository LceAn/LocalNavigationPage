/* 在线共享配置。保留本机草稿，使用版本检查合并不同设备的修改。 */
function sameNavigationValue(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}

// 先规划整批变更，再处理引用。模型可能排在所属服务之前，或与另一台设备碰巧同名同号。
function planNavigationMoves(base, local, remote, moves) {
    const existing = new Set(base.links.map(item => item.ID));
    const occupied = new Map(remote.links.map(item => [item.ID, item]));
    const reserved = new Set(moves.values());
    let highest = 0;
    for (const config of [base, local, remote]) {
        for (const link of config.links) highest = Math.max(highest, link.ID);
    }
    const dependents = new Map();
    const queue = [];
    for (const item of local.links) {
        if (existing.has(item.ID) || moves.has(item.ID) || !occupied.has(item.ID)) continue;
        if (reserved.has(item.ID) || !sameNavigationValue(item, occupied.get(item.ID))) {
            queue.push(item.ID);
        } else if (item.serviceId != null) {
            const parent = String(item.serviceId);
            if (!dependents.has(parent)) dependents.set(parent, []);
            dependents.get(parent).push(item.ID);
        }
    }
    queue.push(...moves.keys());
    for (let index = 0; index < queue.length; index++) {
        const id = queue[index];
        if (!moves.has(id)) {
            if (!Number.isSafeInteger(++highest)) throw new Error('无法分配新编号，草稿已保留');
            moves.set(id, highest);
        }
        const children = dependents.get(String(id));
        if (children) {
            dependents.delete(String(id));
            for (const child of children) queue.push(child);
        }
    }
}

function remapNavigationReferences(data, moves) {
    if (!moves.size) return data;
    const ref = value => {
        if (typeof value === 'number') return moves.get(value) ?? value;
        if (typeof value === 'string' && String(Number(value)) === value && moves.has(Number(value))) {
            return String(moves.get(Number(value)));
        }
        return value;
    };
    const settings = { ...data.settings };
    if (settings.customTileOrder) {
        settings.customTileOrder = Object.fromEntries(Object.entries(settings.customTileOrder)
            .map(([key, ids]) => [key, Array.isArray(ids) ? ids.map(ref) : ids]));
    }
    return {
        ...data,
        settings,
        links: data.links.map(item => {
            const next = { ...item, ID: ref(item.ID) };
            if (item.serviceId != null) next.serviceId = ref(item.serviceId);
            return next;
        })
    };
}

function mergeNavigationConfig(base, local, remote, moves = new Map()) {
    planNavigationMoves(base, local, remote, moves);
    local = remapNavigationReferences(local, moves);
    const equal = sameNavigationValue;
    function mergeFields(before, ours, theirs, label, categories = false) {
        const merged = { ...theirs };
        for (const key of new Set([...Object.keys(before), ...Object.keys(ours)])) {
            if (equal(before[key], ours[key])) continue;
            if (categories && ['customTileOrder', 'customCategoryIcons'].includes(key)
                && ours[key] && theirs[key] && [before[key] ?? {}, ours[key], theirs[key]]
                    .every(value => typeof value === 'object' && !Array.isArray(value))) {
                merged[key] = mergeFields(before[key] ?? {}, ours[key], theirs[key], label);
                continue;
            }
            if (!equal(before[key], theirs[key]) && !equal(ours[key], theirs[key])) {
                throw new Error('「' + label + '」已在其他设备修改，请保留草稿后刷新合并');
            }
            if (Object.hasOwn(ours, key)) Object.defineProperty(merged, key, {
                value: ours[key], enumerable: true, configurable: true, writable: true
            });
            else delete merged[key];
        }
        return merged;
    }
    const before = new Map(base.links.map(item => [item.ID, item]));
    const ours = new Map(local.links.map(item => [item.ID, item]));
    const result = new Map(remote.links.map(item => [item.ID, item]));
    for (const id of new Set([...before.keys(), ...ours.keys()])) {
        const previous = before.get(id);
        const current = ours.get(id);
        const latest = result.get(id);
        if (equal(previous, current)) continue;
        if (!latest || !current) {
            if (previous && latest && !equal(previous, latest)) throw new Error('「' + previous.name + '」已有更新，删除操作已保留为草稿');
            if (previous && !latest && current) throw new Error('「' + previous.name + '」已被其他设备删除，修改已保留为草稿');
            if (current) result.set(id, current);
            else result.delete(id);
        } else {
            result.set(id, mergeFields(previous || {}, current, latest, current.name));
        }
    }
    return {
        links: [...result.values()],
        settings: mergeFields(base.settings || {}, local.settings || {}, remote.settings || {}, '分类设置', true)
    };
}

(function () {
    const sharedKeys = ['customCategories', 'customCategoryIcons', 'customCategoryOrder', 'customTileOrder', 'hiddenCatalogKeys', 'networkEnvironments', 'hosts'];
    let base = null;
    let sourceReady = false;
    let busy = false;
    let generation = 0;
    let timer = null;
    let dirty = false;
    // 服务已确认而本机存储暂时写不下时，仅重试落盘。避免在下一次 409 后重复创建条目。
    let acknowledged = null;
    let uncertain = null;
    const clone = value => JSON.parse(JSON.stringify(value));
    function status(text, state = 'online') {
        const element = document.getElementById('server-sync-status');
        element.textContent = text;
        element.dataset.state = state;
        const retry = state === 'error' || state === 'offline';
        document.getElementById('server-retry').hidden = !retry;
        const badge = document.getElementById('settings-sync');
        if (badge) {
            badge.hidden = false;
            badge.dataset.state = state;
            badge.title = '快捷方式和分组 · ' + text;
            badge.textContent = ({ online: '已同步', saving: '保存中', offline: '仅本机', error: '草稿待同步' })[state] || text;
        }
        const button = document.getElementById('settings-sync-retry');
        if (button) button.hidden = !retry;
    }
    function defaultSharedSetting(key) {
        if (key === 'networkEnvironments') return getDefaultNetworkEnvironments();
        if (key === 'hosts') return [];
        return ['customCategories', 'customCategoryOrder', 'hiddenCatalogKeys'].includes(key) ? [] : {};
    }
    function snapshot() {
        return clone({ links, settings: Object.fromEntries(sharedKeys.map(key => [key, getSetting(key, defaultSharedSetting(key))])) });
    }
    function applySnapshot(data, { persisted, pending = false, moves, recovery } = {}) {
        const normalized = normalizeLinks(data.links);
        const patch = Object.fromEntries(sharedKeys.map(key => [key, data.settings?.[key] ?? defaultSharedSetting(key)]));
        patch[LINKS_STORAGE_KEY] = { links: normalized };
        patch.navigationDirty = pending;
        if (persisted) {
            patch.navigationServerBase = clone(persisted);
            patch.serverSyncedRevision = persisted.revision;
        }
        if (recovery) patch.navigationRecovery = recovery;
        if (moves?.size) {
            // 最近访问、使用频率与线路偏好只存本机。在原映射上取值，避免 3→4、4→5 相互覆盖。
            for (const key of ['recentLinks', 'linkVisitCounts', 'linkDefaultUrls', 'lastUsedLinkUrls']) {
                const current = getSetting(key, {});
                if (!current || typeof current !== 'object' || Array.isArray(current)) continue;
                const next = { ...current };
                for (const id of moves.keys()) delete next[id];
                for (const [id, dest] of moves) {
                    if (Object.hasOwn(current, id)) next[dest] = current[id];
                }
                patch[key] = next;
            }
        }
        if (!setSettingsBatch(patch)) throw new Error('本机空间不足，草稿已保留。请释放空间后重试');
        links = normalized;
        if (persisted) {
            base = patch.navigationServerBase;
            dirty = pending;
            acknowledged = null;
            uncertain = null;
            if (!pending) window.allowEmptyNavigationSave = false;
        }
        window.dispatchEvent(new Event('navigation-config-applied'));
    }

    function finishWrite() {
        const { sent, saved, generationAtSend, moves } = acknowledged;
        const pending = generation !== generationAtSend;
        const finalMoves = new Map(moves);
        let next = saved;
        if (pending) {
            // 响应返回之前，用户还可能给新链接分配了服务器刚占用的编号。
            const current = snapshot();
            planNavigationMoves(sent, current, saved, finalMoves);
            next = mergeNavigationConfig(remapNavigationReferences(sent, moves),
                remapNavigationReferences(current, finalMoves), saved);
        }
        applySnapshot(next, { persisted: saved, pending, moves: finalMoves });
        render();
        status(dirty ? '正在保存新的修改' : '已保存到服务器', dirty ? 'saving' : 'online');
    }
    function render() {
        renderLinksByCategory(links);
        renderRecentLinks(links);
        renderLinksInSettingsIfVisible(links);
        window.updateCategoryDatalist?.();
        window.updateStorageInfo?.();
        restartStatusMonitor();
    }
    async function readConfig() {
        const response = await fetch('api/config', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        if (!response.ok) throw new Error('服务连接失败');
        const data = await response.json();
        if (!Array.isArray(data.links) || !data.revision) throw new Error('服务器配置格式异常');
        return data;
    }
    async function writeConfig(data, revision, allowEmpty = false) {
        const headers = { 'Content-Type': 'application/json', 'If-Match': revision };
        // 主动清空全部链接时显式声明，服务端默认拒绝「非空 → 空」的覆盖
        if (allowEmpty) headers['X-Allow-Empty'] = '1';
        return fetch('api/config', {
            method: 'PUT', headers,
            body: JSON.stringify(data), signal: AbortSignal.timeout(10000)
        });
    }
    // 换号后的 PUT 可能已成功但响应丢失。先核对远端，避免再次分配编号。
    async function reconcileWrite() {
        if (!uncertain) return;
        const remote = await readConfig();
        const { payload, expected, ...attempt } = uncertain;
        if (remote.revision !== expected) {
            const matches = sameNavigationValue(payload.links, remote.links)
                && Object.entries(payload.settings).every(([key, value]) => sameNavigationValue(value, remote.settings?.[key]));
            if (!matches) throw new Error('服务器又有更新，草稿已保留。请刷新后核对两份数据');
            acknowledged = { ...attempt, saved: remote };
        }
        uncertain = null;
    }

    let readyRetries = 0;
    async function flush() {
        clearTimeout(timer);
        if (busy || !dirty) return;
        // 等待初次加载完成，并要求一份带版本的服务端基线，才能安全合并本机草稿。
        if (!sourceReady || !base?.revision) {
            if (readyRetries < 5) {
                readyRetries += 1;
                timer = setTimeout(flush, 600);
            } else {
                status('尚无可合并的服务器版本，草稿已保留。连接后请点刷新并核对', 'offline');
            }
            return;
        }
        readyRetries = 0;
        busy = true;
        const saveGeneration = generation;
        const initialRevision = base.revision;
        try {
            status('正在保存', 'saving');
            await reconcileWrite();
            if (!acknowledged) {
                const local = snapshot();
                const moves = new Map();
                const allowEmpty = window.allowEmptyNavigationSave === true;
                let payload = local;
                let response = await writeConfig(payload, base.revision, allowEmpty);
                if (response.status === 409) {
                    const remote = await readConfig();
                    payload = mergeNavigationConfig(base, local, remote, moves);
                    if (moves.size) uncertain = {
                        sent: local, moves, payload, expected: remote.revision, generationAtSend: saveGeneration
                    };
                    response = await writeConfig(payload, remote.revision, allowEmpty);
                }
                if (!response.ok && response.status >= 400 && response.status < 500) uncertain = null;
                if (!response.ok) throw new Error(response.status === 409 ? '其他设备正在更新，草稿已保留，请重试' : '保存暂未完成，草稿已保留，请重试');
                const saved = await response.json();
                if (!saved.revision) throw new Error('保存状态未知，草稿已保留');
                uncertain = null;
                acknowledged = { sent: local, saved: { ...payload, revision: saved.revision }, generationAtSend: saveGeneration, moves };
            }
            finishWrite();
        } catch (error) {
            status(error.message.includes('草稿') || error.message.includes('其他设备') ? error.message : '连接中断，修改已暂存 · 恢复后自动重试', 'error');
            if (!acknowledged) setSetting('navigationDirty', true);
        } finally {
            busy = false;
            if (dirty && !acknowledged && (generation !== saveGeneration || base?.revision !== initialRevision)) {
                timer = setTimeout(flush, 350);
            }
        }
    }
    window.flushNavigationChanges = flush;
    window.serverConfigLoaded = false;
    window.loadNavigationSource = async () => {
        const stored = getSetting(LINKS_STORAGE_KEY, null);
        const storedBase = getSetting('navigationServerBase', null);
        const hasStoredBase = storedBase?.revision && Array.isArray(storedBase.links);
        dirty = Boolean(getSetting('navigationDirty', false));
        try {
            const remote = await readConfig();
            if (dirty && stored && hasStoredBase) {
                base = storedBase;
                links = loadStoredLinks(remote.links);
                status('正在同步本机草稿', 'saving');
                timer = setTimeout(flush, 400);
            } else {
                const recovery = stored && (!getSetting('serverSyncedRevision', '') || dirty)
                    ? { links: Array.isArray(stored) ? stored : stored.links, settings: snapshot().settings }
                    : null;
                applySnapshot(remote, { persisted: remote, recovery });
                status('已连接 · 修改自动保存');
            }
            window.serverConfigLoaded = true;
            document.getElementById('server-recover').hidden = !getSetting('navigationRecovery', null);
            return { ok: true, json: async () => remote };
        } catch (error) {
            if (stored && hasStoredBase) base = storedBase;
            if (error.message?.includes('草稿')) status(error.message, 'error');
            else status('当前为本机模式 · 使用 npm run serve 启动在线管理', 'offline');
            for (const path of ['data/links.json', 'data/links.json.default']) {
                try {
                    const response = await fetch(path, { cache: 'no-store' });
                    if (!response.ok) continue;
                    const data = await response.json();
                    if (!Array.isArray(data.links)) continue;
                    return { ok: true, json: async () => data };
                } catch { /* 继续读取兼容模板 */ }
            }
            return { ok: true, json: async () => ({ links: fallbackLinks }) };
        } finally {
            sourceReady = true;
        }
    };
    window.markNavigationDirty = () => {
        dirty = true;
        generation += 1;
        setSetting('navigationDirty', true);
        status('正在保存', 'saving');
        clearTimeout(timer);
        timer = setTimeout(flush, 350);
    };
    window.navigationSettingChanged = key => {
        if (sharedKeys.includes(key)) window.markNavigationDirty();
    };
    window.refreshNavigationFromServer = async (force = false) => {
        if (!sourceReady || busy || (dirty && !force) || document.querySelector('.modal-overlay.show, #resource-detail-dialog[open]')) return;
        if (force && dirty && !confirm('读取服务器版本会替换当前未保存的修改，继续？')) return;
        busy = true;
        const refreshGeneration = generation;
        try {
            const remote = await readConfig();
            if (generation !== refreshGeneration) return;
            if (remote.revision !== base?.revision || force) {
                applySnapshot(remote, { persisted: remote, recovery: force && dirty ? snapshot() : null });
                document.getElementById('server-recover').hidden = !getSetting('navigationRecovery', null);
                render();
            }
            status('已同步 · 修改自动保存');
        } catch (error) {
            if (error.message?.includes('草稿')) status(error.message, 'error');
            else status('服务暂未连接 · 本机配置已保留', 'offline');
        }
        finally {
            busy = false;
            if (dirty && generation !== refreshGeneration) timer = setTimeout(flush, 350);
        }
    };
    document.addEventListener('DOMContentLoaded', () => {
        const retry = () => dirty ? flush() : window.refreshNavigationFromServer();
        document.getElementById('server-retry').addEventListener('click', retry);
        document.getElementById('settings-sync-retry')?.addEventListener('click', retry);
        document.getElementById('server-pull').addEventListener('click', () => window.refreshNavigationFromServer(true));
        document.getElementById('server-recover').addEventListener('click', () => {
            const recovery = getSetting('navigationRecovery', null);
            if (!recovery || !confirm('将保留的本机草稿恢复为当前配置并自动保存到服务器？')) return;
            try { applySnapshot(recovery, { pending: true }); }
            catch (error) { status(error.message, 'error'); return; }
            acknowledged = null;
            uncertain = null;
            window.markNavigationDirty();
            render();
        });
        window.addEventListener('online', () => dirty ? flush() : window.refreshNavigationFromServer());
        window.addEventListener('focus', () => { if (!document.hidden) dirty ? flush() : window.refreshNavigationFromServer(); });
        setInterval(() => { if (!document.hidden) dirty ? flush() : window.refreshNavigationFromServer(); }, 15000);
    });
})();
