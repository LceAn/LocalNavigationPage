/* ai-collect.js — 设置 → 数据 → 本机服务收集 →「AI 收集」面板
 *
 * 与 scan-panel.js 并列的第二种收集方式：不调 /api/scan，而是生成一段自包含提示词，
 * 由用户复制给外部 AI 执行。提示词正文见 ai-collect-prompt.js（加载顺序在前）。
 *
 * 关键点：提示词的环境信息全部来自 /api/server/status 的实际值——部署方式、宿主机平台、
 * 项目路径、数据文件、对外地址、导航页端口，不让 AI 自己去猜或重新探测。
 * 静态部署拿不到接口时退回通用模板。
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

    let promptText = '';
    let statusCache = null;
    let statusPromise = null;
    let apiInfoCache = null;
    let apiInfoPromise = null;

    // 写入方式：API（默认，AI 不需要文件权限）/ 本地文件（兜底）
    const writeSwitcher = document.getElementById('ai-collect-mode');
    const writeTabs = writeSwitcher ? [...writeSwitcher.querySelectorAll('[data-write]')] : [];
    let writeMode = (typeof getSetting === 'function' ? getSetting('aiCollectMode', 'api') : 'api') === 'file' ? 'file' : 'api';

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

    // 环境只取一次：部署方式、宿主机路径、对外地址都在这份状态里
    function loadStatus() {
        if (statusCache) return Promise.resolve(statusCache);
        if (typeof fetch !== 'function') { statusCache = {}; return Promise.resolve(statusCache); }
        if (!statusPromise) {
            statusPromise = fetch('api/server/status', { cache: 'no-store' })
                .then(response => response.ok ? response.json() : null)
                .catch(() => null)
                .then(data => { statusCache = data || {}; return statusCache; });
        }
        return statusPromise;
    }

    function loadApiInfo() {
        if (apiInfoCache !== null) return Promise.resolve(apiInfoCache);
        if (typeof fetch !== 'function') { apiInfoCache = {}; return Promise.resolve(apiInfoCache); }
        if (!apiInfoPromise) {
            apiInfoPromise = fetch('api/server/api-info', { cache: 'no-store' })
                .then(response => response.ok ? response.json() : null)
                .catch(() => null)
                .then(data => { apiInfoCache = data || {}; return apiInfoCache; });
        }
        return apiInfoPromise;
    }

    function joinPath(dir, name) {
        return String(dir).replace(/\\/g, '/').replace(/\/+$/, '') + '/' + name;
    }

    // 只保留局域网 / Tailscale 地址：域名与公网地址不写进"多地址"，避免生成打不开的入口
    function usableAddresses(status) {
        const result = [];
        const seen = new Set();
        for (const item of [...(status.listening || []), ...(status.observed || [])]) {
            const address = String(item?.address || '').trim();
            if (!address || seen.has(address)) continue;
            const isLan = /^10\./.test(address) ||
                /^192\.168\./.test(address) ||
                /^172\.(1[6-9]|2\d|3[01])\./.test(address);
            const isTailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address);
            if (!isLan && !isTailscale) continue;
            seen.add(address);
            result.push({ address, label: item.label === 'Tailscale' || isTailscale ? 'Tailscale' : '局域网' });
        }
        return result.slice(0, 4);
    }

    // API 地址候选：当前访问地址 + 宿主机快照地址。回环只对本机有效，排到最后，
    // 否则从 127.0.0.1 打开时会把 127.0.0.1 发给别的电脑上的 AI，根本连不上。
    function apiBasesForPrompt(api, status) {
        const origin = /^https?:$/.test(location.protocol) ? location.origin : '';
        const fromStatus = (status.listening || []).map(item => item.url).filter(Boolean);
        const fromApi = Array.isArray(api?.baseUrls) ? api.baseUrls : [];
        const seen = new Set();
        const unique = [origin, ...fromStatus, ...fromApi]
            .filter(Boolean)
            .filter(url => (seen.has(url) ? false : (seen.add(url), true)));
        const isLoopback = url => /^https?:\/\/(127\.|localhost|\[::1\])/i.test(url);
        return [...unique.filter(url => !isLoopback(url)), ...unique.filter(isLoopback)].slice(0, 4);
    }

    async function buildPrompt() {
        const [status, api] = await Promise.all([loadStatus(), loadApiInfo()]);
        const host = status.host || {};
        const dataPath = String(host.dataPath || '').trim();
        const categories = currentCategories();
        const token = String(api?.token || '').trim();
        const bases = token ? apiBasesForPrompt(api, status) : [];
        const useApi = writeMode === 'api' && Boolean(token && bases.length);

        promptText = window.AiCollectPrompt.buildAiCollectPrompt({
            categories,
            selfPort: currentSelfPort(),
            version: appVersion(),
            platform: host.platform || '',
            deployment: status.container ? 'docker' : (dataPath ? 'source' : ''),
            projectPath: host.projectPath || '',
            targetFile: dataPath ? joinPath(dataPath, 'links.json') : '',
            addresses: usableAddresses(status),
            linkCount: (typeof links !== 'undefined' && Array.isArray(links)) ? links.length : null,
            hostname: host.hostname || '',
            mode: useApi ? 'api' : 'file',
            apiBases: useApi ? bases : [],
            apiToken: useApi ? token : ''
        });
        promptBody.textContent = promptText;

        if (meta) {
            const parts = [];
            if (useApi) {
                parts.push('API 写入', bases[0], `${categories.length} 个现有分类`, '提示词含令牌');
            } else {
                if (status.container) parts.push('Docker 实例');
                else if (dataPath) parts.push('源码运行');
                if (dataPath) parts.push('写入 ' + joinPath(dataPath, 'links.json'));
                parts.push(`${categories.length} 个现有分类`);
                const port = currentSelfPort();
                if (port) parts.push(`跳过端口 ${port}`);
            }
            meta.textContent = parts.join(' · ');
        }
    }

    function setWriteMode(mode) {
        writeMode = mode === 'file' ? 'file' : 'api';
        for (const tab of writeTabs) {
            const active = tab.dataset.write === writeMode;
            tab.setAttribute('aria-checked', String(active));
            tab.tabIndex = active ? 0 : -1;
        }
        if (typeof setSetting === 'function') setSetting('aiCollectMode', writeMode);
        buildPrompt();
        if (writeMode === 'api') {
            loadApiInfo().then(api => {
                if (!api?.token) window.showMessage?.('当前部署没有 API，已自动使用本地文件方式', 'warning');
            });
        }
    }

    writeSwitcher?.addEventListener('click', event => {
        const tab = event.target.closest('[data-write]');
        if (tab) setWriteMode(tab.dataset.write);
    });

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
        if (!promptText) await buildPrompt();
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

    async function downloadPrompt() {
        if (!promptText) await buildPrompt();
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

    // 同步写入方式按钮状态（设置可能来自上一次会话）
    for (const tab of writeTabs) {
        const active = tab.dataset.write === writeMode;
        tab.setAttribute('aria-checked', String(active));
        tab.tabIndex = active ? 0 : -1;
    }

    // 首次进入设置时先构建一次，保证搜索/折叠后切到 AI 页有内容
    buildPrompt();
})();
