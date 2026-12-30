/* home-grid.js — 首页图标网格（v1.94）
 *
 * 对标 iTab 的图标墙，补齐「设置」与「编辑」两件事：
 *   设置：排序（最常访问 / 最近打开 / 手动）、数量、是否显示名称、图标大小、每行数量
 *   编辑：编辑模式内拖拽排序、逐个移除、从全部链接里添加、右键菜单
 *
 * 数据存在 homeFeatureSettings（本地，不跨设备同步）：
 *   homeGridSort / homeGridLimit / homeGridShowName / homeGridSize / homeGridColumns
 *   homeGridOrder（手动顺序）/ homeGridHidden（从网格移除的 ID，不影响链接本身）
 */
(function (global) {
    'use strict';

    const DEFAULTS = {
        show: true,
        limit: 12,
        sort: 'visits',
        showName: true,
        size: 'md',
        columns: 0
    };
    const SIZE_CLASS = { sm: 'size-sm', md: '', lg: 'size-lg' };
    let editing = false;
    let dragId = '';

    function readSettings() {
        const saved = typeof loadHomeFeatureSettings === 'function' ? loadHomeFeatureSettings() : {};
        const limit = Number(saved.iconGridLimit ?? DEFAULTS.limit);
        return {
            show: saved.showIconGrid !== false,
            limit: Number.isFinite(limit) && limit >= 0 ? limit : DEFAULTS.limit,
            sort: ['visits', 'recent', 'manual'].includes(saved.iconGridSort) ? saved.iconGridSort : DEFAULTS.sort,
            showName: saved.iconGridShowName !== false,
            size: SIZE_CLASS[saved.iconGridSize] !== undefined ? saved.iconGridSize : DEFAULTS.size,
            columns: [0, 4, 6, 8].includes(Number(saved.iconGridColumns)) ? Number(saved.iconGridColumns) : DEFAULTS.columns,
            order: Array.isArray(saved.iconGridOrder) ? saved.iconGridOrder.map(String) : [],
            hidden: Array.isArray(saved.iconGridHidden) ? saved.iconGridHidden.map(String) : []
        };
    }

    function save(patch) {
        if (typeof saveHomeFeatureSettings === 'function') saveHomeFeatureSettings(patch);
        syncControls();
    }

    function visitCounts() {
        try {
            return (typeof getSetting === 'function' ? getSetting('linkVisitCounts', {}) : {}) || {};
        } catch {
            return {};
        }
    }

    function recentIndex() {
        // recent 是 { url: ts }，映射回链接：取该链接所有地址里最新的时间
        const recent = typeof getRecentLinks === 'function' ? getRecentLinks() : {};
        const map = new Map();
        for (const url of Object.keys(recent)) map.set(url, Number(recent[url]) || 0);
        return map;
    }

    function lastUsedOf(item, recent) {
        let latest = 0;
        for (const url of (typeof getSafeLinkUrls === 'function' ? getSafeLinkUrls(item) : [])) {
            latest = Math.max(latest, recent.get(url.address) || 0);
        }
        return latest;
    }

    function pickItems(items, settings) {
        const counts = visitCounts();
        const recent = recentIndex();
        const hidden = new Set(settings.hidden);
        const order = new Map(settings.order.map((id, index) => [id, index]));
        const decorated = items
            .map((item, index) => ({
                item,
                index,
                id: String(item.ID),
                visits: Number(counts[String(item.ID)] || 0),
                lastUsed: lastUsedOf(item, recent)
            }))
            .filter(entry => !hidden.has(entry.id));

        if (settings.sort === 'recent') {
            decorated.sort((a, b) => (b.lastUsed - a.lastUsed) || (b.visits - a.visits) || (a.index - b.index));
        } else if (settings.sort === 'manual') {
            decorated.sort((a, b) => {
                const left = order.has(a.id) ? order.get(a.id) : Number.MAX_SAFE_INTEGER;
                const right = order.has(b.id) ? order.get(b.id) : Number.MAX_SAFE_INTEGER;
                return (left - right) || (a.index - b.index);
            });
        } else {
            decorated.sort((a, b) => (b.visits - a.visits) || (a.index - b.index));
        }
        const picked = settings.limit > 0 ? decorated.slice(0, settings.limit) : decorated;
        return picked.map(entry => entry.item);
    }

    function firstLetter(name) {
        return String(name || '?').trim().charAt(0).toUpperCase() || '?';
    }

    function buildTile(item, address) {
        const tile = document.createElement('span');
        tile.className = 'home-icon-tile';
        if (typeof paintLinkFallback === 'function') paintLinkFallback(tile, item);
        else tile.textContent = firstLetter(item.name);

        const sources = typeof buildLinkIconSources === 'function'
            ? buildLinkIconSources(item, address, {
                mode: typeof getSetting === 'function' ? getSetting('linkIconMode', 'auto') : 'auto',
                faviconProvider: typeof getSetting === 'function' ? getSetting('faviconProvider', 'google') : 'google',
                isRemote: typeof getUrlChoiceMeta === 'function' && address
                    ? getUrlChoiceMeta({ address }).type === 'remote'
                    : false,
                cacheBust: typeof getLinkIconCacheBust === 'function' ? getLinkIconCacheBust() : 0
            })
            : [];

        if (sources.length) {
            const img = new Image();
            img.alt = '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.width = 28;
            img.height = 28;
            let index = 0;
            const tryNext = () => {
                if (index >= sources.length) { img.remove(); return; }
                img.src = sources[index++].src;
            };
            img.addEventListener('load', () => {
                tile.textContent = '';
                tile.classList.add('has-icon');
                if (!img.isConnected) tile.append(img);
            });
            img.addEventListener('error', tryNext);
            tryNext();
        }
        return tile;
    }

    function openItem(item, anchor) {
        const kind = typeof getNavigationItemKind === 'function' ? getNavigationItemKind(item) : '';
        if (['ai', 'mcp'].includes(kind) && !String(item.model || '').trim() && typeof openResourceDetails === 'function') {
            openResourceDetails(item, anchor);
            return;
        }
        const preferred = typeof getPreferredUrlInfo === 'function' ? getPreferredUrlInfo(item) : null;
        if (preferred && preferred.address && typeof openLinkUrl === 'function') {
            openLinkUrl(item, preferred.address);
        }
    }

    // ---------- 编辑态 ----------
    function moveInOrder(settings, dragIdValue, targetId, after) {
        const current = settings.order.length
            ? settings.order.slice()
            : pickItems(getNavigationItems(), settings).map(item => String(item.ID));
        const without = current.filter(id => id !== dragIdValue);
        const targetIndex = without.indexOf(targetId);
        if (targetIndex === -1) without.push(dragIdValue);
        else without.splice(targetIndex + (after ? 1 : 0), 0, dragIdValue);
        return without;
    }

    function makeDraggable(button, item, settings) {
        button.draggable = true;
        button.addEventListener('dragstart', event => {
            dragId = String(item.ID);
            button.classList.add('is-dragging');
            if (event.dataTransfer) {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', dragId);
            }
        });
        button.addEventListener('dragend', () => {
            dragId = '';
            button.classList.remove('is-dragging');
        });
        button.addEventListener('dragover', event => {
            if (!dragId || dragId === String(item.ID)) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            button.classList.add('is-drop-target');
        });
        button.addEventListener('dragleave', () => button.classList.remove('is-drop-target'));
        button.addEventListener('drop', event => {
            if (!dragId || dragId === String(item.ID)) return;
            event.preventDefault();
            button.classList.remove('is-drop-target');
            const rect = button.getBoundingClientRect();
            const after = event.clientX > rect.left + rect.width / 2;
            const nextOrder = moveInOrder(settings, dragId, String(item.ID), after);
            save({ iconGridOrder: nextOrder, iconGridSort: 'manual' });
            render();
        });
    }

    function removeFromGrid(item) {
        const settings = readSettings();
        save({ iconGridHidden: [...new Set([...settings.hidden, String(item.ID)])] });
        render();
    }

    function copyAddress(address) {
        const done = () => global.showMessage?.('已复制链接', 'success');
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(address).then(done, () => {});
            return;
        }
        const helper = document.createElement('textarea');
        helper.value = address;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.append(helper);
        helper.select();
        document.execCommand('copy');
        helper.remove();
        done();
    }

    function buildRemoveButton(item) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'home-icon-remove';
        remove.title = '从网格移除（不影响链接）';
        remove.setAttribute('aria-label', `从网格移除 ${item.name}`);
        const icon = document.createElement('i');
        icon.className = 'ri-close-line';
        icon.setAttribute('aria-hidden', 'true');
        remove.append(icon);
        remove.addEventListener('click', event => {
            event.stopPropagation();
            const settings = readSettings();
            save({ iconGridHidden: [...new Set([...settings.hidden, String(item.ID)])] });
            render();
        });
        return remove;
    }

    function buildAddButton(items, settings) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'home-icon home-icon-add';
        button.title = '添加图标';
        const tile = document.createElement('span');
        tile.className = 'home-icon-tile';
        const icon = document.createElement('i');
        icon.className = 'ri-add-line';
        icon.setAttribute('aria-hidden', 'true');
        tile.append(icon);
        const label = document.createElement('span');
        label.className = 'home-icon-name';
        label.textContent = '添加';
        button.append(tile, label);
        button.addEventListener('click', () => openAddPanel(items, settings));
        return button;
    }

    function closeAddPanel() {
        document.getElementById('home-grid-add-panel')?.remove();
    }

    function openAddPanel(items, settings) {
        closeAddPanel();
        const grid = document.getElementById('home-icon-grid');
        if (!grid) return;
        const picked = new Set(pickItems(items, settings).map(item => String(item.ID)));
        const hidden = new Set(settings.hidden);
        const candidates = items.filter(item => !picked.has(String(item.ID)) && !hidden.has(String(item.ID)));
        const panel = document.createElement('div');
        panel.id = 'home-grid-add-panel';
        panel.className = 'home-grid-add-panel';
        const head = document.createElement('div');
        head.className = 'home-grid-add-head';
        const title = document.createElement('strong');
        title.textContent = candidates.length ? `添加图标（${candidates.length} 个可选）` : '全部链接都已在网格里';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'home-grid-add-close';
        close.textContent = '关闭';
        close.addEventListener('click', closeAddPanel);
        head.append(title, close);
        panel.append(head);
        if (candidates.length) {
            const list = document.createElement('div');
            list.className = 'home-grid-add-list';
            candidates.slice(0, 60).forEach(item => {
                const option = document.createElement('button');
                option.type = 'button';
                option.className = 'home-grid-add-item';
                option.append(buildTile(item, typeof getPreferredUrlInfo === 'function' ? getPreferredUrlInfo(item)?.address || '' : ''));
                const name = document.createElement('span');
                name.textContent = item.name || '未命名';
                option.append(name);
                option.addEventListener('click', () => {
                    const current = readSettings();
                    const order = current.order.length
                        ? current.order.slice()
                        : pickItems(items, current).map(entry => String(entry.ID));
                    const nextOrder = [...order, String(item.ID)];
                    // 刚添加的图标必须可见：数量上限不够就抬到当前条数
                    save({
                        iconGridOrder: nextOrder,
                        iconGridSort: 'manual',
                        iconGridLimit: Math.max(current.limit, nextOrder.length)
                    });
                    closeAddPanel();
                    render();
                });
                list.append(option);
            });
            panel.append(list);
        }
        grid.after(panel);
    }

    // ---------- 渲染 ----------
    function render() {
        const grid = document.getElementById('home-icon-grid');
        if (!grid) return;
        const settings = readSettings();
        grid.classList.toggle('is-editing', editing);
        grid.classList.toggle('hide-name', !settings.showName);
        grid.classList.toggle('size-sm', settings.size === 'sm');
        grid.classList.toggle('size-lg', settings.size === 'lg');
        grid.classList.remove('cols-4', 'cols-6', 'cols-8');
        if (settings.columns) grid.classList.add('cols-' + settings.columns);

        if (!settings.show) {
            grid.hidden = true;
            grid.replaceChildren();
            closeAddPanel();
            return;
        }

        const items = typeof getNavigationItems === 'function' ? getNavigationItems() : [];
        if (!items.length) {
            grid.hidden = true;
            return;
        }

        const picked = pickItems(items, settings);
        grid.replaceChildren();
        const fragment = document.createDocumentFragment();
        picked.forEach(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'home-icon';
            button.title = item.name || '';
            button.setAttribute('aria-label', item.name || '未命名');
            button.dataset.linkId = String(item.ID);
            const preferred = typeof getPreferredUrlInfo === 'function' ? getPreferredUrlInfo(item) : null;
            button.append(buildTile(item, preferred?.address || ''));
            const label = document.createElement('span');
            label.className = 'home-icon-name';
            label.textContent = item.name || '未命名';
            button.append(label);
            button.addEventListener('click', event => {
                // 编辑态下点图标不跳转，避免误触
                if (editing) {
                    event.preventDefault();
                    global.homeWidgetEditor?.openGrid();
                    return;
                }
                openItem(item, button);
            });
            button.addEventListener('contextmenu', event => {
                event.preventDefault();
                event.stopPropagation();
                const preferredNow = typeof getPreferredUrlInfo === 'function' ? getPreferredUrlInfo(item) : null;
                const address = preferredNow?.address || '';
                const items = [];
                if (address && address !== '#') {
                    items.push({ label: '打开', icon: 'ri-external-link-line', onClick: () => openItem(item, button) });
                    items.push({ label: '复制链接', icon: 'ri-file-copy-line', onClick: () => copyAddress(address) });
                    items.push({ separator: true });
                }
                items.push({ label: '从网格移除', icon: 'ri-close-circle-line', danger: true, onClick: () => removeFromGrid(item) });
                items.push({ label: '编辑图标', icon: 'ri-edit-line', onClick: enterEdit });
                global.showContextMenu?.(items, event.clientX, event.clientY);
            });
            if (editing) {
                button.append(buildRemoveButton(item));
                makeDraggable(button, item, settings);
            }
            fragment.append(button);
        });
        if (editing) fragment.append(buildAddButton(items, settings));
        grid.append(fragment);
        grid.hidden = false;
        ensureToolbar();
    }

    // 编辑入口内嵌在网格右上角：平时隐形，鼠标移到网格上才浮现一个铅笔图标，
    // 与站内其它图标按钮同一套玻璃质感，不再单独浮一个胶囊按钮。
    function ensureToolbar() {
        const grid = document.getElementById('home-icon-grid');
        if (!grid) return;
        let button = document.getElementById('home-grid-edit');
        if (!button) {
            button = document.createElement('button');
            button.id = 'home-grid-edit';
            button.type = 'button';
            button.className = 'home-grid-edit';
            grid.append(button);
        }
        button.replaceChildren();
        const icon = document.createElement('i');
        icon.className = editing ? 'ri-check-line' : 'ri-edit-line';
        icon.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = editing ? '完成' : '';
        button.append(icon, label);
        button.title = editing ? '完成编辑' : '编辑首页（组件与图标）';
        button.setAttribute('aria-label', button.title);
        button.classList.toggle('is-done', editing);
        button.onclick = () => setEditing(!editing);
    }

    function setEditing(value) {
        if (editing === Boolean(value)) return;
        editing = Boolean(value);
        document.body.classList.toggle('home-editing', editing);
        if (!editing) closeAddPanel();
        render();
        global.homeWidgetEditor?.setEditing(editing);
    }

    function enterEdit() {
        setEditing(true);
    }

    function bindSettings() {
        const bindToggle = (id, patch) => {
            const input = document.getElementById(id);
            if (!input) return;
            input.addEventListener('change', () => {
                save(patch(input));
                render();
                ensureToolbar();
            });
        };
        const bindSelect = (id, patch) => {
            const select = document.getElementById(id);
            if (!select) return;
            select.addEventListener('change', () => {
                save(patch(select.value));
                render();
            });
        };
        bindToggle('show-home-icon-grid', input => ({ showIconGrid: input.checked }));
        bindToggle('home-icon-grid-show-name', input => ({ iconGridShowName: input.checked }));
        bindSelect('home-icon-grid-limit', value => ({ iconGridLimit: Number(value) }));
        bindSelect('home-icon-grid-sort', value => ({ iconGridSort: value }));
        bindSelect('home-icon-grid-size', value => ({ iconGridSize: value }));
        bindSelect('home-icon-grid-columns', value => ({ iconGridColumns: Number(value) }));
    }

    function syncControls() {
        const settings = readSettings();
        const set = (id, value, prop = 'value') => {
            const el = document.getElementById(id);
            if (el) el[prop] = value;
        };
        set('show-home-icon-grid', settings.show, 'checked');
        set('home-icon-grid-show-name', settings.showName, 'checked');
        set('home-icon-grid-limit', String(settings.limit));
        set('home-icon-grid-sort', settings.sort);
        set('home-icon-grid-size', settings.size);
        set('home-icon-grid-columns', String(settings.columns));
    }

    function bind() {
        bindSettings();
        syncControls();
        global.addEventListener('navigation-config-applied', () => {
            syncControls();
            render();
            ensureToolbar();
        });
        global.addEventListener('storage', event => {
            if (event.key === 'lnp:settings') { syncControls(); render(); }
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) render();
        });
        // 首页空白处右键：接管浏览器菜单，给网格自己的操作
        document.addEventListener('contextmenu', event => {
            if (document.body.classList.contains('navigation-open')) return;
            if (event.target.closest('input, textarea, select, .link-card, .home-icon, .home-context-menu, .ctx-menu, #navigation-view, #settings-container, .resource-dialog, .widget-editor, .widget-dock, dialog')) return;
            event.preventDefault();
            const items = getNavigationItems();
            global.showContextMenu?.([
                { label: '添加图标', icon: 'ri-add-line', onClick: () => {
                    if (!readSettings().show) save({ showIconGrid: true });
                    enterEdit();
                    render();
                    openAddPanel(items, readSettings());
                } },
                { label: '编辑首页布局', icon: 'ri-edit-line', onClick: enterEdit },
                { separator: true },
                { label: '打开设置', icon: 'ri-settings-3-line', onClick: () => document.getElementById('open-settings')?.click() },
                { label: '刷新页面', icon: 'ri-refresh-line', onClick: () => global.location.reload() }
            ], event.clientX, event.clientY);
        });
    }

    global.renderHomeIconGrid = render;
    global.setHomeEditing = setEditing;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            bind();
            setTimeout(() => { render(); ensureToolbar(); }, 350);
        });
    } else {
        bind();
        setTimeout(() => { render(); ensureToolbar(); }, 350);
    }
})(typeof window !== 'undefined' ? window : globalThis);
