/* 首页和设置共用一套组件说明。已有选项交给原控件保存，新布局只保存枚举值。 */
(function (global) {
    'use strict';

    const OPTIONS = {
        homeFlow: { center: '经典居中', left: '左对齐', first: '搜索在上', split: '左右分栏' },
        homeGap: { regular: '标准', close: '紧凑', airy: '舒展' },
        infoFlow: { stack: '时钟在上', row: '横排', column: '纵排' },
        titleLook: { simple: '简洁', accent: '渐变', plaque: '玻璃铭牌', serif: '书卷', badge: '标签', line: '侧边线' },
        titlePlace: { top: '信息条上方', bottom: '信息条下方' },
        dateLook: { simple: '简洁', pill: '胶囊', calendar: '日历签', ticket: '星期票', leaf: '台历' },
        weatherLook: { simple: '简洁', pill: '胶囊', card: '气象卡', icon: '大图标', sky: '天空渐变' },
        searchWidth: { regular: '标准', narrow: '精简', wide: '宽屏' },
        gridLook: { square: '圆角', round: '圆形', row: '横向卡片', board: '玻璃托盘', tile: '独立方卡', halo: '光环' },
        panelLook: { standard: '标准', soft: '悬浮', edge: '细描边', stripe: '标记色' }
    };
    const CONFIG = {
        layout: {
            title: '布局', icon: 'layout-4',
            groups: [['整体排列', 'homeFlow'], ['组件间距', 'homeGap'], ['信息条', 'infoFlow']],
            toggles: [['显示信息条', 'show-home-info']]
        },
        title: {
            title: '标题', icon: 'heading', target: '.page-header h1',
            text: ['标题文字', 'site-title-input', '我的导航'],
            groups: [['外观', 'titleLook'], ['位置', 'titlePlace']],
            toggles: [['显示标题', 'show-home-title']]
        },
        clock: {
            title: '时钟', icon: 'time', target: '#current-time',
            groups: [['样式', 'clock-style-select'], ['位置', 'clock-layout-select'], ['信息条', 'infoFlow']],
            toggles: [['显示时间', 'show-time-toggle'], ['显示秒数', 'show-seconds-toggle'], ['24 小时制', '24hour-toggle']]
        },
        date: {
            title: '日期', icon: 'calendar', target: '#current-date',
            groups: [['外观', 'dateLook'], ['日期格式', 'date-format-select'], ['信息条', 'infoFlow']],
            toggles: [['显示日期', 'show-date-toggle']]
        },
        weather: {
            title: '天气', icon: 'cloud', target: '#weather-info',
            text: ['城市', 'weather-city-input', '例如 Shanghai'],
            groups: [['外观', 'weatherLook'], ['温度单位', 'weather-unit-select'], ['信息条', 'infoFlow']],
            toggles: [['显示天气', 'show-weather-toggle'], ['全屏天气特效', 'weather-effects-toggle']]
        },
        search: {
            title: '搜索', icon: 'search', target: '.home-header .search-container',
            groups: [['位置', 'search-layout-select'], ['居中宽度', 'searchWidth'], ['外观', 'search-box-style']],
            toggles: [['显示搜索框', 'show-home-search']]
        },
        grid: {
            title: '图标', icon: 'apps-2', target: '#home-icon-grid',
            groups: [['外观', 'gridLook'], ['尺寸', 'home-icon-grid-size'], ['列数', 'home-icon-grid-columns'],
                ['排序', 'home-icon-grid-sort'], ['数量', 'home-icon-grid-limit']],
            toggles: [['显示图标网格', 'show-home-icon-grid'], ['显示名称', 'home-icon-grid-show-name']]
        },
        panel: {
            title: '快捷面板', icon: 'dashboard',
            groups: [['卡片外观', 'panelLook'], ['布局', 'shortcut-panel-layout'], ['密度', 'home-density-select'], ['背景', 'shortcut-panel-surface']],
            toggles: [['显示最近使用', 'show-recent-links']]
        }
    };

    if (global.homeDesk) {
        CONFIG.library = { title: '小组件', icon: 'add-circle', groups: [], toggles: [] };
    }
    function configFor(kind) {
        const tool = global.DeskWidgets?.catalog[kind];
        return tool ? { title: tool[0], icon: tool[1], groups: [], toggles: [] } : CONFIG[kind];
    }
    const infoParts = ['show-time-toggle', 'show-date-toggle', 'show-weather-toggle'];
    const byId = id => document.getElementById(id);
    const storageKey = 'homeWidgetLayout';
    const isClassic = () => document.body.dataset.interfaceTheme === 'classic';
    let layout, panel, dock, studio, anchor, active;
    let selected = 'layout';
    const editing = () => document.body.classList.contains('home-editing');

    function normalizeLayout(values) {
        const next = {};
        for (const [key, options] of Object.entries(OPTIONS)) {
            const value = values?.[key];
            const fallback = key === 'infoFlow' && isClassic() ? 'row' : Object.keys(options)[0];
            next[key] = Object.keys(options).includes(value) ? value : fallback;
        }
        return next;
    }

    function applyLayout(values) {
        layout = normalizeLayout(values);
        Object.assign(document.body.dataset, layout);
    }

    function write(id, value, event = 'change') {
        const input = byId(id);
        const prop = input.type === 'checkbox' ? 'checked' : 'value';
        if (input[prop] === value) return;
        input[prop] = value;
        input.dispatchEvent(new Event(event, { bubbles: true }));
    }

    function choose(key, value) {
        if (!global.homeDesk) return applyChoice(key, value);
        const current = () => OPTIONS[key] ? layout[key] : byId(key).value;
        const before = current();
        const apply = option => {
            global.homeDesk.motion(() => applyChoice(key, option));
            if (key === 'clock-style-select' && !global.matchMedia('(prefers-reduced-motion: reduce)').matches
                    && !document.body.classList.contains('animations-off')) {
                byId('current-time').animate?.([{ opacity: .45 }, { opacity: 1 }], { duration: 200 });
            }
        };
        if (before === value && key !== 'homeFlow') return;
        apply(value);
        if (current() !== value || !['clock-style-select', 'dateLook', 'date-format-select', 'weatherLook',
            'titleLook', 'search-box-style', 'panelLook', 'homeGap', 'titlePlace', 'searchWidth'].includes(key)) return;
        global.homeDesk.rememberStyle(redo => {
            if (current() !== (redo ? before : value)) return false;
            apply(redo ? value : before);
            return true;
        });
    }

    function applyChoice(key, value) {
        if (!OPTIONS[key]) return write(key, value);
        if (key === 'gridLook' && value === 'row') write('home-icon-grid-show-name', true);
        // 只在主动选择整页预设时把悬浮组件放回文档流，加载旧偏好时保持原位置。
        if (key === 'homeFlow') {
            write('clock-layout-select', 'default');
            write('search-layout-select', 'default');
        }
        applyLayout({ ...layout, [key]: value });
        // 仅信息条的默认排列随主题变化。其余布局、组件可见性和拖动位置始终共享。
        const saved = getSetting(storageKey, {});
        const infoFlow = isClassic() ? saved?.infoFlow : layout.infoFlow;
        const classicInfoFlow = isClassic() ? layout.infoFlow : saved?.classicInfoFlow;
        setSetting(storageKey, { ...layout, infoFlow, classicInfoFlow });
        sync();
    }

    function element(tag, className, text) {
        const el = document.createElement(tag);
        el.className = className;
        if (text) el.textContent = text;
        return el;
    }

    function button(className, text, icon, action) {
        const el = element('button', className, text);
        el.type = 'button';
        if (icon) {
            const glyph = element('i', 'ri-' + icon + (icon === 'heading' ? '' : '-line'));
            glyph.setAttribute('aria-hidden', 'true');
            el.prepend(glyph);
        }
        el.addEventListener('click', action);
        return el;
    }

    function group(label, key) {
        const block = element('div', 'widget-editor-group');
        if (['homeFlow', 'homeGap', 'infoFlow', 'titlePlace', 'searchWidth', 'clock-layout-select', 'search-layout-select'].includes(key)) {
            block.classList.add('widget-flow-only');
        }
        const chips = element('div', 'widget-chips');
        chips.setAttribute('role', 'group');
        chips.setAttribute('aria-label', label);
        const options = OPTIONS[key] ? Object.entries(OPTIONS[key])
            : Array.from(byId(key).options, opt => [opt.value, opt.textContent]);
        if (key === 'clock-style-select' && global.homeDesk) {
            const priority = ['analog', 'blocks', 'orbit'];
            const rank = ([value]) => priority.includes(value) ? priority.indexOf(value) : priority.length;
            options.sort((a, b) => rank(a) - rank(b));
        }
        for (const [value, name] of options) {
            const chip = button('widget-chip', name, null, () => choose(key, value));
            chip.dataset.option = key;
            chip.value = value;
            if (key === 'clock-style-select' && global.homeDesk) {
                chips.classList.add('desk-faces');
                const sample = element('span', 'desk-face');
                sample.setAttribute('aria-hidden', 'true');
                sample.append(element('b', '', '09'), element('span', '', ':'), element('b', '', '41'));
                chip.dataset.face = value;
                chip.prepend(sample);
            }
            if (key === 'homeFlow') {
                chips.classList.add('widget-previews');
                const drawing = element('span', 'widget-diagram');
                drawing.setAttribute('aria-hidden', 'true');
                drawing.append(element('b', 'diagram-time'), element('b', 'diagram-search'), element('b', 'diagram-grid'));
                chip.prepend(drawing);
            }
            chips.append(chip);
        }
        block.append(element('span', 'widget-editor-label', label), chips);
        return block;
    }

    function toggleRow(label, id) {
        const row = element('label', 'widget-toggle-row');
        const wrap = element('span', 'toggle-switch');
        const clone = document.createElement('input');
        clone.type = 'checkbox';
        clone.dataset.mirror = id;
        clone.addEventListener('change', () => {
            const checked = clone.checked;
            if (checked && infoParts.includes(id)) {
                write('show-home-info', true);
            }
            write(id, checked);
            sync();
        });
        wrap.append(clone, element('span', 'toggle-slider'));
        row.append(element('span', '', label), wrap);
        return row;
    }

    function textRow(label, id, placeholder) {
        const row = element('label', 'widget-text-row');
        const field = document.createElement('input');
        field.type = 'text';
        field.dataset.mirror = id;
        field.placeholder = placeholder;
        const event = id === 'site-title-input' ? 'input' : 'change';
        field.addEventListener(event, () => {
            if (event === 'input') write('show-home-title', true);
            write(id, field.value, event);
        });
        field.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); field.blur(); }
        });
        row.append(element('span', '', label), field);
        return row;
    }

    function sync() {
        for (const root of [studio, panel]) {
            if (!root || root.hidden) continue;
            root.querySelectorAll('[data-option]').forEach(chip => {
                const key = chip.dataset.option;
                if (key === 'home-icon-grid-columns') chip.disabled = layout.gridLook === 'row' && byId('home-icon-grid-show-name').checked;
                const current = OPTIONS[key] ? layout[key] : byId(key).value;
                const pressed = chip.value === current;
                chip.classList.toggle('is-active', pressed);
                chip.setAttribute('aria-pressed', String(pressed));
            });
            root.querySelectorAll('[data-mirror]').forEach(clone => {
                const id = clone.dataset.mirror;
                const source = byId(id);
                if (clone.type === 'checkbox') {
                    const part = infoParts.includes(id);
                    clone.checked = source.checked && (!part || byId('show-home-info').checked);
                } else if (clone !== document.activeElement) clone.value = source.value;
            });
        }
    }

    function fill(root, kind) {
        const config = configFor(kind);
        if (kind === 'clock' && global.homeDesk) root.append(group('样式', 'clock-style-select'));
        global.homeDesk?.fill(root, kind);
        if (kind === 'library' || global.DeskWidgets?.catalog[kind]) return;
        if (config.text) root.append(textRow(...config.text));
        if (kind === 'weather') {
            const reload = element('button', 'widget-weather-reload', '刷新天气');
            reload.type = 'button';
            reload.addEventListener('click', async () => {
                reload.disabled = true;
                reload.textContent = '更新中…';
                try { await window.updateWeather?.(true); }
                finally {
                    reload.disabled = false;
                    reload.textContent = '刷新天气';
                }
            });
            root.append(reload);
        }
        if (kind === 'grid') {
            root.append(element('p', 'widget-tip', '拖动图标可手动排序。横向卡片按可用宽度排列，需开启显示名称。'));
        } else if (kind === 'layout') {
            root.append(element('p', 'widget-tip widget-flow-only', '选择整体排列会将悬浮的时钟和搜索框放回页面。窄屏时左右分栏自动上下排列。'));
        }
        for (const [label, key] of config.groups) {
            if (key === 'clock-style-select' && global.homeDesk) continue;
            root.append(group(label, key));
        }
        const toggles = element('div', 'widget-editor-toggles');
        for (const toggle of config.toggles) toggles.append(toggleRow(...toggle));
        root.append(toggles);
        sync();
    }

    function mark(root, kind) {
        if (global.DeskWidgets?.catalog[kind]) kind = 'library';
        root.querySelectorAll('[data-widget]').forEach(el => {
            el.setAttribute('aria-pressed', String(el.dataset.widget === kind));
        });
    }

    function close(switching = false) {
        if (!panel || panel.hidden) return;
        const before = switching !== true && editing() && global.homeDesk?.isActive() ? global.homeDesk.capture() : null;
        if (panel.contains(document.activeElement)) document.activeElement.blur();
        panel.hidden = true;
        anchor?.classList.remove('is-widget-editing');
        anchor = active = null;
        mark(dock, null);
        if (before) global.homeDesk.animate(before);
        else if (switching !== true && editing()) global.homeDesk?.settleClock();
    }

    function position() {
        if (panel.hidden || editing() || !anchor) return;
        const rect = anchor.getBoundingClientRect();
        const { offsetWidth: width, offsetHeight: height } = panel;
        const top = rect.bottom + height + 20 > innerHeight ? rect.top - height - 10 : rect.bottom + 10;
        panel.style.left = Math.max(10, Math.min(rect.left + (rect.width - width) / 2, innerWidth - width - 10)) + 'px';
        panel.style.top = Math.max(10, Math.min(top, innerHeight - height - 10)) + 'px';
    }

    function open(kind, force = false) {
        if (kind === active && !force) return close();
        const before = panel.hidden && editing() && global.homeDesk?.isActive() ? global.homeDesk.capture() : null;
        close(true);
        active = kind;
        const config = configFor(kind);
        global.homeDesk?.select(kind);
        anchor = config.target ? document.querySelector(config.target) : null;
        anchor?.classList.add('is-widget-editing');
        mark(dock, kind);
        const head = element('div', 'widget-editor-head');
        const dismiss = button('widget-editor-close', '', 'close', close);
        dismiss.setAttribute('aria-label', '关闭组件设置');
        head.append(element('strong', '', config.title), dismiss);
        panel.setAttribute('aria-label', config.title + '设置');
        panel.replaceChildren(head);
        panel.style.removeProperty('left');
        panel.style.removeProperty('top');
        panel.hidden = false;
        fill(panel, kind);
        panel.scrollTop = 0;
        position();
        if (before) global.homeDesk.animate(before);
        if (editing() && global.homeDesk?.isActive()) {
            requestAnimationFrame(() => { if (kind === active) global.homeDesk.reveal(kind); });
        }
    }

    function toolbar(action) {
        const bar = element('div', 'widget-tabs');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', '选择首页组件');
        for (const [kind, config] of Object.entries(CONFIG)) {
            const tab = button('widget-tab', config.title, config.icon, () => action(kind));
            tab.dataset.widget = kind;
            tab.dataset.keywords = [config.title, ...config.groups.map(([name]) => name),
                ...config.toggles.map(([name]) => name), ...(kind === 'grid' ? ['常用图标', '图标网格', '图标大小', '手动排序'] : [])].join('|');
            if (kind === 'library') {
                tab.dataset.keywords += '|便签|待办|月历|日历|番茄钟|计时|倒数日|时区|时间进度|线路概览|AI 工具箱';
            }
            if (kind === 'layout') tab.dataset.keywords += '|自由桌面|拖动|网格|模板|缩放|固定|整理空位|组件总览|定位组件|微调|导入布局|导出布局|我的布局|收藏布局';
            if (kind === 'clock') tab.dataset.keywords += '|字号|指针表盘|环形刻度';
            tab.title = config.title;
            tab.setAttribute('aria-label', config.title);
            tab.setAttribute('aria-pressed', 'false');
            bar.append(tab);
        }
        return bar;
    }

    function setEditing(value) {
        close();
        dock.hidden = !value;
        global.homeDesk?.setEditing(value);
        document.querySelector('.home-header .search-container').inert = value;
        if (value) dock.querySelector('button').focus({ preventScroll: true });
        else byId('home-grid-edit')?.focus({ preventScroll: true });
    }

    function bind() {
        const reload = () => {
            const saved = getSetting(storageKey, {});
            applyLayout(isClassic() ? { ...saved, infoFlow: saved?.classicInfoFlow } : saved);
        };
        global.addEventListener('lnp:interface-theme', () => { reload(); sync(); });
        reload();
        dock = element('div', 'widget-dock');
        dock.hidden = true;
        const done = button('widget-done', '完成', 'check', () => global.setHomeEditing(false));
        done.setAttribute('aria-label', '完成编辑');
        dock.append(toolbar(open), done);
        panel = element('div', 'widget-editor');
        panel.id = 'widget-editor';
        panel.setAttribute('role', 'dialog');
        panel.hidden = true;
        document.body.append(dock, panel);

        studio = byId('widget-studio');
        const body = element('div', 'widget-studio-body');
        function select(kind) {
            selected = kind;
            mark(studio, selected);
            body.replaceChildren();
            fill(body, selected);
        }
        global.homeWidgetEditor.show = kind => editing() ? open(kind, true) : select(kind);
        studio.append(toolbar(select), body);
        select(selected);
        byId('edit-home-now').addEventListener('click', () => {
            global.closeSettingsPanel();
            if (document.body.classList.contains('navigation-open')) global.closeNavigation();
            if (global.homeDesk) global.homeDesk.start(null, false);
            else global.setHomeEditing(true);
            if (selected !== 'layout') open(selected);
        });

        for (const kind of ['clock', 'date', 'weather', 'title', 'search', 'grid']) {
            const target = document.querySelector(CONFIG[kind].target);
            if (['clock', 'date', 'weather'].includes(kind)) target.classList.add('is-widget-editable');
            // 搜索内容在编辑时 inert，外壳接收点击。图标本身仍由拖放、添加和移除处理。
            const hit = kind === 'search' ? target.parentElement : target;
            hit.addEventListener('click', event => {
                if (document.body.classList.contains('desk-preview')) return;
                if (!editing() && !target.classList.contains('is-widget-editable')) return;
                if (kind === 'grid' && event.target !== target) return;
                event.stopPropagation();
                event.preventDefault();
                open(kind);
            });
        }
        document.addEventListener('pointerdown', event => {
            if (panel.hidden || panel.contains(event.target) || dock.contains(event.target)) return;
            if (editing() && event.target.closest?.('.desk-item, .desk-bar-controls, .desk-font-grip')) return;
            if (anchor?.contains(event.target) || (active === 'search' && anchor.parentElement.contains(event.target))) return;
            close();
        });
        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
            if (!panel.hidden) close();
            else if (editing() && !byId('home-grid-add-panel')) global.setHomeEditing(false);
            else if (editing()) document.querySelector('.home-grid-add-close')?.click();
            else return;
            event.preventDefault();
            event.stopPropagation();
        }, true);
        document.addEventListener('lnp:settings-page', event => {
            if (!event.detail.tab) return;
            global.setHomeEditing(false);
            close();
            sync();
        });
        document.addEventListener('change', event => {
            if (event.target.id && event.target.closest('#settings-box')) sync();
        });
        document.addEventListener('input', event => {
            if (event.target.id === 'site-title-input') sync();
        });
        global.addEventListener('storage', event => {
            if (event.key === 'lnp:settings' || !event.key) { reload(); sync(); }
        });
        global.addEventListener('navigation-config-applied', () => { reload(); sync(); });
        global.addEventListener('resize', position);
        global.addEventListener('scroll', position, { passive: true });
        requestAnimationFrame(sync);
    }

    global.homeWidgetEditor = { setEditing, dismiss: close, openGrid: () => open('grid') };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
})(typeof window !== 'undefined' ? window : globalThis);
