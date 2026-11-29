/* view-tabs.js — 视图标签配置与嵌入页面（v1.69）
 *
 * 面板顶部的筛选标签（全部 / 网站与服务 / 端口服务 / AI / MCP / Skills）
 * 支持隐藏、排序；还可以添加自定义「嵌入页面」，直接在本面板用 iframe 显示，
 * 不再跳转新网页（例如 Uptime Kuma 监控页）。
 *
 * 配置存 settings.viewTabs = { order: [...], hidden: [...], embeds: [{ id, name, url }] }
 * 内置标签 id 与 kind 一致；'all' 固定显示、不可删除。
 * 依赖：storage.js（getSetting/setSetting）、links-data.js（isSafeUrl/escapeHTML/linkTargetAttr）。
 */
(function (global) {
    'use strict';

    var VIEW_TAB_BUILTINS = [
        { id: 'all', kind: '', label: '全部' },
        { id: 'site', kind: 'site', label: '网站与服务' },
        { id: 'service', kind: 'service', label: '端口服务' },
        { id: 'ai', kind: 'ai', label: 'AI' },
        { id: 'mcp', kind: 'mcp', label: 'MCP' },
        { id: 'skill', kind: 'skill', label: 'Skills' }
    ];
    var VIEW_TAB_MAX_EMBEDS = 8;
    var VIEW_TAB_NAME_MAX = 20;
    var VIEW_TAB_SETTING_KEY = 'viewTabs';

    // 当前激活的标签 id（'all' 或 embed_xxx）；navigationKind 仍由 navigation.js 维护
    var activeViewTabId = 'all';

    function normalizeEmbed(raw) {
        if (!raw || typeof raw !== 'object') return null;
        var url = String(raw.url || '').trim();
        if (!isSafeUrl(url, ['http:', 'https:'])) return null;
        var name = String(raw.name || '').trim().slice(0, VIEW_TAB_NAME_MAX) || '嵌入页面';
        var id = /^embed_[a-z0-9]+$/i.test(String(raw.id || '')) ? String(raw.id) : 'embed_' + Math.random().toString(36).slice(2, 10);
        return { id: id, name: name, url: url };
    }

    // 容错归一化：未知 id 丢弃、重复去重、内置项缺失补回末尾、『全部』永不在 hidden 里
    function normalizeViewTabSettings(raw) {
        var source = raw && typeof raw === 'object' ? raw : {};
        var embeds = (Array.isArray(source.embeds) ? source.embeds : [])
            .map(normalizeEmbed)
            .filter(Boolean)
            .slice(0, VIEW_TAB_MAX_EMBEDS);
        var validIds = {};
        VIEW_TAB_BUILTINS.forEach(function (item) { validIds[item.id] = true; });
        embeds.forEach(function (item) { validIds[item.id] = true; });

        var order = [];
        (Array.isArray(source.order) ? source.order : []).forEach(function (id) {
            id = String(id || '');
            if (validIds[id] && order.indexOf(id) < 0) order.push(id);
        });
        VIEW_TAB_BUILTINS.forEach(function (item) {
            if (order.indexOf(item.id) < 0) order.push(item.id);
        });
        embeds.forEach(function (item) {
            if (order.indexOf(item.id) < 0) order.push(item.id);
        });

        var hidden = [];
        (Array.isArray(source.hidden) ? source.hidden : []).forEach(function (id) {
            id = String(id || '');
            if (id !== 'all' && validIds[id] && hidden.indexOf(id) < 0) hidden.push(id);
        });

        return { order: order, hidden: hidden, embeds: embeds };
    }

    function getViewTabSettings() {
        return normalizeViewTabSettings(getSetting(VIEW_TAB_SETTING_KEY, null));
    }

    function saveViewTabSettings(next) {
        var normalized = normalizeViewTabSettings(next);
        setSetting(VIEW_TAB_SETTING_KEY, normalized);
        return normalized;
    }

    // 完整列表（含隐藏项，按配置顺序），供渲染与设置界面共用
    function getViewTabItems() {
        var config = getViewTabSettings();
        var byId = {};
        VIEW_TAB_BUILTINS.forEach(function (item) {
            byId[item.id] = { id: item.id, kind: item.kind, label: item.label, visible: config.hidden.indexOf(item.id) < 0 };
        });
        config.embeds.forEach(function (embed) {
            byId[embed.id] = { id: embed.id, kind: 'embed', label: embed.name, embed: embed, visible: config.hidden.indexOf(embed.id) < 0 };
        });
        return config.order.map(function (id) { return byId[id]; }).filter(Boolean);
    }

    function getVisibleViewTabItems() {
        return getViewTabItems().filter(function (item) { return item.visible; });
    }

    function moveViewTab(id, delta) {
        var config = getViewTabSettings();
        var index = config.order.indexOf(id);
        var target = index + delta;
        if (index < 0 || target < 0 || target >= config.order.length) return config;
        var swapped = config.order[target];
        config.order[target] = config.order[index];
        config.order[index] = swapped;
        return saveViewTabSettings(config);
    }

    function toggleViewTab(id) {
        if (id === 'all') return getViewTabSettings();
        var config = getViewTabSettings();
        var index = config.hidden.indexOf(id);
        if (index >= 0) config.hidden.splice(index, 1);
        else config.hidden.push(id);
        return saveViewTabSettings(config);
    }

    function addViewTabEmbed(name, url) {
        var config = getViewTabSettings();
        if (config.embeds.length >= VIEW_TAB_MAX_EMBEDS) {
            return { error: '最多添加 ' + VIEW_TAB_MAX_EMBEDS + ' 个嵌入页面', config: config };
        }
        var cleanUrl = String(url || '').trim();
        if (!isSafeUrl(cleanUrl, ['http:', 'https:'])) {
            return { error: '请填写 http/https 开头的完整地址', config: config };
        }
        var cleanName = String(name || '').trim().slice(0, VIEW_TAB_NAME_MAX);
        if (!cleanName) return { error: '请填写标签名称', config: config };
        var id = 'embed_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        config.embeds.push({ id: id, name: cleanName, url: cleanUrl });
        config.order.push(id);
        saveViewTabSettings(config);
        return { error: '', config: getViewTabSettings(), id: id };
    }

    function removeViewTabEmbed(id) {
        var config = getViewTabSettings();
        config.embeds = config.embeds.filter(function (item) { return item.id !== id; });
        config.order = config.order.filter(function (item) { return item !== id; });
        config.hidden = config.hidden.filter(function (item) { return item !== id; });
        return saveViewTabSettings(config);
    }

    function getActiveViewTabId() {
        return activeViewTabId;
    }

    function resetViewTabState(kind) {
        var matched = VIEW_TAB_BUILTINS.some(function (item) { return item.id === kind; });
        activeViewTabId = matched ? kind : 'all';
    }

    // 切换标签：内置项走类型筛选，嵌入项在 #link-container 里渲染 iframe
    function activateViewTab(id) {
        var item = getViewTabItems().filter(function (entry) { return entry.id === id; })[0];
        if (!item) return;
        activeViewTabId = id;
        if (item.kind === 'embed' && item.embed) {
            if (typeof navigationKind !== 'undefined') navigationKind = '';
            renderEmbedView(item.embed);
        } else {
            if (typeof navigationKind !== 'undefined') navigationKind = item.kind;
            if (typeof renderLinksByCategory === 'function') renderLinksByCategory(global.links || []);
        }
        syncViewTabButtons();
    }

    function syncViewTabButtons() {
        var tabs = global.document && global.document.getElementById('view-tabs');
        if (!tabs) return;
        tabs.querySelectorAll('.view-tab').forEach(function (button) {
            var active = button.getAttribute('data-view-id') === activeViewTabId;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
    }

    /* 嵌入视图：标题栏 + 刷新 + 新标签打开 + iframe。
       目标站点若设置 X-Frame-Options / CSP frame-ancestors 会显示空白，
       这是浏览器安全限制，只能提示用户改用「新标签打开」。 */
    function renderEmbedView(embed) {
        var container = global.document && global.document.getElementById('link-container');
        if (!container || !embed) return;
        container.innerHTML = '';
        var wrap = global.document.createElement('div');
        wrap.className = 'embed-view';

        var bar = global.document.createElement('div');
        bar.className = 'embed-toolbar';
        var title = global.document.createElement('span');
        title.className = 'embed-title';
        title.textContent = embed.name;
        var actions = global.document.createElement('div');
        actions.className = 'embed-actions';

        var reload = global.document.createElement('button');
        reload.type = 'button';
        reload.className = 'embed-action';
        reload.innerHTML = '<i class="ri-refresh-line" aria-hidden="true"></i><span>刷新</span>';

        var open = global.document.createElement('a');
        open.className = 'embed-action';
        open.href = embed.url;
        open.target = typeof linkTargetAttr === 'function' ? linkTargetAttr() : '_blank';
        if (open.target === '_blank') open.rel = 'noopener noreferrer';
        open.innerHTML = '<i class="ri-external-link-line" aria-hidden="true"></i><span>新标签打开</span>';

        var frame = global.document.createElement('iframe');
        frame.className = 'embed-frame';
        frame.src = embed.url;
        frame.title = embed.name;
        frame.loading = 'lazy';
        frame.setAttribute('referrerpolicy', 'no-referrer');
        reload.addEventListener('click', function () {
            frame.src = 'about:blank';
            frame.src = embed.url;
        });

        var hint = global.document.createElement('p');
        hint.className = 'embed-hint';
        hint.textContent = '若页面空白或被拒绝：目标站点禁止被嵌入（X-Frame-Options / CSP）。Uptime Kuma 可设置环境变量 UPTIME_KUMA_DISABLE_FRAME_SAMEORIGIN=1 后重启；其他服务请查对应文档，或直接用「新标签打开」。';

        actions.append(reload, open);
        bar.append(title, actions);
        wrap.append(bar, frame, hint);
        container.append(wrap);
    }

    /* ---------- 设置界面：视图标签列表 ---------- */
    function renderViewTabSettings() {
        var list = global.document && global.document.getElementById('view-tabs-settings');
        if (!list) return;
        var items = getViewTabItems();
        list.innerHTML = items.map(function (item, index) {
            var checked = item.visible ? ' checked' : '';
            var disabled = item.id === 'all' ? ' disabled' : '';
            var embedTag = item.kind === 'embed' ? '<em>嵌入</em>' : '';
            return '<div class="view-tab-row" data-id="' + item.id + '">' +
                '<span class="view-tab-row-name">' + escapeHTML(item.label) + embedTag + '</span>' +
                '<div class="view-tab-row-actions">' +
                    '<button type="button" class="view-tab-move" data-view-action="up" title="上移" aria-label="上移"' + (index === 0 ? ' disabled' : '') + '><i class="ri-arrow-up-line" aria-hidden="true"></i></button>' +
                    '<button type="button" class="view-tab-move" data-view-action="down" title="下移" aria-label="下移"' + (index === items.length - 1 ? ' disabled' : '') + '><i class="ri-arrow-down-line" aria-hidden="true"></i></button>' +
                    '<label class="toggle-switch" title="是否显示">' +
                        '<input type="checkbox" data-view-action="visible"' + checked + disabled + '>' +
                        '<span class="toggle-slider"></span>' +
                    '</label>' +
                    (item.kind === 'embed'
                        ? '<button type="button" class="view-tab-move view-tab-delete" data-view-action="delete" title="删除" aria-label="删除"><i class="ri-delete-bin-line" aria-hidden="true"></i></button>'
                        : '') +
                '</div>' +
            '</div>';
        }).join('');
    }

    function bindViewTabSettingsUi() {
        var doc = global.document;
        var list = doc && doc.getElementById('view-tabs-settings');
        if (list && !list.dataset.bound) {
            list.dataset.bound = '1';
            list.addEventListener('click', function (event) {
                var button = event.target.closest && event.target.closest('[data-view-action]');
                if (!button || !list.contains(button)) return;
                var row = button.closest('.view-tab-row');
                if (!row) return;
                var id = row.getAttribute('data-id');
                var action = button.getAttribute('data-view-action');
                if (action === 'up' || action === 'down') moveViewTab(id, action === 'up' ? -1 : 1);
                else if (action === 'delete') {
                    var item = getViewTabItems().filter(function (entry) { return entry.id === id; })[0];
                    if (!item || !global.confirm('删除嵌入页面「' + item.label + '」？')) return;
                    removeViewTabEmbed(id);
                    if (activeViewTabId === id) activeViewTabId = 'all';
                } else return;
                renderViewTabSettings();
                if (typeof renderViewTabs === 'function') renderViewTabs();
            });
            list.addEventListener('change', function (event) {
                var input = event.target;
                if (!input || input.getAttribute('data-view-action') !== 'visible') return;
                var row = input.closest('.view-tab-row');
                if (!row) return;
                toggleViewTab(row.getAttribute('data-id'));
                if (typeof renderViewTabs === 'function') renderViewTabs();
            });
        }

        var addButton = doc && doc.getElementById('view-tab-embed-add-btn');
        if (addButton && !addButton.dataset.bound) {
            addButton.dataset.bound = '1';
            addButton.addEventListener('click', function () {
                var nameInput = doc.getElementById('view-tab-embed-name');
                var urlInput = doc.getElementById('view-tab-embed-url');
                var result = addViewTabEmbed(nameInput ? nameInput.value : '', urlInput ? urlInput.value : '');
                if (result.error) {
                    global.showMessage?.(result.error);
                    return;
                }
                if (nameInput) nameInput.value = '';
                if (urlInput) urlInput.value = '';
                renderViewTabSettings();
                if (typeof renderViewTabs === 'function') renderViewTabs();
                global.showMessage?.('已添加视图标签：' + (result.config.embeds.slice(-1)[0] || {}).name);
            });
        }
    }

    function initViewTabs() {
        renderViewTabSettings();
        bindViewTabSettingsUi();
    }

    function refreshViewTabSettings() {
        renderViewTabSettings();
        if (typeof renderViewTabs === 'function') renderViewTabs();
    }

    Object.assign(global, {
        VIEW_TAB_BUILTINS: VIEW_TAB_BUILTINS,
        normalizeViewTabSettings: normalizeViewTabSettings,
        getViewTabSettings: getViewTabSettings,
        saveViewTabSettings: saveViewTabSettings,
        getViewTabItems: getViewTabItems,
        getVisibleViewTabItems: getVisibleViewTabItems,
        moveViewTab: moveViewTab,
        toggleViewTab: toggleViewTab,
        addViewTabEmbed: addViewTabEmbed,
        removeViewTabEmbed: removeViewTabEmbed,
        getActiveViewTabId: getActiveViewTabId,
        resetViewTabState: resetViewTabState,
        activateViewTab: activateViewTab,
        syncViewTabButtons: syncViewTabButtons,
        renderEmbedView: renderEmbedView,
        renderViewTabSettings: renderViewTabSettings,
        refreshViewTabSettings: refreshViewTabSettings,
        initViewTabs: initViewTabs
    });

    if (global.document) {
        if (global.document.readyState === 'loading') {
            global.document.addEventListener('DOMContentLoaded', initViewTabs);
        } else {
            initViewTabs();
        }
    }
})(typeof window !== 'undefined' ? window : globalThis);
