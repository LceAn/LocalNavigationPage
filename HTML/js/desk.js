/* 自由桌面只编排已有组件。收起编辑器后仍是原来的输入框、时钟和图标，不复制事件、链接与天气状态。 */
(function (global) {
    'use strict';

    const L = global.DeskLayout;
    const W = global.DeskWidgets;
    const labels = { clock: '时钟', title: '标题', search: '搜索', date: '日期', weather: '天气', grid: '图标' };
    const targets = {
        title: '.page-header h1', clock: '#current-time', date: '#current-date', weather: '#weather-info',
        search: '.home-header .search-container-wrapper', grid: '#home-icon-grid'
    };
    const keyName = key => labels[key] || W.catalog[key]?.[0];
    const $ = selector => document.querySelector(selector);
    const body = document.body;
    const container = $('main.container');
    const narrow = global.matchMedia('(max-width: 720px)');
    const reduce = global.matchMedia('(prefers-reduced-motion: reduce)');
    const store = 'homeDesk';
    const viewport = () => narrow.matches ? 'phone' : 'desktop';
    const titleShown = () => !body.classList.contains('home-title-hidden');
    const enabled = () => page.enabled && !body.classList.contains('navigation-open') && !body.classList.contains('minimal-mode');
    const editing = () => body.classList.contains('home-editing');
    const previewing = () => body.classList.contains('desk-preview');
    const frames = new Map();
    const animations = new WeakMap();
    const past = [], future = [];
    let page, profile, signature, selected, bar, guide, ghost, grip, live, gesture, lastOptions;
    let mounted = false;

    function element(tag, cls, text) {
        const node = document.createElement(tag);
        node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function button(cls, title, icon, action, text = '') {
        const button = element('button', cls);
        button.type = 'button';
        button.title = title;
        button.setAttribute('aria-label', title);
        if (icon) {
            const glyph = element('i', 'ri-' + icon + '-line');
            glyph.setAttribute('aria-hidden', 'true');
            button.append(glyph);
        }
        if (text) button.append(element('span', '', text));
        if (action) button.addEventListener('click', action);
        return button;
    }

    function normalized(value) {
        const next = L.normalize(value, narrow.matches, titleShown());
        next.clockSize = Number.isInteger(value?.clockSize) && value.clockSize >= 24 && value.clockSize <= 180 ? value.clockSize : 0;
        return next;
    }
    function load() {
        profile = viewport();
        const raw = getSetting(store, {})?.[profile];
        signature = JSON.stringify(raw || null);
        page = normalized(raw);
    }
    load();

    function visible(value = page) {
        const info = !body.classList.contains('home-info-hidden');
        return L.builtins.filter(key => {
            if (key === 'title') return titleShown();
            if (key === 'search') return !body.classList.contains('home-search-hidden');
            if (key === 'grid') return !$(targets.grid).hidden;
            return info && $(targets[key]).style.display !== 'none';
        }).concat(value.extras);
    }
    function layoutNodes() {
        return frames.size ? [...frames.values()] : L.builtins.map(k => $(targets[k])).filter(Boolean);
    }
    function canMove() {
        return !reduce.matches && !body.classList.contains('animations-off');
    }
    function capture(nodes = layoutNodes()) {
        const map = new Map();
        if (canMove()) {
            for (const el of nodes) {
                const rect = el.getBoundingClientRect();
                if (rect.width && rect.height) map.set(el, rect);
            }
        }
        return map;
    }
    function animate(before, nodes = layoutNodes(), duration = 320, skip) {
        if (!canMove()) return;
        // 先统一取消旧动画并读取终点，避免每个组件单独交替写入和测量布局。
        const active = nodes.filter(el => el !== skip && el.animate && !el.hidden);
        for (const el of active) animations.get(el)?.cancel();
        const after = capture(active);
        for (const [el, to] of after) {
            const from = before.get(el);
            if (!to.width || !to.height) continue;
            const x = from ? from.left - to.left : 0;
            const y = from ? from.top - to.top : 8;
            const sx = from ? from.width / to.width : .97;
            const sy = from ? from.height / to.height : .97;
            if (Math.abs(x) + Math.abs(y) < .6 && Math.abs(sx - 1) + Math.abs(sy - 1) < .01) continue;
            // 以中心跟随网格，限制长宽变化时的放大倍率，文字和站点图标始终保持原比例。
            const scale = Math.max(.88, Math.min(1.12, Math.sqrt(sx * sy)));
            const dx = x + (sx - 1) * to.width / 2;
            const dy = y + (sy - 1) * to.height / 2;
            const frames = [
                { translate: `${dx}px ${dy}px`, scale: String(scale), opacity: from ? .86 : .2 },
                { translate: '0 0', scale: '1', opacity: 1 }
            ];
            const animation = el.animate(frames, { duration, easing: 'cubic-bezier(.2,.78,.22,1)' });
            animations.set(el, animation);
            if (el.id === 'current-time') animation.onfinish = followClock;
        }
    }
    function motion(change) {
        if (body.classList.contains('navigation-open') || !canMove()) return change();
        const before = capture();
        change();
        animate(before);
        if (!enabled()) settleClock();
    }
    function notify(text) {
        live.textContent = text;
    }
    function reveal(key) {
        const frame = frames.get(key);
        if (!frame || frame.hidden) return;
        const panel = $('.widget-editor:not([hidden])');
        const bottom = innerWidth <= 960 && panel ? panel.getBoundingClientRect().top : innerHeight - 100;
        const r = frame.getBoundingClientRect();
        if (r.top >= 80 && r.bottom <= bottom - 14) return;
        const top = global.scrollY + r.top - Math.max(100, (bottom + 90 - r.height) / 2);
        global.scrollTo({ top, behavior: canMove() ? 'smooth' : 'instant' });
    }
    function choosePanel(key) {
        global.homeWidgetEditor?.show(key);
    }
    function createFrame(key) {
        const existing = targets[key] && $(targets[key]);
        const frame = element(existing?.tagName === 'SPAN' ? 'span' : 'div', 'desk-item');
        frame.dataset.piece = key;
        frame.dataset.noBlankClick = '';
        if (existing) {
            existing.before(frame);
            frame.append(existing);
        } else {
            container.append(frame);
            W.mount(key, frame);
        }
        const name = keyName(key);
        const move = button('desk-grab', '移动' + name, 'drag-move-2', null, name);
        const handle = button('desk-resize', '调整' + name + '大小', '', null);
        const controls = [move, handle];
        if (key !== 'grid') {
            const hit = element('span', 'desk-hit');
            hit.setAttribute('aria-hidden', 'true');
            controls.unshift(hit);
        }
        for (const control of controls) {
            control.addEventListener('pointerdown', e => startGesture(e, key, control === handle ? 'size' : 'move'));
            control.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (e.detail && control.dataset.dragged) return;
                choosePanel(key);
            });
            control.addEventListener('keydown', e => keyboard(e, key, control === handle));
            if (control.tagName === 'BUTTON') {
                control.setAttribute('aria-describedby', 'desk-key-help');
                control.addEventListener('focus', () => select(key));
            }
        }
        frame.append(...controls);
        frames.set(key, frame);
        return frame;
    }
    function select(key) {
        selected = key;
        for (const [id, node] of frames) node.classList.toggle('desk-selected', id === key);
    }
    function place(node, rect) {
        node.style.gridColumn = (rect.x + 1) + ' / span ' + rect.w;
        node.style.gridRow = (rect.y + 1) + ' / span ' + rect.h;
        node.dataset.size = rect.w + ' × ' + rect.h;
    }
    function rowsOf(rects, keys) {
        return Math.max(L.dimensions(page.grid).rows, ...keys.map(key => rects[key].y + rects[key].h));
    }
    function paint(rects, keys, extra = 0) {
        const { cols, rows } = L.dimensions(page.grid);
        container.dataset.deskGap = page.gap;
        container.dataset.deskGrid = page.grid;
        container.style.setProperty('--desk-cols', cols);
        container.style.setProperty('--desk-rows', rows);
        container.style.setProperty('--desk-total', rowsOf(rects, keys) + extra);
        for (const key of keys) {
            const frame = frames.get(key);
            place(frame, rects[key]);
            if (key === 'weather') frame.dataset.upper = String(rects[key].y >= rows / 2);
            const style = page.looks[key];
            const locked = page.pinned.includes(key);
            if (frame.dataset.pinned !== String(locked)) {
                frame.dataset.pinned = String(locked);
                const grab = frame.querySelector('.desk-grab');
                const label = (locked ? '已固定，调整' : '移动') + keyName(key);
                grab.setAttribute('aria-label', label);
                grab.title = label;
                grab.firstElementChild.className = locked ? 'ri-lock-2-line' : 'ri-drag-move-2-line';
                frame.querySelector('.desk-resize').hidden = locked;
            }
            frame.dataset.surface = style.surface;
            frame.dataset.strength = style.strength || 'normal';
            frame.dataset.detail = String(style.detail);
            frame.style.setProperty('--desk-radius', style.round + 'px');
            frame.style.setProperty('--desk-align', style.align);
            frame.style.setProperty('--desk-scale', style.scale / 100);
        }
    }
    function normalSize(value) {
        body.classList.toggle('manual-clock', value > 0);
        body.style.setProperty('--manual-clock', (value || 72) + 'px');
        followClock();
    }
    function settleClock() {
        requestAnimationFrame(() => {
            followClock();
            if (!grip || grip.hidden) return;
            // 兼容没有 CSS 锚点定位的浏览器，面板进出后以最终边界放置字号手柄。
            const active = $('.home-header')?.getAnimations?.({ subtree: true }) || [];
            for (const animation of active) {
                if (Number.isFinite(animation.effect?.getComputedTiming()?.endTime)) {
                    animation.finished.then(followClock, () => {});
                }
            }
        });
    }
    function followClock() {
        if (!grip) return;
        const clock = $(targets.clock);
        grip.hidden = !editing() || enabled() || previewing() || !clock.offsetWidth;
        if (grip.hidden) return;
        const rect = clock.getBoundingClientRect();
        grip.style.left = Math.max(4, Math.min(rect.right - 18, innerWidth - 40)) + 'px';
        grip.style.top = rect.bottom - 18 + 'px';
    }
    // 手机长桌面在顶部工具和底部箭头之间独立滚动。进入编辑时交回页面滚动，以便边缘拖放。
    let deskOffset = 0;
    function scrollArea() {
        return container.classList.contains('desk-scroll') ? container : global;
    }
    function syncScrollArea(on, leavingEditor) {
        const usePanel = on && narrow.matches && !editing() &&
            rowsOf(page.rects, visible()) > L.dimensions(page.grid).rows;
        const wasPanel = scrollArea() === container;
        if (wasPanel === usePanel) return;
        if (wasPanel) deskOffset = container.scrollTop;
        if (usePanel && leavingEditor) deskOffset = global.scrollY;
        container.classList.toggle('desk-scroll', usePanel);
        if (usePanel) {
            container.scrollTop = deskOffset;
            global.scrollTo({ top: 0, behavior: 'instant' });
        } else if (editing()) {
            global.scrollTo({ top: deskOffset, behavior: 'instant' });
        }
        global.dispatchEvent(new Event('lnp:desk-scroll'));
    }
    function board(leavingEditor = false) {
        if (!mounted) return;
        const on = enabled();
        body.classList.toggle('desk-mode', page.enabled);
        body.classList.toggle('desk-active', on);
        guide.hidden = !on;
        if (!on) {
            for (const [key, frame] of frames) {
                if (targets[key]) {
                    const node = $(targets[key]);
                    node.inert = false;
                    frame.replaceWith(node);
                }
                else {
                    W.unmount(key);
                    frame.remove();
                }
            }
            frames.clear();
        } else {
            $('.home-header .search-container')?.classList.remove('fixed');
            for (const [key, frame] of frames) {
                if (!targets[key] && !page.extras.includes(key)) {
                    W.unmount(key);
                    frame.remove();
                    frames.delete(key);
                }
            }
            const keys = visible();
            page = L.adaptTitle(page, titleShown());
            page.rects = L.arrange(page, keys);
            for (const key of [...L.builtins, ...page.extras]) {
                const frame = frames.get(key) || createFrame(key);
                frame.hidden = !keys.includes(key);
                // 编辑只操作外框。输入框、便签和计时器在预览/完成后恢复原来的交互。
                if (key !== 'grid') frame.firstElementChild.inert = editing() && !previewing();
            }
            paint(page.rects, keys);
            select(selected);
        }
        syncScrollArea(on, leavingEditor === true);
        normalSize(page.clockSize);
        lastOptions = visibilityKey();
        updateBar();
        W.schedule();
    }
    function visibilityKey() {
        return [enabled(), ...visible()].join('|');
    }
    function visibilityChanged() {
        if (!mounted || gesture || visibilityKey() === lastOptions) return;
        board();
        refreshControls();
    }

    function commit(value, direction = 'new', transition = true) {
        const next = L.adaptTitle(normalized(value), titleShown());
        if (next.enabled) next.rects = L.arrange(next, visible(next));
        const current = getSetting(store, {}) || {};
        if (JSON.stringify(current[profile] || null) !== signature) {
            externalChange();
            global.showMessage?.('另一页的布局已更新，请再试一次', 'error');
            return false;
        }
        if (JSON.stringify(next) === JSON.stringify(page)) { board(); return true; }
        const stored = { desktop: current.desktop, phone: current.phone, [profile]: next };
        if (!setSetting(store, stored)) {
            board();
            refreshControls();
            return false;
        }
        if (direction === 'undo') { past.pop(); future.push(page); }
        else {
            if (direction === 'redo') future.pop();
            else future.length = 0;
            past.push(page);
            if (past.length > 40) past.shift();
        }
        signature = JSON.stringify(next);
        const change = () => { page = next; board(); };
        if (transition) motion(change);
        else change();
        refreshControls();
        return true;
    }
    function rememberStyle(restore) {
        if (!editing() || gesture || previewing()) return;
        future.length = 0;
        past.push({ restore });
        if (past.length > 40) past.shift();
        updateBar();
    }
    function history(redo) {
        const from = redo ? future : past;
        const value = from.at(-1);
        if (!value || gesture || previewing()) return;
        if (value.restore) {
            from.pop();
            if (value.restore(redo)) {
                (redo ? past : future).push(value);
                notify(redo ? '已重做样式调整' : '已撤销样式调整');
            } else global.showMessage?.('该样式已在其他页面修改，保留最新值');
            updateBar();
        } else if (commit(value, redo ? 'redo' : 'undo')) {
            notify(redo ? '已重做桌面调整' : '已撤销桌面调整');
            if (selected && W.catalog[selected] && !page.extras.includes(selected)) global.homeWidgetEditor?.dismiss();
        }
    }
    function setMode(active) {
        if (page.enabled === active) return true;
        if (!commit({ ...page, enabled: active })) return false;
        notify(active ? '已开启自由桌面，可拖动组件或右下角手柄' : '已恢复常规排列');
        return true;
    }
    function externalChange() {
        const next = getSetting(store, {})?.[viewport()];
        if (profile === viewport() && JSON.stringify(next || null) === signature) return;
        abortGesture();
        past.length = future.length = 0;
        load();
        board();
        refreshControls();
    }

    function startGesture(event, key, type) {
        if (!editing() || previewing() || gesture || event.button !== 0 || event.isPrimary === false) return;
        const target = event.currentTarget;
        if (event.pointerType === 'touch' && target.classList.contains('desk-hit')) return;
        event.preventDefault();
        event.stopPropagation();
        delete target.dataset.dragged;
        if (type !== 'font' && page.pinned.includes(key)) return;
        target.setPointerCapture(event.pointerId);
        const frame = frames.get(key);
        animations.get(frame || $(targets.clock))?.cancel();
        const rect = (frame || $(targets.clock)).getBoundingClientRect();
        const source = page.rects[key];
        const gap = parseFloat(getComputedStyle(container).columnGap) || 0;
        const keys = visible();
        select(key);
        gesture = {
            id: event.pointerId, target, key, type, frame, rect, source, keys, initial: page,
            startX: event.clientX, startY: event.clientY + global.scrollY,
            px: (rect.width + gap) / source.w, py: (rect.height + gap) / source.h,
            maxRow: rowsOf(page.rects, keys) + 1,
            font: parseFloat(getComputedStyle($(targets.clock)).fontSize)
        };
        target.addEventListener('lostpointercapture', lostCapture);
    }
    function lostCapture(event) {
        if (gesture?.id === event.pointerId) abortGesture();
    }
    function followEdge() {
        const op = gesture;
        if (!op?.active || op.type === 'font') return;
        op.edgeFrame = 0;
        const sheet = $('.widget-editor:not([hidden])');
        const edge = innerWidth <= 960 && sheet ? sheet.getBoundingClientRect().top : innerHeight - 74;
        const speed = op.clientY < 82 ? -Math.min(16, Math.ceil((82 - op.clientY) / 4)) :
            op.clientY > edge - 28 ? Math.min(16, Math.ceil((op.clientY - edge + 28) / 4)) : 0;
        if (!speed) return;
        const before = global.scrollY;
        global.scrollBy({ top: speed, behavior: 'instant' });
        if (before !== global.scrollY) {
            if (!op.raf) op.raf = requestAnimationFrame(previewGesture);
            op.edgeFrame = requestAnimationFrame(followEdge);
        }
    }
    function previewGesture() {
        const op = gesture;
        if (!op?.active) return;
        op.raf = 0;
        const dx = op.clientX - op.startX;
        const dy = op.clientY + global.scrollY - op.startY;
        if (op.type === 'font') {
            const size = Math.max(24, Math.min(180, Math.round(op.font + dx * .43 + dy * .73)));
            op.next = { ...page, clockSize: size };
            normalSize(size);
            grip.dataset.size = size + ' px';
            return;
        }
        const { cols } = L.dimensions(page.grid);
        op.dx = L.snap(dx, op.px, op.dx);
        op.dy = L.snap(dy, op.py, op.dy);
        const rect = L.delta(op.key, op.source, op.dx, op.dy, op.type === 'size', cols, op.maxRow);
        if (op.type === 'move') {
            const dxLimit = guide.getBoundingClientRect();
            op.frame.style.transform = `translate(${Math.max(dxLimit.left - op.rect.left, Math.min(dxLimit.right - op.rect.right, dx))}px, ${
                Math.max(-op.source.y * op.py, Math.min((op.maxRow - op.source.y) * op.py, dy))}px)`;
        }
        const name = JSON.stringify(rect);
        if (op.last === name) return;
        op.last = name;
        const rects = L.arrange(page, op.keys, op.key, rect);
        op.blocked = !L.sameBox(rects[op.key], rect);
        op.next = op.blocked ? null : { ...page, rects };
        ghost.classList.toggle('is-blocked', op.blocked);
        live.classList.toggle('is-blocked', op.blocked);
        const nodes = [...frames.values()].filter(el => el !== op.frame && !el.hidden);
        const before = capture(nodes);
        paint(op.type === 'move' ? { ...rects, [op.key]: op.source } : rects, op.keys);
        place(ghost, rect);
        ghost.hidden = false;
        animate(before, nodes, 180);
        const position = '第 ' + (rect.x + 1) + ' 列 · 第 ' + (rect.y + 1) + ' 行';
        const occupied = op.blocked && page.pinned.find(key => op.keys.includes(key) && L.intersects(rect, page.rects[key]));
        notify(op.blocked ? (occupied ? keyName(occupied) + '已固定' : '此处空间不足') + ' · 松开恢复原位'
            : keyName(op.key) + ' · ' + position + ' · ' + rect.w + ' × ' + rect.h);
        live.classList.add('is-dragging');
    }
    function pointerMove(event) {
        const op = gesture;
        if (!op || op.id !== event.pointerId) return;
        op.clientX = event.clientX;
        op.clientY = event.clientY;
        if (!op.active) {
            if (Math.hypot(event.clientX - op.startX, event.clientY + global.scrollY - op.startY) < 4) return;
            op.active = true;
            op.target.dataset.dragged = 'true';
            body.classList.add('desk-dragging');
            op.frame?.classList.add('desk-dragging-item');
            animations.get(op.frame)?.cancel();
        }
        if (!op.raf) op.raf = requestAnimationFrame(previewGesture);
        if (!op.edgeFrame) op.edgeFrame = requestAnimationFrame(followEdge);
    }
    function endGesture(apply) {
        const op = gesture;
        if (!op) return;
        if (op.raf) cancelAnimationFrame(op.raf);
        if (op.edgeFrame) cancelAnimationFrame(op.edgeFrame);
        if (op.active && apply) previewGesture();
        gesture = null;
        op.target.removeEventListener('lostpointercapture', lostCapture);
        if (op.target.hasPointerCapture(op.id)) op.target.releasePointerCapture(op.id);
        if (!op.active) return;
        const before = capture([...frames.values()]);
        if (op.frame) {
            op.frame.classList.remove('desk-dragging-item');
            op.frame.style.removeProperty('transform');
        }
        body.classList.remove('desk-dragging');
        ghost.hidden = true;
        live.classList.remove('is-dragging', 'is-blocked');
        if (op.blocked && apply) notify('未移动，已恢复原位');
        if (apply && op.next) commit(op.next, 'new', false);
        else board();
        animate(before, [...frames.values()], 230);
    }
    function abortGesture() { endGesture(false); }
    function applyRect(key, rect) {
        const keys = visible();
        if (!keys.includes(key)) return;
        const rects = L.arrange(page, keys, key, rect);
        if (!L.sameBox(rects[key], L.fit(key, rect, L.dimensions(page.grid).cols)) || page.pinned.includes(key)) {
            global.showMessage?.('这里有固定组件，请先解锁或换个位置');
            return;
        }
        if (commit({ ...page, rects })) {
            const { x, y, w, h } = rects[key];
            notify(keyName(key) + '，第 ' + (x + 1) + ' 列，第 ' + (y + 1) + ' 行，' + w + ' × ' + h);
        }
    }
    function keyboard(event, key, resize) {
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const steps = directions[event.key];
        if (!steps || gesture || !editing()) return;
        event.preventDefault();
        event.stopPropagation();
        if (!page.enabled) {
            const font = parseFloat(getComputedStyle($(targets.clock)).fontSize);
            commit({ ...page, clockSize: Math.max(24, Math.min(180, Math.round(font + (steps[0] - steps[1]) * 4))) });
            return;
        }
        const { cols } = L.dimensions(page.grid);
        applyRect(key, L.delta(key, page.rects[key], ...steps, resize || event.shiftKey, cols, rowsOf(page.rects, visible()) + 1));
    }
    function togglePreview(value) {
        if (gesture) return;
        body.classList.toggle('desk-preview', value);
        if (value) global.homeWidgetEditor?.dismiss();
        global.renderHomeIconGrid?.();
        $('.home-header .search-container').inert = editing() && !value;
        board();
        if (editing()) bar.querySelector('[data-tool="preview"]').focus({ preventScroll: true });
    }
    function updateBar() {
        if (!bar) return;
        bar.hidden = !editing();
        for (const key of ['standard', 'board']) {
            bar.querySelector('[data-tool="' + key + '"]').setAttribute('aria-pressed', String(page.enabled === (key === 'board')));
        }
        bar.querySelector('[data-tool="undo"]').disabled = !past.length;
        bar.querySelector('[data-tool="redo"]').disabled = !future.length;
        const preview = bar.querySelector('[data-tool="preview"]');
        const text = previewing() ? '返回编辑' : '预览';
        preview.setAttribute('aria-label', text);
        preview.title = text;
        preview.lastElementChild.textContent = text;
        preview.firstElementChild.className = previewing() ? 'ri-edit-line' : 'ri-eye-line';
        bar.querySelector('.desk-info').textContent = page.enabled
            ? page.grid.replace('x', ' × ') + (narrow.matches ? ' · 手机' : ' · 桌面') : '拖动时钟右下角调大小';
    }
    function setEditing(on) {
        if (!mounted) return;
        abortGesture();
        body.classList.remove('desk-preview');
        if (!on) select(null);
        board(!on);
        settleClock();
    }
    function start(key, free = true) {
        if (body.classList.contains('minimal-mode')) {
            const toggle = $('#minimal-mode-toggle');
            toggle.checked = false;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if ($('#settings-container')?.classList.contains('show')) global.closeSettingsPanel();
        if (body.classList.contains('navigation-open')) global.closeNavigation();
        global.setHomeEditing(true);
        if (free) setMode(true);
        if (key) choosePanel(key);
    }
    function buildBar() {
        bar = element('div', 'desk-bar-controls');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', '桌面编辑工具');
        bar.hidden = true;
        const tools = [
            ['standard', '常规', 'layout-4', () => setMode(false)],
            ['board', '自由桌面', 'layout-grid', () => setMode(true)],
            ['undo', '撤销桌面调整', 'arrow-go-back', () => history(false)],
            ['redo', '重做桌面调整', 'arrow-go-forward', () => history(true)],
            ['preview', '预览', 'eye', () => togglePreview(!previewing())]
        ];
        for (const [id, title, icon, fn] of tools) {
            const node = button('desk-bar-button', title, icon, fn, ['undo', 'redo'].includes(id) ? '' : title);
            node.dataset.tool = id;
            bar.append(node);
        }
        bar.append(element('span', 'desk-info'));
        grip = button('desk-resize desk-font-grip', '调整时钟字号', '', event => {
            if (!event.detail || !grip.dataset.dragged) choosePanel('clock');
        });
        grip.hidden = true;
        grip.addEventListener('pointerdown', e => startGesture(e, 'clock', 'font'));
        grip.addEventListener('keydown', e => keyboard(e, 'clock', true));
        live = element('div', 'desk-assist desk-drag-status');
        live.setAttribute('role', 'status');
        const help = element('span', 'desk-assist', '方向键移动，按住 Shift 加方向键缩放。回车修改外观。');
        help.id = 'desk-key-help';
        body.append(bar, grip, live, help);
        guide = element('div', 'desk-guide');
        guide.setAttribute('aria-hidden', 'true');
        ghost = element('div', 'desk-ghost');
        ghost.hidden = true;
        ghost.setAttribute('aria-hidden', 'true');
        container.append(guide, ghost);
    }

    // 设置页和首页使用同一个检查器，避免控件的取值范围或保存行为分叉。
    function chips(host, name, choices, current, action, extraClass = '') {
        const block = element('div', 'widget-editor-group desk-group');
        const row = element('div', 'widget-chips ' + extraClass);
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', name);
        for (const [value, text, disabled] of choices) {
            const chip = button('widget-chip', text, '', () => action(value), text);
            chip.dataset.value = value;
            chip.setAttribute('aria-pressed', String(current === value));
            chip.disabled = Boolean(disabled);
            row.append(chip);
        }
        block.append(element('span', 'widget-editor-label', name), row);
        host.append(block);
        return row;
    }
    function changePreset(name) {
        const value = L.template(page.grid, name, titleShown());
        commit({ ...value, looks: page.looks, gap: page.gap, clockSize: page.clockSize, saved: page.saved });
        if (editing()) global.scrollTo({ top: 0, behavior: canMove() ? 'smooth' : 'instant' });
    }
    function navigator(host, tidy) {
        const links = L.overview(page, visible());
        const tools = element('div', 'desk-map-actions');
        const map = element('div', 'desk-map');
        map.hidden = true;
        map.setAttribute('role', 'group');
        map.setAttribute('aria-label', '点击组件调整');
        map.style.gridTemplateColumns = `repeat(${L.dimensions(page.grid).cols},minmax(0,1fr))`;
        const open = button('desk-secondary', '组件总览', 'layout-masonry', () => {
            map.hidden = !map.hidden;
            open.setAttribute('aria-expanded', String(!map.hidden));
            if (!map.hidden) map.scrollIntoView({ block: 'nearest' });
        }, '组件总览 · ' + links.length);
        open.setAttribute('aria-expanded', 'false');
        open.disabled = tidy.disabled = !links.length;
        for (const { key, actual, map: rect } of links) {
            const label = keyName(key);
            const dims = actual.w + ' × ' + actual.h;
            const locked = page.pinned.includes(key);
            const hint = '定位' + label + '，' + dims + (locked ? '，已固定' : '');
            const tile = button('desk-map-tile', hint, '', () => {
                choosePanel(key);
                if (editing()) requestAnimationFrame(() => {
                    frames.get(key)?.querySelector('.desk-grab')?.focus({ preventScroll: true });
                });
            }, label);
            if (locked) tile.classList.add('is-pinned');
            tile.dataset.module = key;
            place(tile, rect);
            map.append(tile);
        }
        tools.append(tidy, open);
        host.append(tools, map);
    }

    function miniature(layout) {
        const { cols, rows } = L.dimensions(layout.grid);
        const keys = visible(layout);
        const drawing = element('span', 'desk-mini');
        drawing.setAttribute('aria-hidden', 'true');
        drawing.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
        const height = Math.max(rows, ...keys.map(k => layout.rects[k].y + layout.rects[k].h));
        drawing.style.gridTemplateRows = `repeat(${height}, minmax(0,1fr))`;
        if (height >= 15) drawing.style.rowGap = '0px';
        for (const key of keys) {
            const block = element('b', 'desk-mini-' + key);
            place(block, layout.rects[key]);
            drawing.append(block);
        }
        return drawing;
    }
    function templates(host) {
        const cards = chips(host, '桌面模板', [
            ['home', '轻盈'], ['work', '专注'], ['today', '日程'], ['overview', '服务']
        ], L.templateName(page, titleShown()), changePreset, 'desk-templates');
        for (const card of cards.children) {
            card.prepend(miniature(L.template(page.grid, card.dataset.value, titleShown())));
        }
    }
    function useLayout(index) {
        const entry = page.saved[index];
        if (!entry) return false;
        return commit({ ...entry.layout, enabled: true, saved: page.saved, clockSize: page.clockSize });
    }
    function savedLayouts(host) {
        const box = element('div', 'desk-saved');
        box.append(element('span', 'widget-editor-label', '我的布局 · ' + page.saved.length + '/4'));
        const snapshot = L.normalize(page, narrow.matches, titleShown(), false);
        for (const [index, entry] of page.saved.entries()) {
            const row = element('div', 'desk-save-row');
            const restore = button('widget-chip', '应用布局 ' + entry.name, '', () => useLayout(index), entry.name);
            const same = JSON.stringify(snapshot) === JSON.stringify(entry.layout);
            restore.setAttribute('aria-pressed', String(same));
            restore.prepend(miniature(entry.layout));
            restore.append(element('small', '', entry.layout.grid.replace('x', ' × ')));
            const actions = element('form', 'desk-save-row desk-revise');
            actions.hidden = true;
            const more = button('widget-chip', '管理布局 ' + entry.name, 'more', () => {
                actions.hidden = !actions.hidden;
                more.setAttribute('aria-expanded', String(!actions.hidden));
                if (!actions.hidden) {
                    field.focus();
                    field.select();
                }
            });
            more.setAttribute('aria-expanded', 'false');
            const field = element('input', 'desk-rename');
            field.setAttribute('aria-label', '新名称 ' + entry.name);
            field.maxLength = 20;
            field.value = entry.name;
            const rename = button('widget-chip', '重命名布局 ' + entry.name, '', null, '改名');
            rename.type = 'submit';
            function revise(replace) {
                const next = L.reviseSaved(page, index, field.value, replace, narrow.matches, titleShown());
                if (!next) {
                    field.focus();
                    return global.showMessage?.('请填写未使用的布局名称');
                }
                if (replace && !global.confirm('用当前桌面更新「' + entry.name + '」？')) return;
                if (commit(next)) {
                    global.showMessage?.(replace ? '已更新布局' : '已重命名');
                    actions.hidden = true;
                    more.setAttribute('aria-expanded', 'false');
                }
            }
            actions.addEventListener('submit', e => { e.preventDefault(); revise(false); });
            const update = button('widget-chip', '用当前桌面更新布局 ' + entry.name, 'save', () => revise(true), '更新');
            update.disabled = same;
            const remove = button('widget-chip', '移除布局 ' + entry.name, 'delete-bin', () => {
                if (!global.confirm('移除收藏的布局「' + entry.name + '」？当前桌面和个人内容将保留。')) return;
                if (commit({ ...page, saved: page.saved.filter(item => item !== entry) })) global.showMessage?.('已移除收藏');
            });
            row.append(restore, more);
            actions.append(field, rename, update, remove);
            box.append(row, actions);
        }
        if (page.saved.length < 4) {
            const form = element('form', 'desk-save-row');
            const name = element('input', 'desk-save-input');
            name.type = 'text';
            name.maxLength = 20;
            name.autocomplete = 'off';
            name.placeholder = '布局名称';
            name.setAttribute('aria-label', '布局名称');
            const save = button('widget-chip', '保存当前布局', 'add', null, '保存');
            save.type = 'submit';
            form.addEventListener('submit', event => {
                event.preventDefault();
                const label = name.value.trim();
                if (!label || page.saved.some(item => item.name === label)) {
                    global.showMessage?.(label ? '已有同名布局' : '请填写布局名称');
                    name.focus();
                    return;
                }
                const next = L.reviseSaved(page, page.saved.length, label, true, narrow.matches, titleShown());
                if (next && commit(next)) {
                    global.showMessage?.('已保存当前布局');
                }
            });
            form.append(name, save);
            box.append(form);
        }
        box.append(element('p', 'widget-tip', '保存组件、占格、底色和间距。表盘样式与组件内容沿用当前设置。'));
        host.append(box);
    }
    function transfer(host) {
        const actions = element('div', 'desk-transfer');
        const input = element('input', '');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.hidden = true;
        const snapshot = () => JSON.stringify(L.pack(page, titleShown()));
        const download = element('a', 'desk-secondary', '导出布局');
        download.setAttribute('aria-label', '导出当前桌面布局');
        download.prepend(element('i', 'ri-download-2-line'));
        download.href = '#';
        download.download = 'home-' + page.grid + '-' + new Date().toISOString().slice(0, 10) + '.json';
        download.addEventListener('click', () => {
            const uri = URL.createObjectURL(new Blob([snapshot()], { type: 'application/json' }));
            download.href = uri;
            setTimeout(() => URL.revokeObjectURL(uri), 60000);
        });
        const pick = button('desk-secondary', '从文件导入桌面布局', 'upload-2', () => input.click(), '导入布局');
        const preview = element('div', 'desk-transfer-preview');
        const manual = element('details', 'desk-manual');
        const toggle = element('summary', '', '通过文本迁移');
        const field = element('textarea', 'desk-transfer-text');
        field.setAttribute('aria-label', '布局文本');
        field.placeholder = '粘贴其他设备导出的布局文本';
        field.spellcheck = false;
        field.rows = 3;
        field.maxLength = 131072;
        const copy = button('widget-chip', '复制当前布局文本', 'file-copy', async () => {
            const value = snapshot();
            field.value = value;
            invalidate();
            field.focus();
            field.select();
            try {
                await global.navigator.clipboard.writeText(value);
                global.showMessage?.('已复制当前布局');
            } catch {
                global.showMessage?.('已选中布局文本，请手动复制');
            }
        }, '复制当前布局');
        const check = button('widget-chip', '预览粘贴的布局', 'eye', () => {
            invalidate();
            inspect(field.value, check);
        }, '预览文本');
        manual.append(toggle, field, copy, check);
        preview.hidden = true;
        let selection = 0;
        function invalidate() {
            selection++;
            preview.hidden = true;
            preview.replaceChildren();
        }
        field.addEventListener('input', invalidate);
        function inspect(text, origin) {
            const layout = L.parseTransfer(text, narrow.matches, titleShown());
            if (!layout) return global.showMessage?.('请选择有效的布局 JSON 文件或粘贴布局文本，最大 128 KB', 'error');
            const summary = '预览 ' + layout.grid.replace('x', ' × ') + ' · ' + layout.extras.length + ' 个小组件';
            const accept = button('widget-chip', '应用导入的桌面布局', '', () => {
                if (commit({ ...layout, saved: page.saved, clockSize: page.clockSize })) {
                    invalidate();
                    global.showMessage?.('已应用布局，收藏与个人内容已保留');
                }
            }, '应用');
            const cancel = button('widget-chip', '取消导入桌面布局', '', () => {
                invalidate();
                origin.focus();
            }, '取消');
            preview.replaceChildren(miniature(layout), element('strong', '', summary), accept, cancel);
            if (narrow.matches) preview.append(element('small', 'desk-transfer-note',
                '从宽屏导入时按手机首屏排列，保留配色与固定项'));
            preview.hidden = false;
            preview.scrollIntoView({ block: 'nearest' });
            accept.focus({ preventScroll: true });
        }
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            input.value = '';
            if (!file) return;
            invalidate();
            const request = selection;
            let text;
            try {
                if (file.size <= 128 * 1024) text = await file.text();
            } catch { /* 与无效文件使用同一条提示 */ }
            if (input.isConnected && request === selection) inspect(text, pick);
        });
        actions.append(download, pick, input, manual, preview);
        host.append(actions, element('p', 'widget-tip', '只迁移当前排列和卡片外观。链接、其他收藏、便签和待办都留在原处。'));
    }

    function addTool(key) {
        const base = { ...page, enabled: true, extras: [...new Set([...page.extras, key])] };
        const rects = L.arrange(base, visible(base));
        if (commit({ ...base, rects })) {
            choosePanel(key);
        }
    }
    function removeTool(key) {
        if (commit({ ...page, extras: page.extras.filter(k => k !== key) })) choosePanel('library');
    }
    function library(host) {
        host.append(element('p', 'widget-tip', '添加组件会启用自由桌面。便签、待办和计时只存在此浏览器，移出组件会保留内容。'));
        const items = element('div', 'desk-library');
        Object.entries(W.catalog).forEach(([key, [title, icon, sub]]) => {
            const shown = page.enabled && page.extras.includes(key);
            const label = (shown ? '调整' : '添加') + title;
            const item = button('desk-library-item', label, icon, () => shown ? choosePanel(key) : addTool(key));
            const copy = element('span', 'desk-library-copy');
            copy.append(element('strong', '', title), element('small', '', sub));
            const indicator = element('i', shown ? 'ri-arrow-right-s-line' : 'ri-add-line');
            item.dataset.module = key;
            item.classList.toggle('is-present', shown);
            item.append(copy, indicator);
            items.append(item);
        });
        host.append(items);
    }
    function normalClock(host) {
        const row = element('label', 'desk-font-row');
        const field = document.createElement('input');
        field.type = 'range';
        field.min = 24;
        field.max = 180;
        field.step = 1;
        field.setAttribute('aria-label', '时钟字号');
        field.value = page.clockSize || Math.round(parseFloat(getComputedStyle($(targets.clock)).fontSize) || 72);
        const text = element('output', '', page.clockSize ? page.clockSize + ' px' : '自动');
        field.addEventListener('input', () => {
            normalSize(Number(field.value));
            text.textContent = field.value + ' px';
        });
        field.addEventListener('change', () => commit({ ...page, clockSize: Number(field.value) }, 'new', false));
        row.append(element('span', '', '字号'), field, text);
        const reset = button('widget-chip', '恢复自动字号', '', () => commit({ ...page, clockSize: 0 }), '自动');
        const box = element('div', 'desk-font-line');
        box.append(row, reset);
        host.append(box);
    }
    function precision(host, key, locked) {
        const box = element('div', 'desk-measure');
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', keyName(key) + '微调');
        const labels = [
            ['x', '列', '向左移动', '向右移动'], ['y', '行', '向上移动', '向下移动'],
            ['w', '宽', '缩窄', '加宽'], ['h', '高', '降低', '增高']
        ];
        const current = page.rects[key];
        for (const [prop, name, less, more] of labels) {
            const row = element('div', 'desk-step');
            const buttonFor = amount => {
                const rect = L.step(page, key, prop, amount);
                const btn = button('desk-step-button', (amount < 0 ? less : more) + keyName(key) + '一格',
                    amount < 0 ? 'subtract' : 'add', () => applyRect(key, rect));
                btn.disabled = locked || L.sameBox(current, rect);
                return btn;
            };
            const value = current[prop] + Number(prop === 'x' || prop === 'y');
            row.append(buttonFor(-1), element('span', '', name + ' ' + value), buttonFor(1));
            box.append(row);
        }
        host.append(box);
    }

    function inspector(host, kind) {
        host.replaceChildren();
        if (kind === 'library') return library(host);
        const tool = W.catalog[kind];
        if (tool) host.append(button('desk-back', '返回组件库', 'arrow-left-s', () => choosePanel('library'), '组件库'));
        if (kind === 'layout') {
            chips(host, '排列方式', [['flow', '常规排列'], ['desk', '自由桌面']], page.enabled ? 'desk' : 'flow', id => setMode(id === 'desk'));
            if (page.enabled) {
                const choices = L.grids.filter(id => !narrow.matches || L.dimensions(id).cols <= 5);
                chips(host, '网格规格', choices.map(value => [value, value.replace('x', ' × ')]), page.grid,
                    id => commit(L.changeGrid(page, id, visible(), titleShown())), 'desk-grid-choices');
                chips(host, '间距', [['tight', '紧凑'], ['normal', '标准'], ['wide', '宽松']], page.gap,
                    gap => commit({ ...page, gap }));
                const tidy = button('desk-secondary', '整理桌面空位', 'align-top', () => {
                    const rects = L.compact(page, visible());
                    if (JSON.stringify(rects) === JSON.stringify(page.rects)) {
                        global.showMessage?.('当前布局已紧凑');
                    } else if (commit({ ...page, rects })) {
                        global.showMessage?.('已整理空位，组件尺寸保持不变');
                    }
                }, '整理空位');
                tidy.title = '向上收拢组件，保留尺寸';
                navigator(host, tidy);
                templates(host);
                host.append(element('p', 'widget-tip', '模板会重新布局并解除固定。切换网格时按新规格排列，宽窄屏分别保存。'));
                host.append(button('desk-secondary', '添加小组件', 'add', () => choosePanel('library'), '添加小组件'));
                savedLayouts(host);
                transfer(host);
            } else {
                host.append(element('p', 'widget-tip', '切换到自由桌面后，可拖动各个组件和右下角的缩放手柄。'));
            }
            return;
        }
        if (!page.enabled) {
            if (kind === 'clock') normalClock(host);
            if (kind !== 'panel') {
                host.append(button('desk-secondary', '在自由桌面调整' + keyName(kind), 'drag-move-2',
                    () => start(kind), '在自由桌面调整位置和大小'));
            }
            return;
        }
        if (kind === 'panel') return;
        if (!visible().includes(kind)) {
            host.append(element('p', 'widget-tip', tool ? '此组件还未添加到桌面。' : '开启此组件后可调整它的尺寸和外观。'));
            if (tool) host.append(button('desk-secondary', '添加' + keyName(kind), 'add', () => addTool(kind), '添加到桌面'));
            return;
        }
        const rect = page.rects[kind];
        const { cols } = L.dimensions(page.grid);
        const locked = page.pinned.includes(kind);
        const toggle = button('desk-secondary desk-pin', '固定' + keyName(kind) + '的位置和大小',
            locked ? 'lock-2' : 'lock-unlock', () => {
                const pinned = locked ? page.pinned.filter(k => k !== kind) : [...page.pinned, kind];
                commit({ ...page, pinned });
            }, locked ? '已固定 · 点击解锁' : '固定位置和大小');
        toggle.setAttribute('aria-pressed', String(locked));
        host.append(toggle);
        const min = L.sizes(kind, cols);
        const current = rect.w + 'x' + rect.h;
        const choices = [...new Set([min.w + 'x' + min.h, '2x2', '3x2', '4x1', '4x2', '4x3', '4x4', '5x5', '4x6', current])]
            .filter(id => {
                const [w, h] = id.split('x').map(Number);
                return w >= min.w && w <= cols && h >= min.h;
            });
        chips(host, '组件占格', choices.map(value => [value, value.replace('x', ' × '), locked]), current, value => {
            const [w, h] = value.split('x').map(Number);
            applyRect(kind, { ...page.rects[kind], w, h });
        });
        precision(host, kind, locked);
        const style = page.looks[kind];
        const patch = data => commit({ ...page, looks: { ...page.looks, [kind]: { ...style, ...data } } });
        if (tool) {
            chips(host, '样式', [[false, tool[3]], [true, tool[4]]], style.detail, detail => patch({ detail }));
        }
        if (['title', 'date', 'weather', 'clock'].includes(kind)) {
            chips(host, '内容大小', [[70, '精巧'], [85, '适中'], [100, '自适应'], [110, '放大']],
                style.scale, scale => patch({ scale }));
        }
        chips(host, '底色', Object.entries(L.finishes), style.surface, value => patch({ surface: value }), 'desk-swatches');
        if (style.surface === 'glass') {
            chips(host, '玻璃浓度', Object.entries(L.finishesStrength),
                style.strength || 'normal', strength => patch({ strength }));
        }
        chips(host, '圆角', [[10, '小'], [22, '中'], [32, '大']], style.round, value => patch({ round: value }));
        if (['title', 'date', 'weather', 'clock'].includes(kind)) {
            chips(host, '对齐', [['start', '居左'], ['center', '居中'], ['end', '居右']], style.align, value => patch({ align: value }));
        }
        const accents = element('div', 'desk-accent-actions');
        accents.append(button('desk-secondary', '给可见组件应用相同底色和圆角', 'paint-brush', () => {
            if (commit({ ...page, looks: L.matchSurfaces(page, kind, visible()) })) {
                global.showMessage?.('已统一底色和圆角，保留各组件内容样式');
            }
        }, '统一底色与圆角'), button('desk-secondary', '恢复' + keyName(kind) + '的默认外观', 'restart', () => {
            const looks = { ...page.looks };
            delete looks[kind];
            commit({ ...page, looks });
        }, '还原此卡片'));
        host.append(accents);
        if (tool) host.append(button('desk-secondary', '移出' + keyName(kind), 'subtract', () => removeTool(kind), '移出桌面'));
    }
    function fill(root, key) {
        const host = element('div', 'desk-inspector');
        host.dataset.kind = key;
        root.append(host);
        inspector(host, key);
    }
    function refreshControls() {
        for (const host of document.querySelectorAll('.desk-inspector')) {
            const active = host.contains(document.activeElement) ? document.activeElement : null;
            const name = active?.getAttribute('aria-label');
            const group = active?.closest('[role="group"]')?.getAttribute('aria-label');
            const draft = host.querySelector('.desk-save-input')?.value;
            const mapOpen = host.querySelector('.desk-map')?.hidden === false;
            inspector(host, host.dataset.kind);
            const field = host.querySelector('.desk-save-input');
            const map = host.querySelector('.desk-map');
            if (mapOpen && map) {
                map.hidden = false;
                host.querySelector('.desk-map-actions [aria-expanded]')?.setAttribute('aria-expanded', 'true');
            }
            if (field && draft && name !== '保存当前布局' && !page.saved.some(entry => entry.name === draft.trim())) field.value = draft;
            if (name) {
                const nodes = Array.from(host.querySelectorAll('button,input'));
                const el = nodes.find(n => n.getAttribute('aria-label') === name && n.closest('[role="group"]')?.getAttribute('aria-label') === group);
                el?.focus({ preventScroll: true });
            }
        }
        updateBar();
    }
    function bind() {
        mounted = true;
        buildBar();
        load();
        board();
        refreshControls();
        const observer = new MutationObserver(visibilityChanged);
        observer.observe(body, { attributes: true, attributeFilter: ['class'] });
        observer.observe($(targets.grid), { attributes: true, attributeFilter: ['hidden'] });
        for (const key of ['clock', 'date', 'weather']) {
            observer.observe($(targets[key]), { attributes: true, attributeFilter: ['style'] });
        }
        if (global.ResizeObserver) new ResizeObserver(followClock).observe($(targets.clock));
        global.addEventListener('lnp:interface-theme', () => { board(); refreshControls(); });
        global.addEventListener('resize', () => { abortGesture(); followClock(); });
        global.addEventListener('scroll', followClock, { passive: true });
        narrow.addEventListener('change', externalChange);
        global.addEventListener('storage', e => { if (e.key === 'lnp:settings') externalChange(); });
        global.addEventListener('pointermove', pointerMove);
        global.addEventListener('pointerup', e => {
            if (gesture?.id !== e.pointerId) return;
            pointerMove(e);
            endGesture(true);
        });
        global.addEventListener('pointercancel', e => { if (gesture?.id === e.pointerId) abortGesture(); });
        global.addEventListener('blur', abortGesture);
        global.addEventListener('keydown', e => {
            if (!editing() || e.isComposing || e.defaultPrevented) return;
            if (e.key === 'Escape' && (gesture || previewing())) {
                if (gesture) abortGesture();
                else togglePreview(false);
            } else if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())
                && !e.target.closest('input,textarea,select,[contenteditable]')) {
                history(e.key.toLowerCase() === 'y' || e.shiftKey);
            } else return;
            e.stopPropagation();
            e.preventDefault();
        }, true);
    }

    function switchSaved(name) {
        const index = page.saved.findIndex(entry => entry.name === name);
        if (index < 0) return global.showMessage?.('该布局已更改，请重新选择');
        if (body.classList.contains('minimal-mode')) {
            const toggle = $('#minimal-mode-toggle');
            toggle.checked = false;
            toggle.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (body.classList.contains('navigation-open')) global.closeNavigation();
        if (useLayout(index)) {
            scrollArea().scrollTo({ top: 0, behavior: canMove() ? 'smooth' : 'instant' });
            global.showMessage?.('已应用「' + name + '」');
        }
    }
    global.homeDesk = { scrollArea, savedNames: () => page.saved.map(s => s.name), switchSaved, fill, start, motion, capture, animate, setEditing, select, reveal, board, setMode,
        isActive: () => page.enabled, settleClock, followClock, rememberStyle, externalChange };
    document.addEventListener('DOMContentLoaded', () => requestAnimationFrame(bind), { once: true });
})(window);
