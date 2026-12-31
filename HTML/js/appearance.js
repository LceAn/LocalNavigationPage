/* 两套界面共用导航和组件数据。沿用原来的晴海设置键，升级时不迁移或覆盖已有偏好。 */
(function (global) {
    'use strict';

    const themes = {
        tide:    { primary: 'blue',   scene: 'tide', colorKey: 'customPrimary',        visualKey: 'homeVisualSettings' },
        classic: { primary: 'indigo', scene: 'soft', colorKey: 'classicCustomPrimary', visualKey: 'classicHomeVisualSettings' }
    };
    const scenes = ['tide', 'clean', 'soft', 'mesh', 'focus'];
    const PRIMARY_PRESETS = [
        { id: 'indigo',  name: '靛蓝', light: 'oklch(62% 0.19 268)', dark: 'oklch(73% 0.14 268)', rgbLight: '93 95 239',   rgbDark: '129 140 248' },
        { id: 'violet',  name: '紫',   light: 'oklch(60% 0.20 300)', dark: 'oklch(72% 0.15 300)', rgbLight: '124 77 255',  rgbDark: '167 139 250' },
        { id: 'teal',    name: '青',   light: 'oklch(64% 0.13 195)', dark: 'oklch(74% 0.11 195)', rgbLight: '13 148 166',  rgbDark: '103 198 212' },
        { id: 'green',   name: '绿',   light: 'oklch(64% 0.16 150)', dark: 'oklch(74% 0.13 150)', rgbLight: '34 160 94',   rgbDark: '110 200 150' },
        { id: 'orange',  name: '橙',   light: 'oklch(70% 0.16 55)',  dark: 'oklch(78% 0.13 55)',  rgbLight: '235 130 52',  rgbDark: '246 166 90' },
        { id: 'pink',    name: '粉',   light: 'oklch(66% 0.19 350)', dark: 'oklch(75% 0.15 350)', rgbLight: '225 60 130',  rgbDark: '240 130 170' },
        { id: 'red',     name: '红',   light: 'oklch(60% 0.20 25)',  dark: 'oklch(70% 0.16 25)',  rgbLight: '220 60 60',   rgbDark: '235 110 110' },
        { id: 'blue',    name: '蓝',   light: '#196be4', dark: '#7fb7ff', rgbLight: '25 107 228', rgbDark: '127 183 255' }
    ];

    function applyCustomPrimary(id) {
        const preset = PRIMARY_PRESETS.find(p => p.id === id);
        let el = document.getElementById('custom-primary-css');
        if (!preset) {
            el?.remove();
            return;
        }
        if (!el) {
            el = document.createElement('style');
            el.id = 'custom-primary-css';
            document.head.appendChild(el);
        }
        el.textContent = [
            ':root { --primary-color: ' + preset.light + '; --primary-rgb: ' + preset.rgbLight + '; --primary-dark: ' + preset.dark + '; }',
            '.dark-mode { --primary-color: ' + preset.dark + '; --primary-rgb: ' + preset.rgbDark + '; --primary-dark: ' + preset.light + '; }'
        ].join('\n');

        // 浏览器外壳主题色跟随主色(移动端状态栏)
        const metaLight = document.querySelector('meta[name="theme-color"]:not([media])');
        const metaDark = document.querySelector('meta[name="theme-color"][media]');
        if (metaLight) metaLight.content = preset.light;
        if (metaDark) metaDark.content = preset.dark;
    }

    function preferences() {
        const id = getSetting('interfaceTheme') === 'classic' ? 'classic' : 'tide';
        const theme = themes[id];
        const saved = getSetting(theme.visualKey, {}) || {};
        const primary = getSetting(theme.colorKey);
        const blur = Number.parseInt(saved.blurStrength, 10);
        return {
            id,
            primary: PRIMARY_PRESETS.some(preset => preset.id === primary) ? primary : theme.primary,
            visuals: {
                backgroundStyle: scenes.includes(saved.backgroundStyle) ? saved.backgroundStyle : theme.scene,
                glassEffect: saved.glassEffect !== false,
                liquidEffect: Boolean(saved.liquidEffect),
                deepShadow: Boolean(saved.deepShadow),
                blurStrength: Number.isFinite(blur) ? Math.min(24, Math.max(0, blur)) : 12
            }
        };
    }

    // 缩略图与原选择框共用选项、变更事件及设置存储。选项加载成功后再隐藏原控件。
    function createBackgroundChoices(select) {
        if (!select?.options?.length) return [];
        const group = document.createElement('div');
        group.className = 'background-options';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', select.getAttribute('aria-label'));
        const choices = Array.from(select.options, option => {
            const button = document.createElement('button');
            button.className = 'background-option';
            button.type = 'button';
            button.dataset.scene = option.value;
            const preview = document.createElement('span');
            preview.className = 'background-preview';
            preview.setAttribute('aria-hidden', 'true');
            const check = document.createElement('i');
            check.className = 'ri-check-line';
            preview.append(check);
            button.append(preview, option.textContent);
            button.addEventListener('click', () => {
                if (select.value === option.value) return;
                select.value = option.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            });
            group.append(button);
            return button;
        });
        select.after(group);
        select.hidden = true;
        return choices;
    }

    function bind() {
        const homeBackgroundStyleSelect = document.getElementById('home-background-style');
        const homeGlassEffectToggle = document.getElementById('home-glass-effect');
        const homeLiquidEffectToggle = document.getElementById('home-liquid-effect');
        const homeDeepShadowToggle = document.getElementById('home-deep-shadow');
        const homeBlurStrengthInput = document.getElementById('home-blur-strength');
        const homeBlurValue = document.getElementById('home-blur-value');
        const homeVisualClassNames = [
            ...scenes.map(scene => 'homepage-background-' + scene),
            'home-glass-enabled',
            'home-liquid-enabled',
            'home-shadow-deep'
        ];

        function applyHomeVisualSettings(settings) {
            const body = document.body;
            body.classList.remove(...homeVisualClassNames);
            body.classList.add(`homepage-background-${settings.backgroundStyle}`);
            body.classList.toggle('home-glass-enabled', settings.glassEffect);
            body.classList.toggle('home-liquid-enabled', settings.liquidEffect);
            body.classList.toggle('home-shadow-deep', settings.deepShadow);
            document.documentElement.style.setProperty('--home-glass-blur', `${settings.blurStrength}px`);
        }

        const backgroundChoices = createBackgroundChoices(homeBackgroundStyleSelect);
        function syncHomeVisualControls(settings) {
            if (homeBackgroundStyleSelect) homeBackgroundStyleSelect.value = settings.backgroundStyle;
            backgroundChoices.forEach(button => {
                button.setAttribute('aria-pressed', String(button.dataset.scene === settings.backgroundStyle));
            });
            if (homeGlassEffectToggle) homeGlassEffectToggle.checked = settings.glassEffect;
            if (homeLiquidEffectToggle) homeLiquidEffectToggle.checked = settings.liquidEffect;
            if (homeDeepShadowToggle) homeDeepShadowToggle.checked = settings.deepShadow;
            if (homeBlurStrengthInput) homeBlurStrengthInput.value = settings.blurStrength;
            if (homeBlurValue) homeBlurValue.textContent = `${settings.blurStrength}px`;
        }

        const choices = document.querySelectorAll('[data-interface-choice]');
        const swatches = document.getElementById('theme-swatches');
        const buttons = PRIMARY_PRESETS.map(preset => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'theme-swatch';
            button.dataset.preset = preset.id;
            button.setAttribute('aria-label', '主题色 ' + preset.name);
            const dot = document.createElement('span');
            dot.className = 'swatch-dot';
            dot.style.background = preset.light;
            const label = document.createElement('span');
            label.className = 'swatch-name';
            button.append(dot, label);
            button.addEventListener('click', () => {
                const { id, primary } = preferences();
                if (primary === preset.id) return;
                const theme = themes[id];
                if (setSetting(theme.colorKey, preset.id)) {
                    sync();
                    global.showMessage?.('主题色已切换');
                }
            });
            return { button, label, preset };
        });
        swatches?.replaceChildren(...buttons.map(entry => entry.button));

        let last;
        function sync() {
            const state = preferences();
            // 线路、天气等也会写入同一存储容器，不因无关变更重绘设置面板。
            const signature = JSON.stringify(state);
            if (signature === last) return;
            last = signature;
            const changed = state.id !== document.body.dataset.interfaceTheme;
            document.body.dataset.interfaceTheme = state.id;
            choices.forEach(choice => {
                choice.setAttribute('aria-pressed', String(choice.dataset.interfaceChoice === state.id));
            });
            applyHomeVisualSettings(state.visuals);
            syncHomeVisualControls(state.visuals);
            applyCustomPrimary(state.primary);
            for (const { button, label, preset } of buttons) {
                const active = preset.id === state.primary;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
                label.textContent = preset.name + (themes[state.id].primary === preset.id ? '（默认）' : '');
            }
            if (changed) global.dispatchEvent(new Event('lnp:interface-theme'));
        }

        choices.forEach(choice => choice.addEventListener('click', () => {
            const id = choice.dataset.interfaceChoice;
            if (id !== preferences().id && setSetting('interfaceTheme', id)) sync();
        }));

        function updateHomeVisualSettings(patch, message) {
            const { id, visuals } = preferences();
            if (setSetting(themes[id].visualKey, { ...visuals, ...patch })) {
                sync();
                if (message) global.showMessage?.(message);
            } else {
                syncHomeVisualControls(visuals);
                applyHomeVisualSettings(visuals);
            }
        }

        if (homeBackgroundStyleSelect) {
            homeBackgroundStyleSelect.addEventListener('change', function() {
                updateHomeVisualSettings({ backgroundStyle: this.value }, '已更新首页背景');
            });
        }

        if (homeGlassEffectToggle) {
            homeGlassEffectToggle.addEventListener('change', function() {
                updateHomeVisualSettings({ glassEffect: this.checked }, this.checked ? '已启用首页玻璃质感' : '已关闭首页玻璃质感');
            });
        }

        if (homeLiquidEffectToggle) {
            homeLiquidEffectToggle.addEventListener('change', function() {
                updateHomeVisualSettings({ liquidEffect: this.checked }, this.checked ? '已启用液态背景' : '已关闭液态背景');
            });
        }

        if (homeDeepShadowToggle) {
            homeDeepShadowToggle.addEventListener('change', function() {
                updateHomeVisualSettings({ deepShadow: this.checked }, this.checked ? '已增强首页阴影' : '已恢复柔和阴影');
            });
        }

        if (homeBlurStrengthInput) {
            homeBlurStrengthInput.addEventListener('input', function() {
                const blurStrength = Number.parseInt(this.value, 10) || 0;
                document.documentElement.style.setProperty('--home-glass-blur', `${blurStrength}px`);
                if (homeBlurValue) {
                    homeBlurValue.textContent = `${blurStrength}px`;
                }
            });
            homeBlurStrengthInput.addEventListener('change', function() {
                updateHomeVisualSettings({ blurStrength: Number.parseInt(this.value, 10) || 0 }, '已更新玻璃模糊强度');
            });
        }

        sync();
        global.addEventListener('storage', event => {
            if (event.key === 'lnp:settings') sync();
        });
    }

    document.addEventListener('DOMContentLoaded', bind);
})(window);
