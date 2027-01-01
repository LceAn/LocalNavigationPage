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
        hits.push({ link, rank, time: Number(recent[String(link.ID)]) || 0 });
    }
    return hits.sort((a, b) => b.rank - a.rank || b.time - a.time).slice(0, 8).map(hit => hit.link);
}

function renderLauncherResults(query, preserve = false) {
    const last = preserve ? launcherItems[launcherSelected]?.link?.ID : null;
    const top = rankLauncherLinks(query, getNavigationItems(), getRecentLinks());
    launcherItems = top.map(link => {
        const preferred = getPreferredUrlInfo(link);
        return { link, preferredUrl: preferred };
    });
    launcherSelected = top.length ? Math.max(0, top.findIndex(link => link.ID === last)) : -1;
    if (launcherSelected < 0) launcherInput.removeAttribute('aria-activedescendant');
    else launcherInput.setAttribute('aria-activedescendant', 'launcher-option-' + launcherSelected);
    if (!launcherItems.length) {
        launcherResults.innerHTML = `<li class="launcher-empty">没有匹配的链接</li>`;
        return;
    }
    launcherResults.innerHTML = launcherItems.map((item, idx) => {
        const link = item.link;
        const name = escapeHTML(link.name || '未命名');
        const cat = escapeHTML(link.category || '未分组');
        const meta = getUrlChoiceMeta(item.preferredUrl);
        const resource = ['mcp', 'skill'].includes(getNavigationItemKind(link));
        const routeLabel = resource ? '' : { local: '内网', tunnel: '隧道', remote: '公网' }[meta.type] || '';
        const icon = '<span class="launcher-item-icon" aria-hidden="true"></span>';
        return `<li class="launcher-item ${idx === launcherSelected ? 'selected' : ''}" role="option" id="launcher-option-${idx}" aria-selected="${idx === launcherSelected}" data-idx="${idx}" tabindex="-1">
            ${icon}
            <div class="launcher-item-main"><span class="launcher-item-name">${name}</span><span class="launcher-item-meta">${cat}${routeLabel ? ' · ' + routeLabel : ''}</span></div>
            <kbd class="launcher-item-route route-${resource ? 'resource' : meta.type}">${resource ? '详情' : routeLabel}</kbd>
        </li>`;
    }).join('');
    launcherResults.querySelectorAll('.launcher-item-icon').forEach((icon, index) => {
        const item = launcherItems[index];
        paintLinkIcon(icon, item.link, item.preferredUrl.address);
    });
}

function selectLauncherItem(idx) {
    if (idx < 0 || idx >= launcherItems.length) return;
    launcherSelected = idx;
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
        if (['mcp', 'skill'].includes(getNavigationItemKind(item.link))) openResourceDetails(item.link);
        else if (!getSafeLinkUrls(item.link).length && item.link.copyValue) createCatalogTile(item.link).querySelector('button').click();
        else openLinkUrl(item.link, item.preferredUrl.address);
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
        const li = e.target.closest('.launcher-item');
        if (li && !li.classList.contains('selected')) selectLauncherItem(Number(li.dataset.idx));
    });
}
if (launcherEl) {
    launcherEl.addEventListener('click', e => { if (e.target === launcherEl) closeLauncher(); });
    launcherEl.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Tab') { e.preventDefault(); launcherInput.focus(); }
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
