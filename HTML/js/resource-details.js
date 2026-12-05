/* MCP 与 Skills 共用的同页详情窗口。检测由导航服务器完成。 */
(function () {
    const dialog = document.getElementById('resource-detail-dialog');
    const connectionPanel = document.getElementById('resource-connection');
    const content = document.getElementById('resource-content');
    const tabs = document.getElementById('resource-tabs');
    const refresh = document.getElementById('resource-refresh');
    const openButton = document.getElementById('resource-open');
    let item;
    let detail;
    let trigger;
    let request;
    let polling;
    let generation = 0;
    let deviceMembers = null;
    let activeTab = '';
    let toolQuery = '';
    let visibleTools = 50;
    let address = '';
    let loading = false;
    let modelQuery = '';
    let visibleModels = 60;

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (tag === 'i') node.setAttribute('aria-hidden', 'true');
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }

    function action(label, callback, className = 'resource-button') {
        const button = element('button', className, label);
        button.type = 'button';
        button.addEventListener('click', callback);
        return button;
    }

    async function copyText(text, button) {
        try {
            if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
            else {
                const field = element('textarea', 'resource-copy-field');
                field.value = text;
                dialog.append(field);
                field.select();
                const copied = document.execCommand('copy');
                field.remove();
                button.focus();
                if (!copied) throw new Error('clipboard');
            }
            window.showMessage?.('已复制');
        } catch { window.prompt('复制内容', text); }
    }

    function copyButton(text, label = '复制') {
        const button = action(label, () => copyText(text, button), 'resource-copy-button');
        return button;
    }

    function info(label, value, copy = false) {
        const row = element('div', 'resource-info');
        row.append(element('span', 'resource-label', label));
        const valueRow = element('div', 'resource-value');
        valueRow.append(element('span', '', value || '尚未配置'));
        if (copy && value) valueRow.append(copyButton(value));
        row.append(valueRow);
        return row;
    }

    // 可点击的地址行：Skills 仓库托管的技能给出的是导航页地址，直接打开就能看
    function linkInfo(label, url) {
        const row = element('div', 'resource-info');
        row.append(element('span', 'resource-label', label));
        const valueRow = element('div', 'resource-value');
        const anchor = element('a', 'resource-link', url);
        anchor.href = url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        valueRow.append(anchor, copyButton(url));
        row.append(valueRow);
        return row;
    }

    // ---------- 多设备切换（合并卡片的成员） ----------
    // 同一服务装在两台电脑上时列表里只出一张卡；详情里必须能直接换设备，
    // 否则只能退回快捷方式页面右键，太绕。
    // 详情头部的「打开服务地址」：卡片本体现在打开详情，打开地址集中到这里，
    // 与右侧线路按钮、右键「打开」形成多个入口，不用再找角落小按钮。
    function syncOpenButton(isModelEntry) {
        if (!openButton) return;
        const urls = getSafeLinkUrls(item);
        const target = isModelEntry || !urls.length ? '' : getPreferredUrlInfo(item, urls).address;
        const usable = Boolean(target && target !== '#');
        openButton.hidden = !usable;
        openButton.onclick = usable ? () => openLinkUrl(item, target) : null;
        openButton.title = usable ? '打开服务地址：' + target : '没有可打开的地址';
    }

    function deviceLabelOf(entry) {
        const host = typeof getLinkHost === 'function' ? getLinkHost(entry) : null;
        return String((host && host.name) || entry.device || entry.hostId || '设备 ' + entry.ID);
    }

    function renderDeviceSwitcher() {
        const box = document.getElementById('resource-devices');
        if (!box) return;
        if (!Array.isArray(deviceMembers) || deviceMembers.length < 2) {
            box.hidden = true;
            box.replaceChildren();
            return;
        }
        box.hidden = false;
        box.replaceChildren();
        box.append(element('span', 'resource-devices-label', '设备'));
        deviceMembers.forEach(member => {
            const chip = element('button', 'resource-device-chip', deviceLabelOf(member));
            chip.type = 'button';
            const active = String(member.ID) === String(item?.ID);
            chip.classList.toggle('is-active', active);
            chip.setAttribute('aria-pressed', String(active));
            chip.title = active ? '当前查看的设备' : '切换到 ' + deviceLabelOf(member);
            chip.addEventListener('click', () => switchResourceDevice(member));
            box.append(chip);
        });
    }

    function switchResourceDevice(member) {
        if (!member || String(member.ID) === String(item?.ID)) return;
        request?.abort();
        clearInterval(polling);
        item = member;
        const isModelEntry = Boolean(String(member.model || '').trim());
        const kind = isModelEntry ? 'model' : getNavigationItemKind(member);
        const preferred = getPreferredUrlInfo(member);
        address = getSafeLinkUrls(member).length && /^https?:\/\//i.test(preferred?.address || '') ? preferred.address : '';
        activeTab = kind === 'service' ? 'listen' : kind === 'mcp' ? 'tools' : isModelEntry ? 'call' : kind === 'ai' ? 'models' : 'guide';
        toolQuery = '';
        modelQuery = '';
        detail = { ...member, kind, tools: [], files: [], models: [], probe: null,
            status: isModelEntry ? { state: 'available', message: '地址跟随所属服务' } : { state: 'checking' },
            ...(isModelEntry ? { detectionLocation: '所属服务' } : {}),
            connection: kind === 'mcp' ? { transport: member.transport || (address ? 'http' : 'stdio'), command: member.command, args: member.args, endpoint: address } : undefined };
        document.getElementById('resource-title').textContent = member.name;
        document.getElementById('resource-description').textContent = member.remarks || member.description || '';
        document.getElementById('resource-kind').textContent = isModelEntry ? 'AI MODEL' : kind === 'mcp' ? 'MCP SERVER' : kind === 'ai' ? 'AI SERVICE' : kind === 'service' ? 'PORT SERVICE' : 'SKILL';
        renderDeviceSwitcher();
        syncOpenButton(isModelEntry);
        if (isModelEntry) render();
        else {
            load();
            polling = setInterval(() => {
                if (dialog.open && ['mcp', 'ai'].includes(kind) && !document.hidden && !loading) load(true);
            }, 60000);
        }
    }

    // ---------- AI 模型条目（kind=ai + model + serviceId） ----------
    // 模型不存自己的地址，始终跟随所属 AI 服务；这里只负责展示与登记。
    function modelParent() {
        if (typeof getNavigationItems !== 'function' || item?.serviceId === undefined || item?.serviceId === null) return null;
        const items = getNavigationItems(undefined, true) || [];
        return items.find(entry => String(entry.ID) === String(item.serviceId)) || null;
    }

    function modelAddresses(parent) {
        if (!parent) return [];
        return getSafeLinkUrls(parent).filter(url => isSafeUrl(url.address, ['http:', 'https:']));
    }

    function modelCallExamples(base, modelName) {
        const root = String(base || '').replace(/\/+$/, '');
        if (!root) return [];
        return [
            {
                title: 'Ollama 原生',
                command: `curl ${root}/api/chat \\\n  -d '{"model":"${modelName}","messages":[{"role":"user","content":"你好"}],"stream":false}'`
            },
            {
                title: 'OpenAI 兼容',
                command: `curl ${root}/v1/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${modelName}","messages":[{"role":"user","content":"你好"}]}'`
            }
        ];
    }

    function isRegisteredModel(modelId, serviceId) {
        if (typeof getNavigationItems !== 'function') return null;
        return (getNavigationItems(undefined, true) || []).find(entry =>
            entry.kind === 'ai' &&
            String(entry.model || '') === String(modelId) &&
            String(entry.serviceId) === String(serviceId)
        ) || null;
    }

    function modelSummaryMeta(model) {
        return [model.parameterSize, model.quantization, model.family].filter(Boolean).join(' · ');
    }

    // 把探测到的模型登记成 AI 视图里的条目（地址继承所属服务，其他设备可直接调用）
    function registerModel(modelId, meta) {
        if (typeof links === 'undefined' || !Array.isArray(links) || !item) return;
        if (isRegisteredModel(modelId, item.ID)) { window.showMessage?.('该模型已登记'); return; }
        const nextId = links.length ? Math.max(...links.map(entry => Number(entry.ID) || 0)) + 1 : 1;
        links.push({
            ID: nextId,
            name: modelId,
            kind: 'ai',
            model: modelId,
            serviceId: item.ID,
            category: item.category || 'AI',
            tag: '模型',
            description: [item.name, meta].filter(Boolean).join(' · ').slice(0, 120),
            enabled: true,
            ...(item.hostId ? { hostId: item.hostId } : {}),
            ...(item.device ? { device: item.device } : {})
        });
        window.persistLinks?.();
        window.renderLinksByCategory?.(links);
        window.showMessage?.('已登记模型「' + modelId + '」');
        render();
    }

    function empty(message, icon = 'ri-information-line') {
        const block = element('div', 'resource-empty');
        const symbol = element('i', icon);
        symbol.setAttribute('aria-hidden', 'true');
        block.append(symbol, element('p', '', message));
        return block;
    }

    function serviceHost() {
        return typeof getLinkHost === 'function' ? getLinkHost(item) : null;
    }

    // 监听地址是「绑定在哪些网卡上」，不是可访问地址。
    // 0.0.0.0 / :: 表示所有网卡（局域网也能连），127.0.0.1 只对单机有效；
    // 直接把 0.0.0.0 摆出来既打不开也看不懂，这里翻译成人话。
    function friendlyListen(value) {
        const raw = String(value || '').trim();
        if (!raw) return '未记录';
        if (/^(0\.0\.0\.0|::|\[::\]|\*)$/i.test(raw)) return '所有网卡（' + raw + '）· 局域网可访问';
        if (/^(127\.0\.0\.1|localhost|::1)$/i.test(raw)) return '仅本机（' + raw + '）';
        return raw;
    }

    function renderConnection() {
        connectionPanel.replaceChildren();
        const state = detail.status?.state || 'checking';
        const status = element('div', 'resource-state');
        status.dataset.state = state;
        status.append(element('span', 'resource-state-dot'), element('span', '', loading ? '正在检测' : detail.status?.message || '等待检测'));
        connectionPanel.append(status);
        if (detail.kind === 'service') {
            const host = serviceHost();
            connectionPanel.append(info('监听端口', String(item.port || ''), true));
            connectionPanel.append(info('协议', String(item.protocol || 'tcp').toUpperCase()));
            connectionPanel.append(info('服务类型', item.service || item.name));
            connectionPanel.append(info('绑定地址', friendlyListen(item.listen)));
            connectionPanel.append(info('所属主机', host?.name || item.device || '未指定'));
            connectionPanel.append(info('发现方式', { scan: '脚本扫描', ai: 'AI 收集', manual: '手动添加' }[item.source] || '未记录'));
            if (item.lastSeen) connectionPanel.append(info('最后发现', new Date(item.lastSeen).toLocaleString()));
        } else if (detail.kind === 'model') {
            const parent = modelParent();
            const urls = modelAddresses(parent);
            connectionPanel.append(info('模型', item.model || item.name, true));
            if (parent) {
                const row = element('div', 'resource-info');
                row.append(element('span', 'resource-label', '所属服务'));
                const value = element('div', 'resource-value');
                const openButton = element('button', 'resource-link', parent.name);
                openButton.type = 'button';
                openButton.addEventListener('click', () => openResourceDetails(parent));
                value.append(openButton);
                row.append(value);
                connectionPanel.append(row);
                if (urls.length) connectionPanel.append(info('服务地址', urls[0].address, true));
                if (urls.length > 1) connectionPanel.append(info('其他线路', (urls.length - 1) + ' 条，与其他设备共用'));
            } else {
                connectionPanel.append(info('所属服务', '已删除，请重新登记这个模型'));
            }
            connectionPanel.append(info('调用方式', 'Ollama 原生 / OpenAI 兼容'));
        } else if (detail.kind === 'ai') {
            const urls = getSafeLinkUrls(item).filter(url => isSafeUrl(url.address, ['http:', 'https:']));
            if (urls.length > 1) {
                const label = element('label', 'resource-info');
                label.append(element('span', 'resource-label', '检测线路'));
                const select = element('select', 'resource-select');
                select.setAttribute('aria-label', 'AI 检测线路');
                urls.forEach(url => {
                    const option = element('option', '', `${url.label || getUrlChoiceMeta(url).type} · ${url.address}`);
                    option.value = url.address;
                    select.append(option);
                });
                select.value = address || urls[0].address;
                select.addEventListener('change', () => { address = select.value; load(true); });
                label.append(select);
                connectionPanel.append(label);
            }
            connectionPanel.append(info('服务地址', detail.endpoint || address || urls[0]?.address, true));
            connectionPanel.append(info('接口类型', { openai: 'OpenAI 兼容 /v1', ollama: 'Ollama 原生 /api/tags' }[detail.api] || '等待检测'));
            if (detail.models?.length) connectionPanel.append(info('模型数量', String(detail.models.length)));
            connectionPanel.append(info('API Key', item.aiApiKey ? '已配置（仅用于模型检测）' : '未配置（本地服务通常不需要）'));
        } else if (detail.kind === 'mcp') {
            const connection = detail.connection || {};
            connectionPanel.append(info('连接方式', { stdio: 'STDIO · 本地进程', http: 'Streamable HTTP', sse: 'SSE · 事件流' }[connection.transport] || item.transport || '等待检测'));
            const urls = getSafeLinkUrls(item).filter(url => isSafeUrl(url.address, ['http:', 'https:']));
            if (connection.transport !== 'stdio' && urls.length > 1) {
                const label = element('label', 'resource-info');
                label.append(element('span', 'resource-label', '检测线路'));
                const select = element('select', 'resource-select');
                select.setAttribute('aria-label', 'MCP 检测线路');
                urls.forEach(url => {
                    const option = element('option', '', `${url.label || getUrlChoiceMeta(url).type} · ${url.address}`);
                    option.value = url.address;
                    select.append(option);
                });
                select.value = address || urls[0].address;
                select.addEventListener('change', () => { address = select.value; load(true); });
                label.append(select);
                connectionPanel.append(label);
            }
            if (connection.transport === 'stdio') {
                const command = [connection.command, ...(connection.args || [])].filter(Boolean).join(' ');
                connectionPanel.append(info('启动命令', command || item.copyValue, true));
            } else connectionPanel.append(info('端点地址', connection.endpoint || address, true));
            const server = detail.serverInfo || {};
            if (server.name) connectionPanel.append(info('服务', [server.title || server.name, server.version].filter(Boolean).join(' · ')));
            if (detail.protocolVersion) connectionPanel.append(info('协议版本', detail.protocolVersion));
            if (connection.credentials?.length) {
                const credentials = element('div', 'resource-info');
                credentials.append(element('span', 'resource-label', '连接凭据'));
                connection.credentials.forEach(credential => {
                    const row = element('div', 'resource-credential');
                    row.append(element('code', '', credential.name), element('span', '', credential.configured ? '已配置' : '待配置'));
                    row.title = credential.location === 'env' ? '环境变量' : 'HTTP 请求头';
                    credentials.append(row);
                });
                connectionPanel.append(credentials);
            }
        } else {
            // Skills 仓库同步来的条目 copyValue 是导航页地址；手写的仍是本机目录
            const skillPath = detail.path || item.copyValue || '';
            if (/^https?:\/\//i.test(skillPath)) {
                connectionPanel.append(linkInfo('导航地址', skillPath));
            } else {
                connectionPanel.append(info('技能目录', skillPath, true));
            }
            if (detail.version) connectionPanel.append(info('版本', detail.version));
            if (detail.license) connectionPanel.append(info('许可', detail.license));
            if (detail.compatibility) connectionPanel.append(info('运行依赖', detail.compatibility));
            if (detail.allowedTools?.length) {
                const tools = element('div', 'resource-info');
                tools.append(element('span', 'resource-label', '声明工具'));
                const chips = element('div', 'resource-tags');
                detail.allowedTools.forEach(name => chips.append(element('code', '', name)));
                tools.append(chips);
                connectionPanel.append(tools);
            }
            if (detail.sections?.length) {
                const sections = element('div', 'resource-info');
                sections.append(element('span', 'resource-label', '内容目录'));
                const list = element('ul', 'resource-outline');
                detail.sections.slice(0, 20).forEach(title => list.append(element('li', '', title)));
                sections.append(list);
                connectionPanel.append(sections);
            }
        }
        connectionPanel.append(info('检测位置', detail.detectionLocation || '导航服务器'));
        const fields = element('div', 'resource-connection-fields');
        [...connectionPanel.children].slice(1).forEach(node => fields.append(node));
        const toggle = action(detail.kind === 'mcp' ? '连接详情' : detail.kind === 'ai' ? '服务信息' : detail.kind === 'service' ? '监听信息' : '技能信息', () => {
            const expanded = connectionPanel.dataset.expanded !== 'true';
            connectionPanel.dataset.expanded = String(expanded);
            toggle.setAttribute('aria-expanded', String(expanded));
        }, 'resource-connection-toggle');
        toggle.setAttribute('aria-expanded', connectionPanel.dataset.expanded || 'false');
        toggle.append(element('i', 'ri-arrow-down-s-line'));
        connectionPanel.append(toggle, fields);
    }

    function renderTabs() {
        const views = detail.kind === 'service'
            ? [['listen', '监听状态'], ['connect', '连接与凭证']]
            : detail.kind === 'mcp'
            ? [['tools', '工具', detail.tools?.length], ['config', '接入配置']]
            : detail.kind === 'model'
            ? [['call', '调用方式']]
            : detail.kind === 'ai'
                ? [['models', '模型', detail.models?.length], ['config', '接入配置']]
                : [['guide', '使用指南'], ['files', '配套文件', detail.files?.filter(file => file.kind === 'file').length]];
        tabs.replaceChildren();
        views.forEach(([key, label, count]) => {
            const button = action(label, () => { activeTab = key; renderTabs(); renderContent(); }, 'resource-tab');
            button.setAttribute('aria-current', String(activeTab === key));
            if (count > 0) button.append(element('span', 'resource-tab-count', count));
            tabs.append(button);
        });
    }

    function renderToolList(list, count) {
        const query = toolQuery.toLowerCase().trim();
        const tools = (detail.tools || []).filter(tool => [tool.name, tool.title, tool.description].join(' ').toLowerCase().includes(query));
        count.textContent = loading ? '正在读取工具清单' : detail.status?.state !== 'available' ? '工具清单' : query ? `${tools.length} / ${detail.tools.length} 个工具` : `${tools.length} 个已发布工具`;
        list.replaceChildren();
        tools.slice(0, visibleTools).forEach(tool => {
            const card = element('details', 'resource-tool');
            const heading = element('summary');
            const name = element('div', 'resource-tool-heading');
            name.append(element('strong', '', tool.title || tool.name));
            if (tool.title) name.append(element('code', '', tool.name));
            if (tool.description) name.append(element('p', 'resource-tool-description', tool.description));
            heading.append(name, element('i', 'ri-arrow-down-s-line'));
            card.append(heading);
            const schema = element('div', 'resource-schema');
            const properties = tool.inputSchema?.properties || {};
            const required = new Set(Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : []);
            if (Object.keys(properties).length) {
                schema.append(element('h4', '', '输入参数'));
                Object.entries(properties).forEach(([key, property]) => {
                    const value = property && typeof property === 'object' ? property : {};
                    const row = element('div', 'resource-parameter');
                    const label = element('div', 'resource-parameter-name');
                    label.append(element('code', '', key), element('span', '', value.type || (value.anyOf || value.oneOf ? '联合类型' : 'object')));
                    if (required.has(key)) label.append(element('span', 'resource-required', '必填'));
                    row.append(label);
                    if (value.description) row.append(element('p', '', value.description));
                    schema.append(row);
                });
            } else schema.append(element('p', 'resource-muted', '此工具未声明输入字段'));
            const raw = element('details', 'resource-raw-schema');
            raw.append(element('summary', '', '完整 JSON Schema'), element('pre', '', JSON.stringify({ inputSchema: tool.inputSchema || {}, ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}) }, null, 2)));
            schema.append(raw);
            card.append(schema);
            list.append(card);
        });
        if (!tools.length) list.append(empty(query ? '没有匹配的工具' : detail.status?.state === 'available' ? '服务当前未发布工具' : loading ? '正在发现服务工具…' : detail.status?.message || '尚未发现工具', loading ? 'ri-loader-4-line ri-spin' : 'ri-tools-line'));
        if (tools.length > visibleTools) list.append(action('再显示 50 个', () => { visibleTools += 50; renderToolList(list, count); }));
    }

    // 所有内容都通过文本节点渲染，外部 Markdown 的 HTML 保持原文。
    function inlineMarkdown(parent, source) {
        const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g;
        let previous = 0;
        for (const match of source.matchAll(pattern)) {
            parent.append(document.createTextNode(source.slice(previous, match.index)));
            const text = match[0];
            if (text.startsWith('`')) parent.append(element('code', '', text.slice(1, -1)));
            else if (text.startsWith('**')) parent.append(element('strong', '', text.slice(2, -2)));
            else {
                const link = text.match(/^\[([^\]]+)\]\((.+)\)$/);
                const anchor = element('a', '', link[1]);
                anchor.href = link[2];
                anchor.target = linkTargetAttr();
                if (anchor.target === '_blank') anchor.rel = 'noopener noreferrer';
                parent.append(anchor);
            }
            previous = match.index + text.length;
        }
        parent.append(document.createTextNode(source.slice(previous)));
    }

    function renderMarkdown(source) {
        const article = element('article', 'resource-markdown');
        let code = null;
        let fence = '';
        let list = null;
        let paragraph = null;
        const lines = source.replace(/\r\n/g, '\n').split('\n');
        const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(value => value.trim().replace(/\\\|/g, '|'));
        for (let index = 0; index < lines.length; index += 1) {
            const line = lines[index];
            const marker = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
            if (code) {
                if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) code = null;
                else code.textContent += line + '\n';
                continue;
            }
            if (marker) {
                const pre = element('pre');
                code = element('code');
                fence = marker[1];
                pre.append(code);
                article.append(pre);
                paragraph = null;
                list = null;
                continue;
            }
            if (!line.trim()) { paragraph = null; list = null; continue; }
            if (line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[index + 1] || '')) {
                const wrapper = element('div', 'resource-table');
                const table = element('table');
                const head = element('thead');
                const headings = element('tr');
                cells(line).forEach(text => { const cell = element('th'); inlineMarkdown(cell, text); headings.append(cell); });
                head.append(headings);
                const body = element('tbody');
                index += 1;
                while (index + 1 < lines.length && lines[index + 1].includes('|') && lines[index + 1].trim()) {
                    const row = element('tr');
                    cells(lines[++index]).forEach(text => { const cell = element('td'); inlineMarkdown(cell, text); row.append(cell); });
                    body.append(row);
                }
                table.append(head, body);
                wrapper.append(table);
                article.append(wrapper);
                paragraph = null;
                list = null;
                continue;
            }
            const heading = line.match(/^(#{1,6})\s+(.+)$/);
            const bullet = line.match(/^\s*(?:[-*+]\s+|\d+[.)]\s+)(.+)$/);
            if (heading) {
                const node = element('h' + Math.min(heading[1].length + 1, 6));
                inlineMarkdown(node, heading[2]);
                article.append(node);
                paragraph = null;
                list = null;
            } else if (bullet) {
                if (!list) { list = element('ul'); article.append(list); }
                const node = element('li');
                inlineMarkdown(node, bullet[1]);
                list.append(node);
                paragraph = null;
            } else {
                if (!paragraph) { paragraph = element('p'); article.append(paragraph); }
                else paragraph.append(document.createTextNode('\n'));
                inlineMarkdown(paragraph, line);
                list = null;
            }
        }
        return article;
    }

    function renderModelList(list, count) {
        const query = modelQuery.toLowerCase().trim();
        const models = (detail.models || []).filter(model => [model.id, model.family, model.parameterSize, model.quantization].join(' ').toLowerCase().includes(query));
        count.textContent = loading ? '正在读取模型清单' : detail.status?.state !== 'available' ? '模型清单' : query ? `${models.length} / ${detail.models.length} 个模型` : `${models.length} 个已部署模型`;
        list.replaceChildren();
        models.slice(0, visibleModels).forEach(model => {
            const row = element('div', 'resource-model');
            const head = element('div', 'resource-model-heading');
            head.append(element('code', '', model.id));
            const actions = element('div', 'resource-model-actions');
            actions.append(copyButton(model.id, '复制'));
            // 每个模型可单独登记成 AI 视图里的条目：地址跟随所属服务，其他设备据此调用
            const registered = isRegisteredModel(model.id, item.ID);
            const registerButton = action(registered ? '已登记' : '登记', () => {
                registerModel(model.id, modelSummaryMeta(model));
            }, 'resource-model-register');
            registerButton.title = registered
                ? '已登记为模型条目'
                : '登记到 AI 视图（调用地址跟随所属服务）';
            if (registered) registerButton.disabled = true;
            actions.append(registerButton);
            head.append(actions);
            row.append(head);
            const meta = element('div', 'resource-model-meta');
            const size = formatModelBytes(model.size);
            if (size) meta.append(element('span', '', size));
            if (model.parameterSize) meta.append(element('span', '', model.parameterSize));
            if (model.quantization) meta.append(element('span', '', model.quantization));
            if (model.family) meta.append(element('span', '', model.family));
            if (model.ownedBy) meta.append(element('span', '', model.ownedBy));
            const stamp = model.modifiedAt || (model.createdAt ? new Date(model.createdAt * 1000).toISOString() : '');
            if (stamp) meta.append(element('span', '', String(stamp).slice(0, 10)));
            if (meta.children.length) row.append(meta);
            list.append(row);
        });
        if (!models.length) list.append(empty(query ? '没有匹配的模型' : detail.status?.state === 'available' ? '服务当前没有部署模型' : loading ? '正在读取模型清单…' : detail.status?.message || '尚未发现模型', loading ? 'ri-loader-4-line ri-spin' : 'ri-cpu-line'));
        if (models.length > visibleModels) list.append(action('再显示 60 个', () => { visibleModels += 60; renderModelList(list, count); }));
    }

    function renderContent() {
        content.replaceChildren();
        if (activeTab === 'listen' && detail.kind === 'service') {
            const state = detail.status?.state || 'checking';
            const card = element('div', 'resource-service-state');
            card.dataset.state = state;
            card.append(element('i', state === 'online' ? 'ri-checkbox-circle-line' : state === 'offline' ? 'ri-close-circle-line' : 'ri-loader-4-line'));
            card.append(element('strong', '', loading ? '正在检测端口…' : detail.status?.message || '等待检测'));
            content.append(card,
                element('p', 'resource-muted', '检测由导航服务器发起：只做 TCP 连接、不发送任何数据、不读取 banner。容器部署下若服务只绑定宿主机回环，可能显示未响应。'),
                action('重新检测', () => load(true)));
            const rows = element('div', 'resource-service-fields');
            rows.append(info('探测目标', detail.probe?.target ? `${detail.probe.target}:${item.port}` : '尚未检测', true));
            rows.append(info('响应延迟', detail.probe?.ms ? `${detail.probe.ms}ms` : '—'));
            rows.append(info('进程线索', item.processName || '未记录'));
            rows.append(info('说明', item.description || item.remarks || '—'));
            content.append(rows);
        } else if (activeTab === 'connect' && detail.kind === 'service') {
            const host = serviceHost();
            const command = window.ServiceMeta?.serviceConnection?.(item, host) || `${host?.hostname || '127.0.0.1'}:${item.port}`;
            const header = element('div', 'resource-section-heading');
            header.append(element('h3', '', '连接命令（不含密码）'), copyButton(command, '复制命令'));
            content.append(header,
                element('p', 'resource-muted', '用户名、数据库名等用占位符表示，请在本地终端替换；密码请在密码管理器中查询，不要写进导航页。'),
                element('pre', 'resource-config-code', command));
            const vault = element('div', 'resource-credential-box');
            vault.append(element('h3', '', '凭证引用'));
            const ref = String(item.credentialRef || '').trim();
            let safeRef = '';
            try {
                const parsed = new URL(ref);
                if (window.ServiceMeta?.SAFE_REF_SCHEMES?.test?.(parsed.protocol)) safeRef = ref;
            } catch { /* 非法引用不渲染成链接 */ }
            if (safeRef) {
                const link = element('a', 'resource-vault-link', '在密码管理器中打开');
                link.href = safeRef;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.append(element('i', 'ri-external-link-line'));
                vault.append(link);
            } else {
                vault.append(element('p', 'resource-muted', '尚未设置凭证引用。可以在编辑弹窗里填入 1Password / Bitwarden 等密码管理器的深链。'));
            }
            if (item.credentialHint) vault.append(info('凭证提示', item.credentialHint));
            vault.append(element('p', 'resource-hint', '安全约定：本系统不存储任何密码、密钥或令牌；收集提示词也会主动剥离这类字段。'));
            content.append(vault);
        } else if (activeTab === 'tools') {
            const toolbar = element('div', 'resource-tool-toolbar');
            const count = element('span', 'resource-muted');
            const search = element('input', 'resource-tool-search');
            search.type = 'search';
            search.placeholder = '搜索工具';
            search.setAttribute('aria-label', '搜索 MCP 工具');
            search.value = toolQuery;
            const list = element('div', 'resource-tool-list');
            search.addEventListener('input', () => { toolQuery = search.value; visibleTools = 50; renderToolList(list, count); });
            toolbar.append(count, search);
            content.append(toolbar, list);
            renderToolList(list, count);
        } else if (activeTab === 'models') {
            const toolbar = element('div', 'resource-tool-toolbar');
            const count = element('span', 'resource-muted');
            const search = element('input', 'resource-tool-search');
            search.type = 'search';
            search.placeholder = '搜索模型';
            search.setAttribute('aria-label', '搜索模型');
            search.value = modelQuery;
            const list = element('div', 'resource-model-list');
            search.addEventListener('input', () => { modelQuery = search.value; visibleModels = 60; renderModelList(list, count); });
            toolbar.append(count, search);
            content.append(toolbar);
            // 一键把还没登记的模型全部登记（地址都跟随当前服务）
            const pending = (detail.models || []).filter(model => !isRegisteredModel(model.id, item.ID));
            if (pending.length) {
                const bulk = action('全部登记为模型条目（' + pending.length + '）', () => {
                    pending.forEach(model => registerModel(model.id, modelSummaryMeta(model)));
                    render();
                }, 'btn-secondary resource-model-register-all');
                bulk.title = '在 AI 视图里为这些模型各建一个条目，调用地址跟随当前服务';
                content.append(bulk);
            }
            content.append(list);
            renderModelList(list, count);
        } else if (activeTab === 'call' && detail.kind === 'model') {
            const parent = modelParent();
            const modelName = item.model || item.name;
            const urls = modelAddresses(parent);
            if (!parent) {
                content.append(empty('所属服务已删除，请重新登记这个模型', 'ri-error-warning-line'));
            } else if (!urls.length) {
                content.append(empty('所属服务还没有可用地址，先给服务补一条 HTTP 地址', 'ri-link-unlink'));
            } else {
                urls.forEach(url => {
                    const heading = element('div', 'resource-section-heading');
                    heading.append(element('h3', '', url.label || getUrlChoiceMeta(url).type), copyButton(url.address, '复制地址'));
                    content.append(heading, element('code', 'resource-config-code', url.address));
                    modelCallExamples(url.address, modelName).forEach(example => {
                        const row = element('div', 'resource-section-heading');
                        row.append(element('h3', '', example.title), copyButton(example.command, '复制命令'));
                        content.append(row, element('pre', 'resource-config-code', example.command));
                    });
                });
                content.append(element('p', 'resource-muted', '模型条目只登记「哪个服务上的哪个模型」，地址始终跟随所属服务；服务换地址或加线路后这里会自动更新。'));
            }
        } else if (activeTab === 'config' && detail.kind === 'ai') {
            const endpoint = detail.endpoint || address;
            if (!endpoint) { content.append(empty('尚未确定服务地址')); return; }
            const config = buildAiClientConfig(endpoint, item.aiApiKey, detail.models?.[0]?.id);
            const json = JSON.stringify(config, null, 2);
            const header = element('div', 'resource-section-heading');
            header.append(element('h3', '', 'OpenAI 客户端配置'), copyButton(json, '复制配置'));
            const base = endpoint.replace(/\/+$/, '') + '/v1';
            const curl = `curl ${base}/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $KEY" \\\n  -d '{"model": "${detail.models?.[0]?.id || '<模型名>'}", "messages": [{"role": "user", "content": "你好"}]}'`;
            content.append(header,
                element('p', 'resource-muted', 'OpenAI SDK 用 base_url 指向本地服务；api_key 本地服务可任意填，网关类服务替换为自己的 Key。'),
                element('pre', 'resource-config-code', json),
                element('h3', '', 'curl 试一试'),
                copyButton(curl, '复制命令'),
                element('pre', 'resource-config-code', curl));
        } else if (activeTab === 'config') {
            const configuration = detail.connection?.clientConfig;
            if (!configuration) { content.append(empty('连接配置正在读取')); return; }
            const header = element('div', 'resource-section-heading');
            const json = JSON.stringify(configuration, null, 2);
            header.append(element('h3', '', 'MCP 客户端配置'), copyButton(json, '复制配置'));
            content.append(header, element('p', 'resource-muted', '将配置加入客户端，补全凭据占位值。STDIO 命令需要在客户端所在设备具备相应运行环境。'), element('pre', 'resource-config-code', json));
            if (detail.instructions) {
                content.append(element('h3', '', '服务说明'), renderMarkdown(detail.instructions));
            }
        } else if (activeTab === 'guide') {
            if (detail.markdown) content.append(renderMarkdown(detail.markdown));
            else {
                content.append(empty(loading ? '正在读取技能说明…' : detail.status?.message || '尚未读取技能说明', loading ? 'ri-loader-4-line ri-spin' : 'ri-book-open-line'));
                if (!loading) content.append(element('p', 'resource-hint', '在设置中填写服务器上的技能目录。容器部署可通过 LNP_SKILLS_DIR 指向挂载后的技能根目录。'));
            }
        } else {
            const files = detail.files || [];
            if (!files.length) { content.append(empty(loading ? '正在读取文件目录…' : '尚未读取到配套文件')); return; }
            const list = element('ul', 'resource-file-list');
            files.forEach(file => {
                const row = element('li');
                row.append(element('i', file.kind === 'directory' ? 'ri-folder-line' : file.kind === 'link' ? 'ri-links-line' : 'ri-file-text-line'), element('span', '', file.path));
                list.append(row);
            });
            content.append(element('p', 'resource-muted', '技能根目录与下一层文件夹，最多展示 120 项。'), list);
        }
    }

    function render() {
        const focused = document.activeElement;
        const restoreSearch = content.contains(focused) && focused.classList.contains('resource-tool-search');
        const selection = restoreSearch ? [focused.selectionStart, focused.selectionEnd] : null;
        renderConnection();
        renderTabs();
        renderContent();
        refresh.disabled = loading;
        refresh.classList.toggle('is-loading', loading);
        document.getElementById('resource-status').textContent = loading ? '正在从导航服务器读取' : detail.kind === 'service' ? (detail.status?.message || '') : detail.kind === 'mcp' && detail.status?.state === 'available' ? '工具清单来自本次服务发现' : detail.kind === 'ai' && detail.status?.state === 'available' ? '模型清单来自本次探测' : detail.status?.message || '';
        const checked = detail.checkedAt ? new Date(detail.checkedAt) : null;
        document.getElementById('resource-checked').textContent = checked && !Number.isNaN(checked.getTime()) ? `${detail.cached ? '缓存检测' : '检测'} ${checked.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : '';
        if (restoreSearch) {
            const search = content.querySelector('input');
            search?.focus({ preventScroll: true });
            if (search?.type === 'text') search.setSelectionRange(...selection);
        }
    }

    async function load(force = false) {
        request?.abort();
        const controller = new AbortController();
        request = controller;
        const current = ++generation;
        loading = true;
        render();
        const timer = setTimeout(() => controller.abort(), Math.max(26000, (window.catalogInspectionTimeoutMs || 20000) + 6000));
        try {
            if (detail.kind === 'service') {
                // 端口服务不走目录检测：由服务端对已登记条目做白名单 TCP 连通探测
                const response = await fetch('api/service/inspect', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ linkId: item.ID }), signal: controller.signal
                });
                if (!response.ok) {
                    let error;
                    try { error = await response.json(); } catch { /* 静态托管没有检测 API */ }
                    throw new Error(error?.error || '端口检测服务不可用');
                }
                const result = await response.json();
                if (current !== generation || !dialog.open) return;
                detail = { ...detail, probe: result, checkedAt: result.checkedAt, detectionLocation: '导航服务器 TCP 探测', status: { state: result.state || 'unknown', message: result.message || '' } };
                return;
            }
            const response = await fetch('api/catalog/inspect', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ catalogKey: item.catalogKey, linkId: item.catalog ? undefined : item.ID, address: address || undefined, refresh: force, ...(detail.kind === 'ai' && item.aiApiKey ? { apiKey: item.aiApiKey } : {}) }),
                signal: controller.signal
            });
            if (!response.ok) {
                let error;
                try { error = await response.json(); } catch { /* 静态托管没有检测 API */ }
                throw new Error(error?.error || (response.status === 404 ? '请使用 npm run serve 启动导航服务以读取资源详情' : `检测请求返回 HTTP ${response.status}`));
            }
            const result = await response.json();
            if (!result || result.kind !== detail.kind || !result.status) throw new Error('检测服务返回了异常数据');
            if (current !== generation || !dialog.open) return;
            detail = detail.kind === 'ai'
                ? { ...detail, ...result, models: result.status.state === 'available' ? normalizeAiModels(result.api, result.data) : [] }
                : result;
        } catch (error) {
            if (current !== generation || !dialog.open) return;
            // AI 看板降级：导航服务器不可用（静态部署）或服务器探测失败时，浏览器直连本地服务
            if (detail.kind === 'ai' && address) {
                const direct = await fetchAiModelsDirect(address, item.aiApiKey);
                if (direct) {
                    detail = { ...detail, ...direct, models: direct.models, endpoint: direct.endpoint, detectionLocation: '浏览器直连', checkedAt: new Date().toISOString(), status: { state: 'available', message: `发现 ${direct.models.length} 个模型（浏览器直连）` } };
                    clearTimeout(timer);
                    if (current === generation && dialog.open) { loading = false; render(); }
                    return;
                }
                detail = { ...detail, models: [], checkedAt: new Date().toISOString(), status: { state: 'unavailable', message: controller.signal.aborted ? '检测超时，请重新检测' : '无法读取模型列表：请确认服务已启动；跨域受限时改用 npm run serve 部署可由服务器代为检测' } };
            } else {
                detail = { ...detail, tools: [], checkedAt: new Date().toISOString(), status: { state: 'unavailable', message: controller.signal.aborted ? '检测超时，请重新检测' : error.message } };
            }
        } finally {
            clearTimeout(timer);
            if (current === generation && dialog.open) { loading = false; render(); }
        }
    }

    window.openResourceDetails = (entry, source = document.activeElement) => {
        request?.abort();
        clearInterval(polling);
        item = entry;
        trigger = source?.closest?.('#launcher') ? document.getElementById('open-navigation') : source;
        // 模型条目（kind=ai + model）不是服务：地址继承所属服务，详情不探测，直接给调用方式
        const isModelEntry = Boolean(String(entry.model || '').trim());
        const kind = isModelEntry ? 'model' : getNavigationItemKind(entry);
        const preferred = getPreferredUrlInfo(entry);
        address = getSafeLinkUrls(entry).length && /^https?:\/\//i.test(preferred?.address || '') ? preferred.address : '';
        activeTab = kind === 'service' ? 'listen' : kind === 'mcp' ? 'tools' : isModelEntry ? 'call' : kind === 'ai' ? 'models' : 'guide';
        toolQuery = '';
        visibleTools = 50;
        modelQuery = '';
        visibleModels = 60;
        connectionPanel.dataset.expanded = 'false';
        detail = { ...entry, kind, tools: [], files: [], models: [], probe: null,
            // 模型条目不做探测：状态直接说明「地址来自所属服务」
            status: isModelEntry ? { state: 'available', message: '地址跟随所属服务' } : { state: 'checking' },
            ...(isModelEntry ? { detectionLocation: '所属服务' } : {}),
            connection: kind === 'mcp' ? { transport: entry.transport || (address ? 'http' : 'stdio'), command: entry.command, args: entry.args, endpoint: address } : undefined };
        document.getElementById('resource-title').textContent = entry.name;
        document.getElementById('resource-description').textContent = entry.remarks || entry.description || '';
        document.getElementById('resource-kind').textContent = isModelEntry ? 'AI MODEL' : kind === 'mcp' ? 'MCP SERVER' : kind === 'ai' ? 'AI SERVICE' : kind === 'service' ? 'PORT SERVICE' : 'SKILL';
        // 合并卡片的成员：详情里直接切换设备
        deviceMembers = Array.isArray(entry.members) && entry.members.length > 1 ? entry.members : null;
        renderDeviceSwitcher();
        syncOpenButton(isModelEntry);
        const avatar = document.getElementById('resource-avatar');
        avatar.className = 'resource-avatar ' + tileHueClass(entry.name);
        avatar.textContent = String(entry.name || '?').slice(0, 1).toUpperCase();
        if (!dialog.open) dialog.showModal();
        document.body.classList.add('resource-detail-open');
        content.scrollTop = 0;
        // 模型条目不请求探测（地址与服务信息都来自所属服务），直接渲染
        if (isModelEntry) render();
        else load();
        polling = setInterval(() => {
            if (dialog.open && ['mcp', 'ai'].includes(kind) && !document.hidden && !loading) load(true);
        }, 60000);
    };

    document.getElementById('resource-close').addEventListener('click', () => dialog.close());
    refresh.addEventListener('click', () => load(true));
    dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); });
    dialog.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
    });
    dialog.addEventListener('click', event => {
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
        generation += 1;
        request?.abort();
        clearInterval(polling);
        deviceMembers = null;
        document.body.classList.remove('resource-detail-open');
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        else document.getElementById('open-navigation').focus({ preventScroll: true });
    });
})();
