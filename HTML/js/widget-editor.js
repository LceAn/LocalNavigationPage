/* widget-editor.js — 首页小组件的就地编辑（v1.95）
 *
 * 参考 iOS 桌面小组件的编辑方式：点时钟 / 日期 / 天气，直接在它下面弹出一块
 * 玻璃面板，改样式、布局、单位、显示项，改完立刻生效，不用再钻进设置里翻。
 *
 * 实现取巧：面板里的控件并不直接写设置，而是操作设置页里那批真实控件
 * （select / checkbox / input）并派发 change 事件，复用它们已有的保存与重渲染逻辑，
 * 避免两套状态不同步。
 */
(function (global) {
    'use strict';

    let panel = null;
    let currentAnchor = null;

    const CONFIG = {
        clock: {
            title: '时钟',
            groups: [
                { label: '样式', select: 'clock-style-select' },
                { label: '布局', select: 'clock-layout-select' }
            ],
            toggles: [
                ['显示时间', 'show-time-toggle'],
                ['显示日期', 'show-date-toggle'],
                ['显示秒', 'show-seconds-toggle']
            ]
        },
        weather: {
            title: '天气',
            groups: [
                { label: '单位', select: 'weather-unit-select' }
            ],
            toggles: [
                ['显示天气', 'show-weather-toggle']
            ],
            text: [['城市名称', 'weather-city-input', '例如 shanghai']]
        }
    };

    function ensurePanel() {
        if (panel) return panel;
        panel = document.createElement('div');
        panel.id = 'widget-editor';
        panel.className = 'widget-editor';
        panel.hidden = true;
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', '小组件设置');
        document.body.append(panel);
        return panel;
    }

    function close() {
        if (!panel) return;
        panel.hidden = true;
        currentAnchor?.classList.remove('is-widget-editing');
        currentAnchor = null;
    }

    function buildHead(title) {
        const head = document.createElement('div');
        head.className = 'widget-editor-head';
        const strong = document.createElement('strong');
        strong.textContent = title;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'widget-editor-close';
        button.setAttribute('aria-label', '关闭');
        const icon = document.createElement('i');
        icon.className = 'ri-close-line';
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon);
        button.addEventListener('click', close);
        head.append(strong, button);
        return head;
    }

    function buildGroup(labelText, node) {
        if (!node) return null;
        const group = document.createElement('div');
        group.className = 'widget-editor-group';
        const label = document.createElement('span');
        label.className = 'widget-editor-label';
        label.textContent = labelText;
        group.append(label, node);
        return group;
    }

    // 从设置页的真实 select 生成一排 chips
    function chipsFromSelect(selectId) {
        const select = document.getElementById(selectId);
        if (!select) return null;
        const wrap = document.createElement('div');
        wrap.className = 'widget-chips';
        [...select.options].forEach(option => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'widget-chip' + (option.value === select.value ? ' is-active' : '');
            chip.textContent = option.textContent;
            chip.addEventListener('click', () => {
                select.value = option.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                wrap.querySelectorAll('.widget-chip').forEach(el => el.classList.toggle('is-active', el === chip));
            });
            wrap.append(chip);
        });
        return wrap;
    }

    function toggleRow(labelText, inputId) {
        const input = document.getElementById(inputId);
        if (!input) return null;
        const row = document.createElement('label');
        row.className = 'widget-toggle-row';
        const text = document.createElement('span');
        text.textContent = labelText;
        const switchWrap = document.createElement('span');
        switchWrap.className = 'toggle-switch';
        const clone = document.createElement('input');
        clone.type = 'checkbox';
        clone.checked = input.checked;
        clone.addEventListener('change', () => {
            input.checked = clone.checked;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
        const slider = document.createElement('span');
        slider.className = 'toggle-slider';
        switchWrap.append(clone, slider);
        row.append(text, switchWrap);
        return row;
    }

    function textRow(labelText, inputId, placeholder) {
        const input = document.getElementById(inputId);
        if (!input) return null;
        const row = document.createElement('label');
        row.className = 'widget-text-row';
        const text = document.createElement('span');
        text.textContent = labelText;
        const field = document.createElement('input');
        field.type = 'text';
        field.value = input.value;
        field.placeholder = placeholder || '';
        field.addEventListener('change', () => {
            input.value = field.value;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
        row.append(text, field);
        return row;
    }

    function position(target) {
        const rect = target.getBoundingClientRect();
        panel.style.visibility = 'hidden';
        panel.hidden = false;
        const box = panel.getBoundingClientRect();
        const left = Math.min(Math.max(10, rect.left + rect.width / 2 - box.width / 2), window.innerWidth - box.width - 10);
        const below = rect.bottom + 10;
        const above = rect.top - box.height - 10;
        // 搜索框是首页的视觉中心，面板不要压住它：至少落在搜索框下沿之外
        const searchBox = document.querySelector('.search-container');
        const floor = searchBox ? searchBox.getBoundingClientRect().bottom + 12 : 0;
        let top = below + box.height <= window.innerHeight - 10 ? below : Math.max(10, above);
        if (floor && top < floor) top = floor;
        top = Math.min(top, Math.max(10, window.innerHeight - box.height - 10));
        panel.style.left = left + 'px';
        panel.style.top = top + 'px';
        panel.style.visibility = '';
    }

    function open(kind, target) {
        const config = CONFIG[kind];
        if (!config) return;
        const box = ensurePanel();
        if (currentAnchor === target && !box.hidden) { close(); return; }
        currentAnchor?.classList.remove('is-widget-editing');
        currentAnchor = target;
        target.classList.add('is-widget-editing');
        box.replaceChildren();
        box.append(buildHead(config.title));
        (config.groups || []).forEach(group => {
            const node = buildGroup(group.label, chipsFromSelect(group.select));
            if (node) box.append(node);
        });
        if (config.text) {
            config.text.forEach(([label, id, placeholder]) => {
                const node = textRow(label, id, placeholder);
                if (node) box.append(node);
            });
        }
        if (config.toggles) {
            const wrap = document.createElement('div');
            wrap.className = 'widget-editor-toggles';
            config.toggles.forEach(([label, id]) => {
                const row = toggleRow(label, id);
                if (row) wrap.append(row);
            });
            if (wrap.childElementCount) box.append(wrap);
        }
        position(target);
    }

    function bind() {
        const clock = document.getElementById('current-time');
        const date = document.getElementById('current-date');
        const weather = document.getElementById('weather-info');
        [clock, date].forEach(el => {
            if (!el) return;
            el.classList.add('is-widget-editable');
            el.addEventListener('click', event => {
                event.stopPropagation();
                open('clock', clock);
            });
        });
        if (weather) {
            weather.classList.add('is-widget-editable');
            weather.addEventListener('click', event => {
                event.stopPropagation();
                open('weather', weather);
            });
        }
        document.addEventListener('pointerdown', event => {
            if (!panel || panel.hidden) return;
            if (panel.contains(event.target)) return;
            if (currentAnchor?.contains(event.target)) return;
            close();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && panel && !panel.hidden) close();
        });
        window.addEventListener('resize', close);
        document.addEventListener('scroll', close, true);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
})(typeof window !== 'undefined' ? window : globalThis);
