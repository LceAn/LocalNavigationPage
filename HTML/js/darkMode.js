/* 显示模式独立于界面主题。右上角、设置页和系统变化共用一次渲染。 */
(function (global) {
    'use strict';

    document.addEventListener('DOMContentLoaded', () => {
        const media = global.matchMedia('(prefers-color-scheme: dark)');
        const icon = document.getElementById('theme-icon');
        const choices = document.querySelectorAll('.appearance-modes [data-theme]');

        function readMode() {
            const mode = getSetting('theme');
            if (['light', 'dark', 'auto'].includes(mode)) return mode;
            return getSetting('darkMode') === 'enabled' ? 'dark' : 'light';
        }

        function sync() {
            const mode = readMode();
            const dark = mode === 'dark' || (mode === 'auto' && media.matches);
            document.body.classList.toggle('dark-mode', dark);
            icon?.classList.toggle('ri-sun-line', !dark);
            icon?.classList.toggle('ri-moon-line', dark);
            choices.forEach(choice => choice.setAttribute('aria-pressed', String(choice.dataset.theme === mode)));
        }

        function choose(mode) {
            if (mode === readMode() || !setSetting('theme', mode)) return;
            sync();
            setSetting('darkMode', document.body.classList.contains('dark-mode') ? 'enabled' : 'disabled');
        }

        sync();
        choices.forEach(choice => choice.addEventListener('click', () => choose(choice.dataset.theme)));
        document.getElementById('toggle-mode')?.addEventListener('click', () => {
            choose(document.body.classList.contains('dark-mode') ? 'light' : 'dark');
        });
        media.addEventListener('change', () => { if (readMode() === 'auto') sync(); });
        global.addEventListener('storage', event => {
            if (event.key === 'lnp:settings') sync();
        });
    });
})(window);
