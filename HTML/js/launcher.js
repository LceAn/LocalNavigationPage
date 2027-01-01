/* launcher.js — 键盘启动器（自 main.js 拆出，Phase 3）
 * Ctrl/Cmd+K 唤起；名称/分组/标签/地址多关键词匹配，最近使用优先。
 * defer 脚本执行时 DOM 已解析完成，可直接顶层绑定。
 * 依赖 links-data.js 的全局函数。 */
// ============ 键盘启动器（P1-3）============
const launcherEl = document.getElementById('launcher');
const launcherInput = document.getElementById('launcher-input');
const launcherResults = document.getElementById('launcher-results');
let launcherItems = [];      // 当前结果集（{link, preferredUrl, el}）
let launcherSelected = -1;   // 当前选中索引

let launcherReturnFocus, launcherFrame, launcherCloseTimer;
let launcherChoice = null;
function launcherKey(item) {
    if (item?.run) return JSON.stringify([item.category, item.name]);
    return item?.link?.ID == null ? null : 'link:' + item.link.ID;
}
function openLauncher(initial = '') {
    if (!launcherEl || !launcherInput) return;
    clearTimeout(launcherCloseTimer);
    cancelAnimationFrame(launcherFrame);
    if (!launcherEl.contains(document.activeElement)) launcherReturnFocus = document.activeElement;
    launcherEl.hidden = false;
    launcherEl.inert = false;
    launcherInput.value = typeof initial === 'string' ? initial : '';
    launcherInput.setAttribute('aria-expanded', 'true');
    renderLauncherResults(launcherInput.value);
    launcherFrame = requestAnimationFrame(() => {
        launcherEl.classList.add('show');
        launcherInput.focus({ preventScroll: true });
    });
}
function closeLauncher() {
    if (!launcherEl || launcherEl.hidden) return;
    cancelAnimationFrame(launcherFrame);
    clearTimeout(launcherCloseTimer);
    launcherEl.classList.remove('show');
    launcherInput.setAttribute('aria-expanded', 'false');
    if (launcherEl.contains(document.activeElement)) launcherReturnFocus?.focus?.({ preventScroll: true });
    launcherEl.inert = true;
    launcherCloseTimer = setTimeout(() => { launcherEl.hidden = true; }, 180);
}
window.closeLauncher = closeLauncher;
window.refreshOpenLauncher = () => {
    if (launcherEl && !launcherEl.hidden && !launcherEl.inert) renderLauncherResults(launcherInput.value, true);
};

function rankLauncherLinks(query, all, recent) {
    const clean = text => String(text || '').normalize('NFKC').toLowerCase();
    const q = clean(query).trim().replace(/\s+/g, ' ');
    const terms = q.split(' ');
    const hits = [];
    for (const link of all) {
        if (link.enabled === false) continue;
        const name = clean(link.name);
        let rank = 0;
        if (q) {
            const info = [link.category, link.tag, link.kind, link.model, link.device, link.description, link.url,
                ...(Array.isArray(link.urls) ? link.urls.map(u => u?.address) : [])].map(clean).join(' ');
            if (!terms.every(term => name.includes(term) || info.includes(term))) continue;
            rank = name === q ? 4 : name.startsWith(q) ? 3 : terms.every(term => name.includes(term)) ? 2 :
                terms.some(term => name.includes(term)) ? 1 : 0;
        }
        hits.push({ link, rank, time: lastNavigationVisit(link, recent) });
    }
    return hits.sort((a, b) => b.rank - a.rank || b.time - a.time).slice(0, 8).map(hit => hit.link);
}

const launcherMode = document.getElementById('launcher-mode');
function launcherCommands(text) {
    const actions = [];
    const add = (name, icon, category, keywords, run) => actions.push({ name, icon, category, keywords, run });
    const desk = window.homeDesk;
    if (desk) {
        for (const name of desk.savedNames()) {
            add(name, 'layout-grid', '切换布局', '收藏 桌面 切换', () => desk.switchSaved(name));
        }
        add('编辑首页', 'edit', '桌面', '布局 自由桌面 网格 缩放', () => desk.start('layout', false));
        add('打开组件库', 'apps-2', '桌面', '小组件 时钟 待办 便签', () => desk.start('library', false));
    }
    add('打开设置', 'settings-3', '偏好', '设置 选项', () => window.openSettingsPanel());
    add('网络环境', 'wifi', '偏好', '访问 线路 网络 延迟', () => window.openSettingsPanel('homecontent.network'));
    for (const [kind, name, icon, keywords] of [
        ['ai', 'AI 与模型', 'robot-2', '智能'], ['mcp', 'MCP 工具', 'plug', '连接'],
        ['skill', 'Skills 技能', 'flashlight', '能力'], ['', '全部快捷方式', 'compass', '导航 网站']
    ]) add(name, icon, '快捷面板', keywords, () => window.openNavigation(kind));
    const terms = text.normalize('NFKC').toLowerCase().trim().split(/\s+/);
    return actions.filter(item => {
        const full = [item.name, item.category, item.keywords].join(' ').normalize('NFKC').toLowerCase();
        return terms.every(t => full.includes(t));
    });
}
function renderLauncherResults(query, preserve = false) {
    // 首次异步加载可能把标题更匹配的链接补到最前。只有用户已明确选过的候选才锁定。
    if (!preserve) launcherChoice = null;
    const command = /^[>＞]/.test(query.trimStart());
    const term = query.trimStart().slice(1);
    if (launcherMode) {
        launcherMode.setAttribute('aria-pressed', String(command));
        launcherMode.textContent = command ? '返回链接' : '操作';
    }
    launcherInput.setAttribute('aria-label', command ? '查找操作' : '搜索链接');
    launcherInput.placeholder = command ? '输入操作名称' : '搜索链接、设备或模型，输入 > 查找操作';
    launcherItems = command ? launcherCommands(term) :
        rankLauncherLinks(query, getNavigationItems(), getRecentLinks()).map(link => ({
            link, preferredUrl: getPreferredUrlInfo(link)
        }));
    const kept = launcherChoice === null ? -1 : launcherItems.findIndex(i => launcherKey(i) === launcherChoice);
    if (kept < 0) {
        launcherChoice = null;
        launcherResults.scrollTop = 0;
    }
    launcherSelected = launcherItems.length ? Math.max(0, kept) : -1;
    if (launcherSelected < 0) launcherInput.removeAttribute('aria-activedescendant');
    else launcherInput.setAttribute('aria-activedescendant', 'launcher-option-' + launcherSelected);
    if (!launcherItems.length) {
        launcherResults.innerHTML = command ? '<li class="launcher-empty">没有匹配的操作</li>' :
            '<li class="launcher-empty">没有匹配的链接</li>';
        return;
    }
    launcherResults.innerHTML = launcherItems.map((item, idx) => {
        if (item.run) return `<li class="launcher-item launcher-action ${idx === launcherSelected ? 'selected' : ''}" role="option" id="launcher-option-${idx}" aria-selected="${idx === launcherSelected}" data-idx="${idx}" tabindex="-1">
            <span class="launcher-item-icon" aria-hidden="true"><i class="ri-${item.icon}-line"></i></span>
            <span class="launcher-item-name">${escapeHTML(item.name)}</span>
            <span class="launcher-action-meta">${item.category}</span></li>`;
        const link = item.link;
        const name = escapeHTML(link.name || '未命名');
        const cat = escapeHTML(link.category || '未分组');
        const meta = getUrlChoiceMeta(item.preferredUrl);
        const resource = hasNavigationDetails(link);
        const endpoint = item.preferredUrl?.address;
        const status = !resource && endpoint && endpoint !== '#' ? window.getCachedStatusForUrl?.(endpoint) : null;
        const latency = status?.online === false ? '离线' : Number.isFinite(status?.ms) ? Math.round(status.ms) + ' ms' : '';
        const routeLabel = !endpoint || endpoint === '#' ? '无地址' : { local: '内网', tunnel: '隧道', remote: '公网' }[meta.type] || '';
        const icon = '<span class="launcher-item-icon" aria-hidden="true"></span>';
        return `<li class="launcher-item ${idx === launcherSelected ? 'selected' : ''}" role="option" id="launcher-option-${idx}" aria-selected="${idx === launcherSelected}" data-idx="${idx}" tabindex="-1">
            ${icon}
            <div class="launcher-item-main"><span class="launcher-item-name">${name}</span><span class="launcher-item-meta">${cat}${latency ? ' · ' + latency : ''}</span></div>
            <kbd class="launcher-item-route route-${resource ? 'resource' : meta.type}">${resource ? '详情' : routeLabel}</kbd>
        </li>`;
    }).join('');
    launcherResults.querySelectorAll('.launcher-item-icon').forEach((icon, index) => {
        const item = launcherItems[index];
        if (item.link) paintLinkIcon(icon, item.link, item.preferredUrl.address);
    });
    if (kept >= 0) launcherResults.querySelector('.launcher-item.selected')?.scrollIntoView({ block: 'nearest' });
}

function selectLauncherItem(idx) {
    if (idx < 0 || idx >= launcherItems.length) return;
    launcherSelected = idx;
    launcherChoice = launcherKey(launcherItems[idx]);
    launcherInput.setAttribute('aria-activedescendant', 'launcher-option-' + idx);
    launcherResults.querySelectorAll('.launcher-item').forEach((el, i) => {
        el.classList.toggle('selected', i === idx);
        el.setAttribute('aria-selected', String(i === idx));
    });
    const sel = launcherResults.querySelector('.launcher-item.selected');
    sel?.scrollIntoView({ block: 'nearest' });
}
function launchSelectedItem() {
    const item = launcherItems[launcherSelected];
    if (item) {
        closeLauncher();
        if (item.run) return item.run();
        activateNavigationItem(item.link, launcherReturnFocus);
        return;
    }
    // 无候选：尝试 /前缀 关键词直达搜索（与主搜索框同规则）
    const q = (document.getElementById('launcher-input')?.value || '').trim();
    const pm = q.match(/^\/(\S+)\s+(.+)$/);
    if (!pm) return;
    const prefix = pm[1].toLowerCase();
    const term = pm[2];
    const engines = loadSearchEngines();
    const hit = engines.find(en => en.name.toLowerCase().startsWith(prefix))
        ?? engines.find(en => (en.prefix || '').toLowerCase() === prefix)
        ?? engines.find(en => { try { return new URL(en.url).hostname.replace(/^www\./, '').toLowerCase().startsWith(prefix); } catch { return false; } });
    if (!hit) { if (typeof showMessage === "function") showMessage("未找到前缀为 /" + prefix + " 的引擎", "warning"); return; }
    closeLauncher();
    const url = hit.url.replace('%s', encodeURIComponent(term));
    if (typeof isSafeUrl === 'function' && isSafeUrl(url, ['http:', 'https:'])) {
        window.open(url, '_blank', 'noopener');
        if (typeof showMessage === 'function') showMessage('已用 ' + hit.name + ' 搜索');
    }
}

launcherMode?.addEventListener('click', () => {
    const query = launcherInput.value.trimStart();
    launcherInput.value = /^[>＞]/.test(query) ? query.slice(1).trimStart() : '> ' + query;
    renderLauncherResults(launcherInput.value);
    launcherInput.focus();
});
if (launcherInput) {
    launcherInput.addEventListener('input', () => renderLauncherResults(launcherInput.value));
}
if (launcherResults) {
    launcherResults.addEventListener('click', e => {
        // 搜索历史项:回填关键词
        const hist = e.target.closest('.launcher-history');
        if (hist) {
            const term = hist.dataset.term || '';
            launcherInput.value = term;
            renderLauncherResults(term);
            launcherInput.focus();
            return;
        }
        const li = e.target.closest('.launcher-item');
        if (!li) return;
        selectLauncherItem(Number(li.dataset.idx));
        launchSelectedItem();
    });
    // 鼠标悬停预选（不立即启动）
    launcherResults.addEventListener('mousemove', e => {
        if (!e.movementX && !e.movementY) return;
        const li = e.target.closest('.launcher-item');
        if (li && !li.classList.contains('selected')) selectLauncherItem(Number(li.dataset.idx));
    });
}
if (launcherEl) {
    launcherEl.addEventListener('click', e => { if (e.target === launcherEl) closeLauncher(); });
    launcherEl.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Tab') {
            e.preventDefault();
            (document.activeElement === launcherInput && launcherMode ? launcherMode : launcherInput).focus();
        } else if (launcherMode && e.target === launcherMode && e.key !== 'Escape') return;
        else if (e.key === 'Escape') { e.preventDefault(); closeLauncher(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); selectLauncherItem(Math.min(launcherSelected + 1, launcherItems.length - 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); selectLauncherItem(Math.max(launcherSelected - 1, 0)); }
        else if (e.key === 'Enter') { e.preventDefault(); launchSelectedItem(); }
    });
}

// URL 参数直达：?q=关键词 打开启动器并预填搜索（可设为浏览器自定义搜索）
(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (q) openLauncher(q);
})();
