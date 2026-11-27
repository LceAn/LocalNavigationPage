/* ai-collect.js — 设置 → 数据 → 本机服务收集 →「AI 收集」面板
 *
 * 与 scan-panel.js 并列的第二种收集方式：不调 /api/scan，而是生成一段自包含提示词，
 * 由用户复制给外部 AI 执行。提示词正文见 ai-collect-prompt.js（加载顺序在前）。
 * 依赖：window.AiCollectPrompt；可选全局 links（main.js 维护）用于注入已有分类。
 */
(function () {
    const switcher = document.getElementById('scan-mode');
    const promptBody = document.getElementById('ai-prompt-body');
    if (!switcher || !promptBody) return;

    const copyButton = document.getElementById('ai-prompt-copy');
    const downloadButton = document.getElementById('ai-prompt-download');
    const meta = document.getElementById('ai-prompt-meta');
    const panels = [...document.querySelectorAll('[data-scan-panel]')];
    const tabs = [...switcher.querySelectorAll('[data-mode]')];

    function currentCategories() {
        // links 是 links-data.js 的顶层 let，经典脚本共享词法环境；未加载时安全降级
        const source = (typeof links !== 'undefined' && Array.isArray(links)) ? links : [];
        const seen = new Set();
        for (const link of source) {
            const name = String(link?.category || '').trim();
            if (name) seen.add(name);
        }
        return [...seen];
    }

    function currentSelfPort() {
        if (!/^https?:$/.test(location.protocol)) return '';
        if (location.port) return location.port;
        return location.protocol === 'https:' ? '443' : '80';
    }

    // main.js 的 currentVersion 声明在它自己的闭包里，这里拿不到；关于页面的版本号由它维护，读那里。
    // （曾经写成同名的 function currentVersion()：函数名遮蔽了外层变量，String(自己) 得到的是整段源码，
    //   提示词结尾因此带着一段 JS 代码。）
    function appVersion() {
        return (document.getElementById('current-version')?.textContent || '').trim();
    }

    let promptText = '';

    function buildPrompt() {
        const categories = currentCategories();
        const selfPort = currentSelfPort();
        promptText = window.AiCollectPrompt.buildAiCollectPrompt({
            categories,
            selfPort,
            version: appVersion()
        });
        promptBody.textContent = promptText;
        if (meta) {
            const parts = [`已注入 ${categories.length} 个现有分类`];
            if (selfPort) parts.push(`跳过导航页端口 ${selfPort}`);
            meta.textContent = parts.join(' · ');
        }
    }

    function setMode(mode) {
        for (const tab of tabs) {
            const active = tab.dataset.mode === mode;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
        }
        for (const panel of panels) {
            panel.hidden = panel.dataset.scanPanel !== mode;
        }
        if (mode === 'ai') buildPrompt();
    }

    switcher.addEventListener('click', event => {
        const tab = event.target.closest('[data-mode]');
        if (tab) setMode(tab.dataset.mode);
    });

    // 标签页键盘操作：左右方向键循环，Home / End 跳首尾
    switcher.addEventListener('keydown', event => {
        const index = tabs.indexOf(document.activeElement);
        if (index === -1) return;
        let next = -1;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        if (next === -1) return;
        event.preventDefault();
        setMode(tabs[next].dataset.mode);
        tabs[next].focus();
    });

    // 复制失败时的兜底：临时 textarea + execCommand（老浏览器 / 非安全上下文）
    function legacyCopy(text) {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
        document.body.append(area);
        area.select();
        let copied = false;
        try { copied = document.execCommand('copy'); } catch { copied = false; }
        area.remove();
        return copied;
    }

    function flashButton(button, text, success) {
        const label = button?.querySelector('span');
        if (!label) return;
        if (!button.dataset.label) button.dataset.label = label.textContent;
        label.textContent = text;
        button.classList.toggle('is-done', Boolean(success));
        clearTimeout(button._resetTimer);
        button._resetTimer = setTimeout(() => {
            label.textContent = button.dataset.label;
            button.classList.remove('is-done');
        }, 2200);
    }

    async function copyPrompt() {
        if (!promptText) buildPrompt();
        let ok = false;
        try {
            await navigator.clipboard.writeText(promptText);
            ok = true;
        } catch {
            ok = legacyCopy(promptText);
        }
        flashButton(copyButton, ok ? '已复制' : '复制失败', ok);
        window.showMessage?.(ok ? '提示词已复制，粘贴给 AI 即可' : '复制失败，请手动全选提示词', ok ? 'success' : 'error');
    }

    function downloadPrompt() {
        if (!promptText) buildPrompt();
        const blob = new Blob([promptText], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'LocalNavigationPage-AI收集提示词.md';
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        flashButton(downloadButton, '已下载', true);
    }

    copyButton?.addEventListener('click', copyPrompt);
    downloadButton?.addEventListener('click', downloadPrompt);

    // 首次进入设置时先构建一次，保证搜索/折叠后切到 AI 页有内容
    buildPrompt();
})();
