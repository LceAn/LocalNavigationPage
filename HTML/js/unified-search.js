/* 搜索联动。抽屉打开时首页工具栏会隐藏，两个输入框按偏好共享或独立保存关键词。 */
(function (global) {
    'use strict';

    var LNP_SEARCH_MODES = ['merged', 'separate'];
    var LNP_ENTER_ACTIONS = ['open-first', 'web'];

    function lnpSetting(name, fallback) {
        return typeof global.getSetting === 'function' ? global.getSetting(name, fallback) : fallback;
    }

    function lnpNormalizeSearchMode(value) {
        return LNP_SEARCH_MODES.indexOf(value) >= 0 ? value : 'merged';
    }

    function lnpNormalizeEnterAction(value) {
        return LNP_ENTER_ACTIONS.indexOf(value) >= 0 ? value : 'open-first';
    }

    function lnpShortcutSearchMode() {
        return lnpNormalizeSearchMode(lnpSetting('shortcutSearchMode', 'merged'));
    }

    function lnpShortcutEnterAction() {
        return lnpNormalizeEnterAction(lnpSetting('shortcutSearchEnter', 'open-first'));
    }

    function lnpIsZh() {
        return String(lnpSetting('language', 'zh-CN') || 'zh-CN').toLowerCase().startsWith('zh');
    }

    /* 面板打开且合并模式时返回要覆盖的 placeholder；其余情况返回空串表示交还原逻辑。 */
    function lnpUnifiedSearchPlaceholder(state) {
        var s = state || {};
        if (!s.open || s.mode !== 'merged') return '';
        if (s.isZh === false) {
            return s.enterAction === 'web'
                ? 'Filter shortcuts · Enter to search the web'
                : 'Filter shortcuts · Enter to open first match';
        }
        return s.enterAction === 'web'
            ? '筛选快捷方式 · 回车搜索网页'
            : '筛选快捷方式 · 回车打开首个结果';
    }

    /* 是否要拦截回车去打开首个匹配结果。纯函数，便于测试边界条件。 */
    function lnpShouldInterceptEnter(state) {
        var s = state || {};
        return Boolean(s.open && s.mode === 'merged' && s.enterAction === 'open-first' &&
            s.hasMatches && !s.shiftKey && !s.ctrlKey && !s.metaKey && !s.altKey);
    }

    function lnpIsNavigationOpen() {
        var drawer = global.document && global.document.getElementById('navigation-view');
        if (drawer && !drawer.hidden) return true;
        return Boolean(global.document && global.document.body &&
            global.document.body.classList.contains('navigation-open'));
    }

    /* allowFallback：只有「主动应用模式」时才允许回调 updateSearchPlaceholder 重算基础文案；
       而 updateSearchPlaceholder 末尾调进来的场景（applyUnifiedSearchPlaceholder）
       必须禁止回退，否则 updateSearchPlaceholder → apply → updateSearchPlaceholder 无限递归。 */
    function lnpApplyPlaceholder(input, mode, open, allowFallback) {
        if (!input) return;
        var text = lnpUnifiedSearchPlaceholder({
            open: open, mode: mode, enterAction: lnpShortcutEnterAction(), isZh: lnpIsZh()
        });
        if (text) {
            input.placeholder = text;
        } else if (allowFallback && typeof global.updateSearchPlaceholder === 'function') {
            global.updateSearchPlaceholder();
        } else if (input.dataset && input.dataset.lnpBasePlaceholder) {
            input.placeholder = input.dataset.lnpBasePlaceholder;
        }
    }

    function lnpSetNavigationQuery(value) {
        if (typeof global.setNavigationQuery === 'function') global.setNavigationQuery(value);
    }

    function lnpApplyUnifiedSearchMode() {
        var doc = global.document;
        if (!doc || !doc.body) return;
        var mode = lnpShortcutSearchMode();
        var open = lnpIsNavigationOpen();
        doc.body.classList.toggle('unified-search', mode === 'merged' && open);
        doc.body.classList.toggle('nav-search-separate', mode === 'separate');
        // 两种模式都保留可见的抽屉输入框。
        var find = doc.querySelector('.navigation-find');
        if (find) find.hidden = false;
        var input = doc.getElementById('search-input');
        var drawerInput = doc.getElementById('navigation-search');
        if (drawerInput) {
            drawerInput.placeholder = lnpUnifiedSearchPlaceholder({ open, mode, enterAction: lnpShortcutEnterAction(), isZh: lnpIsZh() })
                || (lnpIsZh() ? '查找快捷方式' : 'Find shortcuts');
        }
        if (open) {
            if (mode === 'merged') lnpApplyMainSearchValue(input?.value);
            else lnpSetNavigationQuery(doc.getElementById('navigation-search')?.value || '');
        }
        // 主动应用模式：允许回退到 updateSearchPlaceholder 重算基础文案（关闭面板时恢复）
        lnpApplyPlaceholder(input, mode, open, true);
    }

    // 供 search-engines.js 的 updateSearchPlaceholder() 末尾调用，避免引擎切换时把提示覆盖掉。
    // 这里禁止回退：基础文案已由调用方写好，回调回去会导致无限递归。
    function lnpApplyUnifiedSearchPlaceholder(input) {
        lnpApplyPlaceholder(input, lnpShortcutSearchMode(), lnpIsNavigationOpen(), false);
    }

    function lnpFindFirstMatch() {
        var cards = global.document.querySelectorAll('#link-container .navigation-grid .link-card[data-link-id]');
        return Array.from(cards).find(card => card.getClientRects().length > 0);
    }

    function lnpOpenFirstMatch(card = lnpFindFirstMatch()) {
        if (!card) return false;
        card.click();
        return true;
    }

    // 主搜索框的值同时写回旧输入框与统一的筛选状态，两套入口不会各说各话。
    function lnpApplyMainSearchValue(value) {
        var text = String(value == null ? '' : value);
        var legacy = global.document.getElementById('navigation-search');
        if (legacy) legacy.value = text;
        lnpSetNavigationQuery(text);
    }

    function lnpOnMainInput(event) {
        if (lnpShortcutSearchMode() !== 'merged' || !lnpIsNavigationOpen()) return;
        lnpApplyMainSearchValue(event.target && event.target.value !== undefined ? event.target.value : '');
    }

    function lnpOnMainKeydown(event) {
        if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        var target = event.target;
        if (!target || !['search-input', 'navigation-search'].includes(target.id) || !target.value.trim()) return;
        if (target.id === 'navigation-search') {
            if (!lnpIsNavigationOpen()) return;
            event.preventDefault();
            event.stopPropagation();
            const merged = lnpShortcutSearchMode() === 'merged';
            if (merged && (lnpShortcutEnterAction() === 'web' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)) {
                global.searchWebFromNavigation?.(target.value);
            } else if (!lnpOpenFirstMatch()) {
                global.showMessage?.('没有匹配的快捷方式');
            }
            return;
        }
        var card = lnpFindFirstMatch();
        if (!lnpShouldInterceptEnter({
            open: lnpIsNavigationOpen(),
            mode: lnpShortcutSearchMode(),
            enterAction: lnpShortcutEnterAction(),
            hasMatches: Boolean(card),
            shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey
        })) return;
        event.preventDefault();
        event.stopPropagation();
        lnpOpenFirstMatch(card);
    }

    /* 「默认线路」下拉搬到标签行右端：合并模式下原 toolbar 行只剩被隐藏的
       独立搜索框，不再为它保留一整行空白。一次性移动，之后由
       home-render 的 renderViewTabs 负责在重绘标签时把它保留在行尾。 */
    function lnpMoveNetworkModeSelect() {
        var doc = global.document;
        var select = doc.querySelector('.navigation-toolbar .navigation-select');
        var tabs = doc.getElementById('view-tabs');
        if (!select || !tabs || select.dataset.lnpInTabs === '1') return;
        tabs.appendChild(select);
        select.dataset.lnpInTabs = '1';
    }

    function lnpInit() {
        var doc = global.document;
        if (!doc) return;
        lnpMoveNetworkModeSelect();
        var input = doc.getElementById('search-input');
        if (input) {
            if (!input.dataset.lnpBasePlaceholder) input.dataset.lnpBasePlaceholder = input.getAttribute('placeholder') || '';
            input.addEventListener('input', lnpOnMainInput);
        }
        const drawerInput = doc.getElementById('navigation-search');
        drawerInput?.addEventListener('input', () => {
            if (input && lnpShortcutSearchMode() === 'merged') input.value = drawerInput.value;
        });
        // capture 阶段拦截：先于 main.js 在 input 上注册的回车监听器
        doc.addEventListener('keydown', lnpOnMainKeydown, true);
        lnpApplyUnifiedSearchMode();
    }

    Object.assign(global, {
        normalizeShortcutSearchMode: lnpNormalizeSearchMode,
        normalizeShortcutSearchEnter: lnpNormalizeEnterAction,
        unifiedSearchPlaceholder: lnpUnifiedSearchPlaceholder,
        shouldInterceptShortcutEnter: lnpShouldInterceptEnter,
        applyUnifiedSearchMode: lnpApplyUnifiedSearchMode,
        applyUnifiedSearchPlaceholder: lnpApplyUnifiedSearchPlaceholder,
        onNavigationOpened: lnpApplyUnifiedSearchMode,
        onNavigationClosed: lnpApplyUnifiedSearchMode,
        applyMainSearchValue: lnpApplyMainSearchValue,
        openFirstMatchingShortcut: lnpOpenFirstMatch,
        initUnifiedSearch: lnpInit
    });

    if (global.document && global.document.readyState === 'loading') {
        global.document.addEventListener('DOMContentLoaded', lnpInit);
    } else if (global.document) {
        lnpInit();
    }
})(typeof window !== 'undefined' ? window : globalThis);
