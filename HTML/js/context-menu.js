/* context-menu.js — 统一的右键菜单（v1.96）
 *
 * 浏览器默认右键菜单在导航页里基本没用，接管之后：
 *   右键图标 → 打开 / 复制链接 / 从网格移除 / 编辑图标
 *   右键空白 → 添加图标 / 编辑网格 / 打开设置 / 刷新页面
 * 卡片（抽屉里）的右键菜单仍由 home-render.js 自己处理，这里主动避开。
 */
(function (global) {
    'use strict';

    let menu = null;

    function ensureMenu() {
        if (menu) return menu;
        menu = document.createElement('div');
        menu.className = 'home-context-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        document.body.append(menu);
        return menu;
    }

    function close() {
        if (!menu) return;
        menu.hidden = true;
        menu.replaceChildren();
    }

    function buildItem(entry) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ctx-menu-item' + (entry.danger ? ' is-danger' : '');
        button.setAttribute('role', 'menuitem');
        const icon = document.createElement('i');
        icon.className = entry.icon || 'ri-circle-line';
        icon.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = entry.label;
        button.append(icon, label);
        button.addEventListener('click', event => {
            event.stopPropagation();
            close();
            entry.onClick?.();
        });
        return button;
    }

    function open(items, x, y) {
        const list = (items || []).filter(Boolean);
        if (!list.length) return;
        const box = ensureMenu();
        box.replaceChildren();
        list.forEach(entry => {
            if (entry.separator) {
                const sep = document.createElement('div');
                sep.className = 'ctx-menu-sep';
                box.append(sep);
                return;
            }
            box.append(buildItem(entry));
        });
        box.hidden = false;
        box.style.visibility = 'hidden';
        const rect = box.getBoundingClientRect();
        const left = Math.min(Math.max(8, x), window.innerWidth - rect.width - 8);
        const top = Math.min(Math.max(8, y), window.innerHeight - rect.height - 8);
        box.style.left = left + 'px';
        box.style.top = top + 'px';
        box.style.visibility = '';
    }

    global.showContextMenu = open;

    document.addEventListener('pointerdown', event => {
        if (!menu || menu.hidden) return;
        if (menu.contains(event.target)) return;
        close();
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') close();
    });
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    window.addEventListener('blur', close);
})(typeof window !== 'undefined' ? window : globalThis);
