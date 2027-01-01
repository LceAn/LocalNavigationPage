/* 搜索首页与同页快捷抽屉。地址选择沿用 links-data.js。 */
let navigationKind = '';
let navigationQuery = '';
let navigationLayoutAnimations = [];
let homeScrollPosition = 0;

// 合并搜索模式下由 unified-search.js 驱动：主搜索框的输入统一从这里收口，
// 与面板内 #navigation-search 走完全相同的筛选逻辑。
function setNavigationQuery(value) {
    navigationQuery = String(value || '').trim().toLowerCase();
    renderLinksByCategory(links);
}

function transitionNavigationLayout(updateLayout) {
    const selector = window.homeDesk?.isActive()
        ? '#current-time, .home-header .search-container-wrapper, .top-right-buttons'
        : '.home-header > .page-header, .home-header > .search-container-wrapper, .top-right-buttons';
    const elements = [...document.querySelectorAll(selector)];
    // 两个搜索框保留各自的输入和键盘行为。切换时从旧框的位置过渡到可见的新框。
    const visibleLayer = element => {
        if (element.matches?.('.search-container-wrapper') && document.body.classList.contains('navigation-open')) {
            return document.querySelector('.navigation-find');
        }
        return element;
    };
    const previous = elements.map(element => visibleLayer(element).getBoundingClientRect());
    navigationLayoutAnimations.forEach(animation => animation.cancel());
    navigationLayoutAnimations = [];
    updateLayout();
    if (window.homeDesk?.isActive()) window.homeDesk.board();
    if (document.body.classList.contains?.('animations-off') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    elements.map(visibleLayer).forEach((element, index) => {
        const before = previous[index];
        const after = element.getBoundingClientRect();
        if (!before.width || !before.height || !after.width || !after.height || !element.animate) return;
        const animation = element.animate([
            { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width}, ${before.height / after.height})`, transformOrigin: 'top left' },
            { transform: 'none', transformOrigin: 'top left' }
        ], { duration: 520, easing: 'cubic-bezier(.22, 1, .36, 1)' });
        navigationLayoutAnimations.push(animation);
    });
}

function getNavigationItems(sourceLinks = links, includeDisabled = false) {
    const hidden = new Set(getSetting('hiddenCatalogKeys', []));
    const overridden = new Set(sourceLinks.map(item => item.catalogKey).filter(Boolean));
    const originals = new Map();
    const catalog = (window.catalogEntries || []).filter(item => {
        if (item.catalogKey && !originals.has(item.catalogKey)) originals.set(item.catalogKey, item);
        return !hidden.has(item.catalogKey) && !overridden.has(item.catalogKey);
    });
    const hydrated = sourceLinks.map(item => {
        const original = originals.get(item.catalogKey);
        return original ? { ...original, ...item, catalog: false } : item;
    });
    const items = [...hydrated, ...catalog];
    return includeDisabled ? items : items.filter(item => item.enabled !== false);
}

function getNavigationItemKind(item) {
    if (item.kind) return item.kind;
    const hint = [item.catalogKey, item.category].join(' ');
    return /mcp/i.test(hint) ? 'mcp' : /skills?|技能/i.test(hint) ? 'skill' : /ai|智能|大模型|gpt|llm/i.test(hint) ? 'ai' : 'site';
}

// 新记录以 ID 为准，兼容早期以地址为键的本机记录。
function lastNavigationVisit(item, recent) {
    function stamp(key) {
        const n = key != null && Object.hasOwn(recent, key) ? Number(recent[key]) : 0;
        return Number.isFinite(n) && n > 0 ? n : 0;
    }
    const idTime = stamp(item.ID);
    if (idTime) return idTime;
    const urls = Array.isArray(item.urls) ? item.urls : [];
    return urls.reduce((time, url) => Math.max(time, stamp(url?.address)), stamp(item.url));
}
function recentNavigationItems(items, recent, max = 6) {
    return items.filter(link => link.enabled !== false)
        .map(link => ({ link, time: lastNavigationVisit(link, recent) }))
        .filter(item => item.time > 0)
        .sort((a, b) => b.time - a.time)
        .slice(0, max).map(item => item.link);
}
function hasNavigationDetails(item) {
    return ['mcp', 'skill', 'ai', 'model', 'service'].includes(getNavigationItemKind(item)) ||
        Boolean(String(item.model || '').trim());
}
function activateNavigationItem(item, anchor) {
    if (!item || item.enabled === false) return;
    if (hasNavigationDetails(item)) return openResourceDetails(item, anchor);
    const selected = getPreferredUrlInfo(item);
    if (selected?.address && selected.address !== '#') return openLinkUrl(item, selected.address);
    if (item.copyValue || item.remarks) return createCatalogTile(item).querySelector('button').click();
    window.showMessage?.('此条目没有可用地址，请检查链接设置');
}

function openNavigation(kind = '') {
    window.setHomeEditing?.(false);
    navigationKind = kind;
    // 视图标签可能被隐藏/改写顺序，打开面板时把激活项归位到对应内置标签（或全部）
    window.resetViewTabState?.(kind);
    const drawer = document.getElementById('navigation-view');
    if (drawer.hidden) homeScrollPosition = window.scrollY || 0;
    renderLinksByCategory(links);
    transitionNavigationLayout(() => {
        document.querySelector('.home-header').append(document.querySelector('.top-right-buttons'));
        drawer.hidden = false;
        document.body.classList.add('navigation-open');
        window.scrollTo?.({ top: 0, behavior: 'instant' });
    });
    document.getElementById('open-navigation').setAttribute('aria-expanded', 'true');
    document.getElementById('open-navigation').setAttribute('aria-label', '收起快捷方式');
    document.getElementById('open-navigation').title = '收起快捷方式';
    window.updateCategoryActionButtonState?.();
    window.refreshNavigationFromServer?.();
    if (typeof probeLinkStatuses === 'function') void probeLinkStatuses(getNavigationItems());
    window.onNavigationOpened?.();
}

function closeNavigation() {
    const returnFocus = document.activeElement?.id === 'navigation-search' ||
        document.getElementById('navigation-view').contains(document.activeElement);
    transitionNavigationLayout(() => {
        document.body.insertBefore(document.querySelector('.top-right-buttons'), document.querySelector('main.container'));
        document.getElementById('navigation-view').hidden = true;
        document.body.classList.remove('navigation-open');
        window.scrollTo?.({ top: homeScrollPosition, behavior: 'instant' });
    });
    document.getElementById('open-navigation').setAttribute('aria-expanded', 'false');
    document.getElementById('open-navigation').setAttribute('aria-label', '打开快捷方式');
    document.getElementById('open-navigation').title = '打开快捷方式';
    window.updateCategoryActionButtonState?.();
    if (typeof closeRoutePopover === 'function') closeRoutePopover(false);
    if (returnFocus) {
        document.getElementById('open-navigation').focus({ preventScroll: true });
    }
    window.onNavigationClosed?.();
}

function createCatalogTile(item) {
    if (getSafeLinkUrls(item).length) return createHomeLinkElement(item);
    const kind = getNavigationItemKind(item);
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link-card catalog-resource';
    button.dataset.linkId = item.ID;
    button.title = item.remarks || item.name;
    // 多设备合并：成员 ID 挂到卡片上，右键菜单据此列出每台设备的入口（端口服务同样适用）
    if (Array.isArray(item.members) && item.members.length > 1) {
        button.dataset.memberIds = item.members.map(member => member.ID).join(',');
    }
    const icon = document.createElement('div');
    icon.className = 'link-card-thumbnail letter-avatar';
    paintLinkIcon(icon, item);
    const content = document.createElement('div');
    content.className = 'link-card-content';
    const title = document.createElement('div');
    title.className = 'link-card-title';
    title.textContent = item.name;
    const subtitle = document.createElement('div');
    subtitle.className = 'link-card-subtitle';
    subtitle.textContent = item.enabled === false ? '已停用' : getNavigationItemKind(item) === 'skill' ? '使用指南与能力' : '连接与工具';
    content.append(title, subtitle);
    // 同一服务跑在多台设备：卡片上标出设备数，悬浮列出设备名，右键可切换设备打开
    const members = Array.isArray(item.members) && item.members.length > 1 ? item.members : null;
    let deviceCountLabel = '';
    if (members) {
        const names = [...new Set(members.map(member => {
            const memberHost = typeof getLinkHost === 'function' ? getLinkHost(member) : null;
            return (memberHost ? memberHost.name : member.device) || '';
        }).filter(Boolean))];
        deviceCountLabel = ` · ${names.length || members.length} 台设备（右键可切换）`;
        const chip = document.createElement('span');
        chip.className = 'device-chip device-chip-multi';
        chip.dataset.hostIds = members.map(member => member.hostId || '').filter(Boolean).join(',');
        chip.title = '同一服务运行在 ' + (names.length ? names.join('、') : members.length + ' 台设备') + '（右键可切换设备）';
        const multiDot = document.createElement('span');
        multiDot.className = 'host-status-dot';
        multiDot.dataset.state = 'unknown';
        const chipIcon = document.createElement('i');
        chipIcon.className = 'ri-stack-line';
        chipIcon.setAttribute('aria-hidden', 'true');
        const chipText = document.createElement('span');
        chipText.className = 'device-chip-name';
        chipText.textContent = (names.length || members.length) + ' 台设备';
        chip.append(chipIcon, chipText, multiDot);
        content.append(chip);
        button.title = `${item.name}${deviceCountLabel}`;
    } else {
        // 单设备也要标出「服务在哪台机器上」：此前只有多设备合并才有徽章，
        // 端口服务/技能卡看起来像没有归属的孤立条目。
        const host = typeof getLinkHost === 'function' ? getLinkHost(item) : null;
        const hostName = (host && host.name) || item.device || '';
        if (hostName) {
            const chip = document.createElement('span');
            chip.className = 'device-chip';
            chip.dataset.device = hostName;
            if (host) chip.dataset.hostId = host.id;
            chip.title = host?.hostname && host.hostname !== hostName
                ? `${hostName}（主机名 ${host.hostname}）`
                : '服务运行在 ' + hostName;
            const dot = document.createElement('span');
            dot.className = 'host-status-dot';
            dot.dataset.state = 'unknown';
            const chipIcon = document.createElement('i');
            chipIcon.className = 'ri-computer-line';
            chipIcon.setAttribute('aria-hidden', 'true');
            const chipText = document.createElement('span');
            chipText.className = 'device-chip-name';
            chipText.textContent = hostName;
            chip.append(chipIcon, chipText, dot);
            content.append(chip);
        }
    }
    button.append(icon, content);
    if (kind === 'service') {
        // 端口服务（MySQL / SSH / Redis…）：没有网页地址，点击打开二级详情看监听与连接信息
        button.classList.add('service-resource');
        icon.classList.add('service-icon');
        icon.textContent = '';
        const glyph = document.createElement('i');
        glyph.className = window.ServiceMeta?.serviceIconFor?.(item) || 'ri-server-line';
        glyph.setAttribute('aria-hidden', 'true');
        icon.append(glyph);
        subtitle.textContent = window.ServiceMeta?.serviceSummary?.(item) || `${item.protocol || 'tcp'} : ${item.port}`;
        button.title = `${item.name} · ${subtitle.textContent}${deviceCountLabel}\n点击查看监听与连接信息`;
        button.setAttribute('aria-haspopup', 'dialog');
        button.addEventListener('click', () => openResourceDetails(item, button));
    } else if (['mcp', 'skill'].includes(getNavigationItemKind(item))) {
        button.setAttribute('aria-haspopup', 'dialog');
        button.addEventListener('click', () => openResourceDetails(item, button));
    } else {
        subtitle.textContent = '点击复制';
        button.addEventListener('click', async () => {
            const value = item.copyValue || item.remarks || item.name;
            try { await navigator.clipboard.writeText(value); window.showMessage?.('已复制'); }
            catch { window.prompt('复制内容', value); }
        });
    }
    li.append(button);
    return li;
}

document.addEventListener('DOMContentLoaded', () => {
    const drawer = document.getElementById('navigation-view');
    document.getElementById('open-navigation').addEventListener('click', () => {
        if (drawer.hidden) openNavigation();
        else closeNavigation();
    });
    // 编辑弹窗原本嵌在设置面板内，移到 body 末尾以避开父容器的 transform / overflow 裁切。
    // 分组弹窗已改为「分组」标签页内联管理，可能不存在；只追加真实存在的节点：
    // append(null) 会把 "null" 转成文本节点，导致页面底部凭空出现一个 null。
    const overlayNodes = ['link-modal', 'category-modal']
        .map(id => document.getElementById(id))
        .filter(Boolean);
    document.body.append(...overlayNodes);
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || drawer.hidden || event.isComposing) return;
        if (event.target?.id === 'navigation-search' && event.target.value) {
            event.preventDefault();
            event.target.value = '';
            event.target.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }
        if (!document.querySelector('.modal-overlay.show, #settings-container.show, .launcher-overlay.show,  .route-popover, #resource-detail-dialog[open], #network-environment-popover:not([hidden]), #position-dropdown:not([hidden])')) closeNavigation();
    });
    document.getElementById('navigation-search').addEventListener('input', event => {
        navigationQuery = event.target.value.trim().toLowerCase();
        renderLinksByCategory(links);
    });
    document.getElementById('network-mode').value = getSetting('networkMode', 'auto');
    document.getElementById('network-mode').addEventListener('change', event => {
        setSetting('networkMode', event.target.value);
        // 环境变化后重新选路，避免旧地址记忆把公司 LAN 带到家里。
        setSetting(LAST_USED_LINK_URLS_KEY, {});
        renderLinksByCategory(links);
        renderRecentLinks(links);
    });
    document.querySelector('.skip-link').addEventListener('click', event => {
        event.preventDefault();
        openNavigation();
        document.getElementById('navigation-search')?.focus({ preventScroll: true });
    });
});
