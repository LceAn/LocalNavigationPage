/* scan-panel.js — 设置 → 数据 → 本机服务扫描
 * POST /api/scan 由导航服务器执行扫描，支持四类结果：
 *   网页服务(site) / 端口服务(service: MySQL、SSH…) / AI(ai) / MCP(mcp)。
 * 勾选后经 /api/links/import 入库；另有「扫描 MCP / Skills 配置」走 /api/catalog/scan。
 * 依赖 storage.js（getSetting）；showMessage 经 window 桥接。 */
(function () {
    const button = document.getElementById('scan-local-btn');
    const catalogButton = document.getElementById('scan-catalog-btn');
    const probeToggle = document.getElementById('scan-probe-toggle');
    const container = document.getElementById('scan-results');
    if (!button || !container) return;
    let scanning = false;
    let lastServices = [];
    let lastPortServices = [];
    let lastDevice = '';

    function escapeHTML(text) {
        return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    function renderState(message, icon = 'ri-loader-4-line ri-spin') {
        container.replaceChildren();
        const block = document.createElement('div');
        block.className = 'scan-status';
        block.innerHTML = `<i class="${icon}" aria-hidden="true"></i><span>${escapeHTML(message)}</span>`;
        container.append(block);
    }

    function kindBadge(service) {
        if (service.ai) return '<span class="scan-row-badge is-ai">AI</span>';
        if (service.mcp) return '<span class="scan-row-badge is-mcp">MCP</span>';
        return '';
    }

    function renderResults(lanAddresses, services, portServices) {
        container.replaceChildren();
        const fresh = services.filter(s => !s.exists);
        const freshPorts = portServices.filter(s => !s.exists);
        const known = services.length - fresh.length + portServices.length - freshPorts.length;
        const summary = document.createElement('div');
        summary.className = 'scan-summary';
        summary.innerHTML = `发现 <strong>${services.length}</strong> 个网页服务、<strong>${portServices.length}</strong> 个端口服务` +
            (lanAddresses.length ? `，地址标签：${lanAddresses.map(a => escapeHTML(a.label)).join(' / ')}` : '') +
            (known ? `（${known} 个已存在）` : '');
        container.append(summary);

        if (!services.length && !portServices.length) {
            renderState('没有发现可导入的服务（系统端口已排除）', 'ri-inbox-line');
            return;
        }

        const list = document.createElement('div');
        list.className = 'scan-list';
        let lastCategory = '';
        services.forEach((service, index) => {
            if (service.category !== lastCategory) {
                const group = document.createElement('div');
                group.className = 'scan-group-title';
                group.textContent = service.category;
                list.append(group);
                lastCategory = service.category;
            }
            const row = document.createElement('label');
            row.className = 'scan-row' + (service.exists ? ' is-known' : '');
            const labels = [...new Set(service.urls.map(url => url.label))].join('·');
            const sourceBadge = { docker: 'Docker', 'port-db': '已知端口', 'http-title': '探测', process: '进程', range: '推断', unknown: '' }[service.source] || '';
            row.innerHTML =
                `<input type="checkbox" data-source="web" data-index="${index}" ${service.exists ? '' : 'checked'} ${service.exists ? 'disabled' : ''}>` +
                `<span class="scan-row-name">${escapeHTML(service.name)}</span>` +
                `<span class="scan-row-port">:${service.port}</span>` +
                (sourceBadge ? `<span class="scan-row-badge">${escapeHTML(sourceBadge)}</span>` : '') +
                kindBadge(service) +
                `<span class="scan-row-labels">${escapeHTML(labels)}</span>` +
                (service.exists ? '<span class="scan-row-known">已存在</span>' : '');
            list.append(row);
        });
        if (portServices.length) {
            const group = document.createElement('div');
            group.className = 'scan-group-title';
            group.textContent = '端口服务（非网页）';
            list.append(group);
            portServices.forEach((service, index) => {
                const row = document.createElement('label');
                row.className = 'scan-row is-port' + (service.exists ? ' is-known' : '');
                row.innerHTML =
                    `<input type="checkbox" data-source="port" data-index="${index}" ${service.exists ? '' : 'checked'} ${service.exists ? 'disabled' : ''}>` +
                    `<span class="scan-row-name">${escapeHTML(service.name)}</span>` +
                    `<span class="scan-row-port">:${service.port}</span>` +
                    `<span class="scan-row-badge is-service">${escapeHTML(String(service.protocol || 'tcp').toUpperCase())}</span>` +
                    `<span class="scan-row-labels">${escapeHTML(service.listen || '')} ${escapeHTML(service.processName || '')}</span>` +
                    (service.exists ? '<span class="scan-row-known">已存在</span>' : '');
                list.append(row);
            });
        }
        container.append(list);

        const footer = document.createElement('div');
        footer.className = 'scan-footer';
        const importButton = document.createElement('button');
        importButton.type = 'button';
        importButton.className = 'btn-primary';
        importButton.id = 'scan-import-btn';
        importButton.innerHTML = '<i class="ri-download-2-line" aria-hidden="true"></i><span>导入选中</span>';
        importButton.disabled = !fresh.length && !freshPorts.length;
        importButton.addEventListener('click', importSelected);
        const count = document.createElement('span');
        count.className = 'scan-import-count';
        list.addEventListener('change', () => {
            const checked = list.querySelectorAll('input:checked').length;
            importButton.disabled = checked === 0;
            count.textContent = checked ? `将导入 ${checked} 个` : '';
        });
        const total = fresh.length + freshPorts.length;
        count.textContent = total ? `将导入 ${total} 个` : '全部已存在，无需导入';
        footer.append(importButton, count);
        container.append(footer);
    }

    async function scan() {
        if (scanning) return;
        scanning = true;
        button.disabled = true;
        renderState(probeToggle?.checked ? '正在扫描并探测服务名，约需半分钟…' : '正在扫描本机监听端口与 AI / MCP 端点…');
        try {
            const response = await fetch('api/scan', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // deep：额外探测 /api/tags、/v1/models、/mcp，识别 AI 与 MCP 服务
                body: JSON.stringify({ probe: probeToggle?.checked === true, deep: true })
            });
            if (response.status === 404) throw new Error('当前为静态部署：请用 npm run serve 启动导航服务后再扫描');
            if (!response.ok) {
                let error;
                try { error = await response.json(); } catch { /* 非 JSON */ }
                throw new Error(error?.error || `扫描请求返回 HTTP ${response.status}`);
            }
            const result = await response.json();
            lastServices = Array.isArray(result.services) ? result.services : [];
            lastPortServices = Array.isArray(result.portServices) ? result.portServices : [];
            lastDevice = String(result.device || '').trim();
            renderResults(result.lanAddresses || [], lastServices, lastPortServices);
        } catch (error) {
            renderState(error.message || '扫描失败', 'ri-error-warning-line');
        } finally {
            scanning = false;
            button.disabled = false;
        }
    }

    async function importSelected() {
        const checked = [...container.querySelectorAll('.scan-row input:checked')].map(input => ({
            source: input.dataset.source,
            index: Number(input.dataset.index)
        }));
        if (!checked.length) return;
        const links = checked.map(({ source, index }) => {
            if (source === 'port') {
                const s = lastPortServices[index];
                return {
                    name: s.name, kind: 'service', port: s.port, protocol: s.protocol || 'tcp',
                    service: s.service, listen: s.listen, processName: s.processName,
                    category: s.category, tag: s.tag, source: 'scan', state: 'listen',
                    lastSeen: s.lastSeen, device: s.device || lastDevice,
                    ...(s.remarks ? { remarks: s.remarks } : {})
                };
            }
            const service = lastServices[index];
            return {
                name: service.name,
                kind: service.ai ? 'ai' : service.mcp ? 'mcp' : 'site',
                urls: service.urls, category: service.category, tag: service.tag, thumbnail: '',
                device: lastDevice,
                // 扫描器为多端口服务生成的备注（协议端口 / AI 模型清单 / MCP 路径）要一起带进去
                ...(service.remarks ? { remarks: service.remarks } : {})
            };
        }).filter(Boolean);
        try {
            const response = await fetch('api/links/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ links })
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = await response.json();
            window.showMessage?.(`已导入 ${result.added} 个服务${result.skippedDuplicates ? `，跳过重复 ${result.skippedDuplicates} 个` : ''}${result.invalid?.length ? `，${result.invalid.length} 个字段不合法` : ''}`);
            // 拉取最新配置并刷新界面（抽屉与设置列表都由 server-sync 负责重渲染）
            await window.refreshNavigationFromServer?.();
            // 重扫一次刷新「已存在」标注
            scan();
        } catch (error) {
            window.showMessage?.('导入失败：' + (error.message || '未知错误'), 'error');
        }
    }

    button.addEventListener('click', scan);

    // MCP / Skills 配置目录扫描：和端口扫描互补，收录本机 MCP 客户端配置与 SKILL.md
    catalogButton?.addEventListener('click', async () => {
        catalogButton.disabled = true;
        try {
            const response = await fetch('api/catalog/scan', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = await response.json();
            await window.refreshNavigationFromServer?.();
            window.showMessage?.(`目录已更新：${result.mcpServers ?? result.mcp ?? 0} 个 MCP、${result.skills ?? 0} 个 Skills`);
        } catch (error) {
            window.showMessage?.('目录扫描失败：' + (error.message || '未知错误'), 'error');
        } finally {
            catalogButton.disabled = false;
        }
    });

    // 容器实例的端口扫描只能看到容器自身，提前说明替代方案（AI 收集 / 宿主机 npm run scan）
    const containerHint = document.getElementById('scan-container-hint');
    if (containerHint) {
        fetch('api/server/status', { cache: 'no-store' })
            .then(response => response.ok ? response.json() : null)
            .then(status => { containerHint.hidden = !status?.container; })
            .catch(() => { /* 静态部署没有该接口，保持隐藏 */ });
    }
})();
