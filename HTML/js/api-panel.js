/* api-panel.js — 设置 → API：令牌、服务地址、端点与调用示例
 *
 * 数据来自 /api/server/api-info（同源）。外部 AI / 脚本用这里的地址 + 令牌写入，
 * 不需要访问导航页所在机器的文件系统。
 */
(function () {
    const retryButton = document.getElementById('api-retry');
    const tokenValue = document.getElementById('api-token-value');
    if (!tokenValue) return;

    const tokenMeta = document.getElementById('api-token-meta');
    const baseList = document.getElementById('api-base-list');
    const endpointList = document.getElementById('api-endpoint-list');
    const example = document.getElementById('api-example');
    const revealButton = document.getElementById('api-token-reveal');
    const copyButton = document.getElementById('api-token-copy');
    const rotateButton = document.getElementById('api-token-rotate');

    let info = null;
    let revealed = false;
    let request = null;
    let rotating = false;
    const copyExample = document.getElementById('api-example-copy');

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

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

    async function copyText(text, message) {
        let ok = false;
        try {
            await navigator.clipboard.writeText(text);
            ok = true;
        } catch {
            ok = legacyCopy(text);
        }
        window.showMessage?.(ok ? message : '复制失败，请手动选择', ok ? 'success' : 'error');
    }

    function bases() {
        const list = [location.origin];
        for (const url of info?.baseUrls || []) {
            if (url && !list.includes(url)) list.push(url);
        }
        return list.filter(url => /^https?:\/\//.test(url));
    }

    function renderToken() {
        const token = info?.token || '';
        tokenValue.textContent = revealed ? token : '••••••••••••';
        tokenValue.dataset.revealed = revealed ? '1' : '0';
        const label = revealButton?.querySelector('span');
        if (label) label.textContent = revealed ? '隐藏' : '显示';
        revealButton.disabled = copyButton.disabled = !token;
        rotateButton.disabled = !token || info?.tokenSource === 'env' || rotating;
        revealButton.setAttribute('aria-pressed', String(revealed));
        if (!token) return;
        if (tokenMeta) {
            const source = info?.tokenSource === 'env'
                ? '来自环境变量 LNP_API_TOKEN（改部署配置才能换）'
                : '保存在数据目录的 api-token.json（0600）';
            const created = info?.createdAt ? ' · 创建于 ' + new Date(info.createdAt).toLocaleString() : '';
            tokenMeta.textContent = source + created;
        }
    }

    function renderBases() {
        baseList.replaceChildren();
        for (const url of bases()) {
            const row = element('div', 'api-base-row');
            row.append(element('code', 'api-base-url', url));
            const copy = element('button', 'btn-secondary btn-sm', '复制');
            copy.type = 'button';
            copy.addEventListener('click', () => copyText(url, '地址已复制'));
            row.append(copy);
            baseList.append(row);
        }
        if (!baseList.children.length) {
            baseList.append(element('p', 'form-hint', '没有可用的服务地址：请用 npm run serve 或 Docker 实例打开本页。'));
        }
    }

    function renderEndpoints() {
        endpointList.replaceChildren();
        const list = info?.endpoints || [];
        if (!list.length) {
            endpointList.append(element('p', 'form-hint', '当前部署没有 API。'));
            return;
        }
        for (const item of list) {
            const row = element('div', 'api-endpoint-row');
            row.append(
                element('span', 'api-method api-method-' + item.method.toLowerCase(), item.method),
                element('code', 'api-path', item.path),
                element('span', 'api-auth' + (item.auth ? ' is-required' : ''), item.auth ? '需令牌' : '公开'),
                element('span', 'api-desc', item.desc || '')
            );
            endpointList.append(row);
        }
    }

    function renderExample() {
        if (!example) return;
        const base = bases()[0] || 'http://127.0.0.1:8080';
        const token = 'Bearer <token>';
        example.textContent = [
            '# 1. 准备服务清单 services.json',
            '#    { "links": [ { "name": "Uptime Kuma", "url": "http://127.0.0.1:3001", "category": "监控", "tag": "Docker", "thumbnail": "" } ] }',
            '',
            '# 2. 批量导入（服务端自动去重、分配 ID、原子写入）',
            'curl -sS -X POST "' + base + '/api/links/import" \\',
            '  -H "Authorization: ' + token + '" \\',
            '  -H "Content-Type: application/json" \\',
            '  --data-binary @services.json',
            '',
            '# 返回：{"added":3,"skippedDuplicates":1,"invalid":[]}',
            '# 读取当前链接',
            'curl -sS "' + base + '/api/links"'
        ].join('\n');
    }

    function applyInfo(data) {
        info = data;
        copyExample.disabled = false;
        retryButton.hidden = true;
        renderToken();
        renderBases();
        renderEndpoints();
        renderExample();
    }

    function reset(message = '') {
        request?.abort();
        request = null;
        info = null;
        revealed = false;
        renderToken();
        tokenMeta.textContent = message;
        baseList.replaceChildren();
        endpointList.replaceChildren();
        example.textContent = '';
        copyExample.disabled = true;
        retryButton.hidden = true;
    }

    async function load() {
        reset('正在读取服务信息…');
        const current = new AbortController();
        request = current;
        try {
            const response = await fetch('api/server/api-info', { cache: 'no-store', signal: current.signal });
            if (!response.ok) throw new Error(response.status === 404 ? '静态页面没有 API，请连接导航服务' : '读取失败 · HTTP ' + response.status);
            const data = await response.json();
            if (request === current) applyInfo(data);
        } catch (error) {
            if (request !== current) return;
            reset(error.message || '读取 API 信息失败');
            retryButton.hidden = false;
        }
    }

    retryButton.addEventListener('click', load);
    revealButton?.addEventListener('click', () => {
        revealed = !revealed;
        renderToken();
    });

    copyButton?.addEventListener('click', () => {
        if (!info?.token) return;
        copyText(info.token, '令牌已复制');
    });

    rotateButton?.addEventListener('click', async () => {
        if (!info || rotating || !window.confirm('重置后旧令牌立即失效，已配置的 AI / 脚本需要换新令牌。继续？')) return;
        rotating = true;
        rotateButton.disabled = true;
        try {
            const response = await fetch('api/server/api-token/rotate', { method: 'POST' });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || 'HTTP ' + response.status);
            if (request) await load();
            window.showMessage?.('令牌已重置');
        } catch (error) {
            window.showMessage?.(error.message || '重置失败', 'error');
        } finally {
            rotating = false;
            renderToken();
        }
    });

    document.getElementById('api-example-copy')?.addEventListener('click', () => {
        copyText(example?.textContent || '', '示例已复制');
    });

    document.getElementById('api-open-ai')?.addEventListener('click', () => {
        window.visitSettingsSection('data.scan');
        document.querySelector('#scan-mode [data-mode="ai"]')?.click();
    });

    document.addEventListener('lnp:settings-page', event => {
        if (event.detail.tab !== 'server') reset();
        else if (!request) load();
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden || !revealed) return;
        revealed = false;
        renderToken();
    });
    reset();
})();
