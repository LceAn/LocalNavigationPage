/* home-grid.js — 首页图标网格（v1.93）
 *
 * 之前首页只有时钟和搜索框，常用网站全藏在抽屉里，用起来像搜索页而不是导航页。
 * 这里把「最常用的一批入口」直接铺在搜索框下方：按访问次数排序，图标 + 名称，
 * 点击行为与卡片一致（AI / MCP 进详情，其余直接打开）。
 *
 * 设置：首页组件 → 图标网格（开关、显示数量）。
 */
(function (global) {
    'use strict';

    const GRID_LIMIT_DEFAULT = 12;

    function readSettings() {
        const base = typeof loadHomeFeatureSettings === 'function'
            ? loadHomeFeatureSettings()
            : {};
        const limit = Number(base.iconGridLimit ?? GRID_LIMIT_DEFAULT);
        return {
            show: base.showIconGrid !== false,
            limit: Number.isFinite(limit) && limit >= 0 ? limit : GRID_LIMIT_DEFAULT
        };
    }

    function visitCounts() {
        try {
            return (typeof getSetting === 'function' ? getSetting('linkVisitCounts', {}) : {}) || {};
        } catch {
            return {};
        }
    }

    function firstLetter(name) {
        return String(name || '?').trim().charAt(0).toUpperCase() || '?';
    }

    function buildTile(item, address) {
        const tile = document.createElement('span');
        tile.className = 'home-icon-tile';
        if (typeof tileHueClass === 'function') tile.classList.add(tileHueClass(item.name));
        tile.textContent = firstLetter(item.name);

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

    function render() {
        const grid = document.getElementById('home-icon-grid');
        if (!grid) return;
        const settings = readSettings();
        if (!settings.show) {
            grid.hidden = true;
            grid.replaceChildren();
            return;
        }

        const items = typeof getNavigationItems === 'function' ? getNavigationItems() : [];
        if (!items.length) {
            grid.hidden = true;
            return;
        }

        const counts = visitCounts();
        const score = item => Number(counts[String(item.ID)] || 0);
        // 有访问记录的按次数降序；没有记录的整体排在后面，保持原有分组顺序
        const ordered = items
            .map((item, index) => ({ item, index, score: score(item) }))
            .sort((a, b) => (b.score - a.score) || (a.index - b.index))
            .map(entry => entry.item);
        const picked = settings.limit > 0 ? ordered.slice(0, settings.limit) : ordered;

        grid.replaceChildren();
        const fragment = document.createDocumentFragment();
        picked.forEach(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'home-icon';
            button.title = item.name || '';
            const preferred = typeof getPreferredUrlInfo === 'function' ? getPreferredUrlInfo(item) : null;
            button.append(buildTile(item, preferred?.address || ''));
            const label = document.createElement('span');
            label.className = 'home-icon-name';
            label.textContent = item.name || '未命名';
            button.append(label);
            button.addEventListener('click', () => openItem(item, button));
            fragment.append(button);
        });
        grid.append(fragment);
        grid.hidden = false;
    }

    function bind() {
        const toggle = document.getElementById('show-home-icon-grid');
        const limit = document.getElementById('home-icon-grid-limit');
        if (toggle) {
            toggle.checked = readSettings().show;
            toggle.addEventListener('change', () => {
                if (typeof saveHomeFeatureSettings === 'function') {
                    saveHomeFeatureSettings({ showIconGrid: toggle.checked });
                }
                render();
            });
        }
        if (limit) {
            limit.value = String(readSettings().limit);
            limit.addEventListener('change', () => {
                if (typeof saveHomeFeatureSettings === 'function') {
                    saveHomeFeatureSettings({ iconGridLimit: Number(limit.value) });
                }
                render();
            });
        }
        global.addEventListener('navigation-config-applied', render);
        global.addEventListener('storage', event => {
            if (event.key === 'lnp:settings') render();
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) render();
        });
    }

    global.renderHomeIconGrid = render;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            bind();
            // 等链接数据加载完再画第一批
            setTimeout(render, 350);
        });
    } else {
        bind();
        setTimeout(render, 350);
    }
})(typeof window !== 'undefined' ? window : globalThis);
