/* home-render.js — 首页渲染层（自 main.js 拆出，Phase 2）
 * 链接按分组渲染、视图标签栏、最近使用、卡片构建、多地址下拉。
 * 依赖 storage.js / links-data.js（全局函数调用时解析）。 */
// 分类图标:按名称关键词推断,未命中回退文件夹
const CATEGORY_ICON_RULES = [
  [/系统|管理|运维|监控/, 'ri-server-line'],
  [/媒体|电影|音乐|视频|影音/, 'ri-film-line'],
  [/下载|种子|bt/i, 'ri-download-cloud-2-line'],
  [/ai|智能|大模型|gpt|llm/i, 'ri-robot-2-line'],
  [/网络|路由|交换|设备/, 'ri-router-line'],
  [/云|cloud|存储|nas/i, 'ri-cloud-line'],
  [/自动|工作流|流程|workflow/i, 'ri-flow-chart'],
  [/常用|常用网站|收藏/, 'ri-star-smile-line'],
  [/开发|工具|编程|代码/, 'ri-code-s-slash-line'],
  [/文档|知识|笔记|wiki/i, 'ri-book-2-line'],
  [/面板|管理页|入口/, 'ri-dashboard-3-line'],
  [/测试/, 'ri-flask-line'],
];
function categoryIconFor(name) {
  const n = String(name || '');
  for (const [re, icon] of CATEGORY_ICON_RULES) {
    if (re.test(n)) return icon;
  }
  return 'ri-folder-2-line';
}

function renderRecentLinks(allLinks) {
    const container = document.getElementById('recent-links');
    if (!container) return;
    if (getSetting('showRecentLinks', true) === false) {
        container.hidden = true;
        return;
    }
    const recent = getRecentLinks();
    if (Object.keys(recent).length === 0) {
        container.hidden = true;
        container.innerHTML = '';
        return;
    }
    const byId = new Map(allLinks.map(l => [String(l.ID), l]));
    const items = Object.entries(recent)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([id]) => byId.get(id))
        .filter(link => link && link.enabled !== false);
    if (items.length === 0) {
        container.hidden = true;
        container.innerHTML = '';
        return;
    }
    container.hidden = false;
    container.innerHTML = items.map(link => {
        const firstUrl = getPreferredUrlInfo(link);
        const safeUrl = firstUrl?.address || '#';
        const name = escapeHTML(link.name || '未命名');
        // 与卡片一致：优先服务自身 Logo（同源代理），自定义图片次之。
        const recentSources = typeof buildLinkIconSources === 'function'
            ? buildLinkIconSources(link, safeUrl, { mode: 'service', isRemote: false })
            : [];
        const iconUrl = recentSources.length
            ? escapeHTML(recentSources[0].src)
            : (isSafeUrl(link.thumbnail) ? escapeHTML(sanitizeUrl(link.thumbnail, '', ['http:', 'https:'])) : '');
        const icon = iconUrl
            ? `<img class="recent-link-icon" src="${iconUrl}" alt="" loading="lazy" onerror="this.remove()">`
            : '';
        const openTarget = linkTargetAttr();
        const openRel = linkRelAttr();
        return `<a class="recent-link" href="${escapeHTML(safeUrl)}" target="${openTarget}"${openRel ? ` rel="${openRel}"` : ''} title="${name}" data-link-id="${link.ID}">${icon}<span>${name}</span></a>`;
    }).join('');

    // 拦截点击：记录最近使用并复用统一的打开逻辑
    container.querySelectorAll('.recent-link').forEach(el => {
        el.addEventListener('click', event => {
            const link = byId.get(String(el.getAttribute('data-link-id')));
            if (!link) return;
            const firstUrl = getPreferredUrlInfo(link);
            if (!firstUrl) return;
            event.preventDefault();
            openLinkUrl(link, firstUrl.address);
        });
    });
}

// 标签可能来自用户自定义名称：渲染前必须转义；测试夹具未加载数据层时用本地兜底
function escapeViewTabLabel(value) {
    if (typeof escapeHTML === 'function') return escapeHTML(value);
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
}

// 统一入口类型筛选，分组在设置中管理；标签本身也支持显隐/排序/自定义嵌入视图。
// 每个标签带数量；「默认线路」旁显示设备数，不再单独占一整行统计条。
function renderViewTabs(overview) {
    const tabs = document.getElementById('view-tabs');
    if (!tabs) return;
    if (overview === undefined && typeof window.countNavigationOverview === 'function' && typeof getNavigationItems === 'function') {
        overview = window.countNavigationOverview(getNavigationItems(), getNavigationItemKind);
    }
    const fallback = [['', '全部'], ['site', '网站与服务'], ['service', '端口服务'], ['ai', 'AI'], ['mcp', 'MCP'], ['skill', 'Skills']]
        .map(([kind, label]) => ({ id: kind || 'all', kind, label, visible: true }));
    const items = typeof window.getVisibleViewTabItems === 'function'
        ? window.getVisibleViewTabItems()
        : fallback;
    tabs.hidden = false;
    const activeId = typeof window.getActiveViewTabId === 'function' ? window.getActiveViewTabId() : (navigationKind || 'all');
    const countFor = item => {
        if (!overview) return 0;
        if (item.id === 'all') return overview.total;
        // AI 标签同时包含服务与模型
        if (item.kind === 'ai') return (overview.counts.ai || 0) + (overview.counts.model || 0);
        return overview.counts[item.kind] || 0;
    };
    const devices = document.getElementById('navigation-devices');
    if (devices) {
        devices.hidden = !overview?.hostCount;
        devices.textContent = overview?.hostCount ? overview.hostCount + ' 台设备' : '';
    }
    const active = document.activeElement;
    const focusId = active?.dataset?.viewId;
    const html = items.map(item => {
        const count = countFor(item);
        const badge = count ? `<span class="view-tab-count">${count}</span>` : '';
        const label = escapeViewTabLabel(item.label);
        const pressed = item.id === activeId;
        return `<button type="button" class="view-tab${pressed ? ' active' : ''}" data-view-id="${escapeViewTabLabel(item.id)}" data-kind="${escapeViewTabLabel(item.kind)}" aria-pressed="${pressed}" aria-controls="link-container">${label}${badge}</button>`;
    }).join('');
    // 搜索、延迟刷新等不会改变标签时，保留焦点和横向滚动位置。
    if (tabs.innerHTML === html) return;
    const scroll = tabs.scrollLeft;
    tabs.innerHTML = html;
    const buttons = [...tabs.querySelectorAll('button')];
    buttons.forEach((button, index) => {
        button.addEventListener('click', () => {
            if (typeof window.activateViewTab === 'function') {
                window.activateViewTab(button.dataset.viewId);
                return;
            }
            navigationKind = button.dataset.kind;
            renderLinksByCategory(links);
        });
        button.addEventListener('keydown', event => {
            const offset = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
            if (!offset || event.altKey || event.metaKey || event.ctrlKey) return;
            event.preventDefault();
            buttons[(index + offset + buttons.length) % buttons.length].focus();
        });
    });
    tabs.scrollLeft = scroll || 0;
    const focused = buttons.find(button => button.dataset.viewId === focusId);
    if (focused) focused.focus({ preventScroll: true });
    const selected = buttons.find(button => button.getAttribute('aria-pressed') === 'true');
    if (selected && tabs.scrollWidth > tabs.clientWidth) {
        const x = selected.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
        if (x < 0 || x + selected.offsetWidth > tabs.clientWidth) {
            tabs.scrollLeft += x - (tabs.clientWidth - selected.offsetWidth) / 2;
        }
    }
}

let currentViewType = '';

// ================= 快捷方式分组 =================
const NAV_COLLAPSED_KEY = 'navCollapsedCategories';

function getNavCollapsedCategories() {
    const saved = getSetting(NAV_COLLAPSED_KEY, []);
    return new Set(Array.isArray(saved) ? saved.map(String) : []);
}

function saveNavCollapsedCategories(set) {
    setSetting(NAV_COLLAPSED_KEY, [...set]);
}

// 按 category 归组；空分类名统一落到「未分类」
function groupNavigationItems(items) {
    const groups = new Map();
    for (const item of items) {
        const name = String(item.category || '').trim() || '未分类';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(item);
    }
    return groups;
}

// 分组排序：名称 / 链接数量 / 手动序（customCategoryOrder，由设置页的上下移动维护）
function sortNavGroups(groups) {
    const mode = getSetting('groupSortMode', 'name');
    const entries = [...groups.entries()];
    if (mode === 'count') {
        return entries.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'zh-CN'));
    }
    if (mode === 'custom') {
        const order = getSetting('customCategoryOrder', []);
        const rank = new Map((Array.isArray(order) ? order : []).map((name, index) => [String(name), index]));
        return entries.sort((a, b) => (rank.get(a[0]) ?? 1e9) - (rank.get(b[0]) ?? 1e9) || a[0].localeCompare(b[0], 'zh-CN'));
    }
    return entries.sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));
}

// 组内排序：customTileOrder[分类] 优先，其余按名称（中文拼音）
function sortNavCategoryItems(category, items) {
    const tileOrder = getSetting('customTileOrder', {}) || {};
    const order = Array.isArray(tileOrder[category]) ? tileOrder[category] : null;
    const list = [...items];
    if (order) {
        const rank = new Map(order.map((id, index) => [String(id), index]));
        return list.sort((a, b) => (rank.get(String(a.ID)) ?? 1e9) - (rank.get(String(b.ID)) ?? 1e9));
    }
    return list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
}

// 分类图标：自定义 ri- 图标优先，其余按名称自动推断
function navCategoryIconClass(name) {
    const custom = (getCustomCategoryIcons && getCustomCategoryIcons()[name]) || '';
    if (typeof custom === 'string' && /^ri-[A-Za-z0-9-]+$/.test(custom)) return custom;
    return categoryIconFor(name);
}

function createNavCategorySection(category, items, options) {
    const section = document.createElement('section');
    section.className = 'nav-category' + (options.collapsed ? ' is-collapsed' : '');
    section.dataset.category = category;

    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'nav-category-header';
    header.setAttribute('aria-expanded', String(!options.collapsed));
    if (!options.allowToggle) {
        header.disabled = true;
        header.title = '搜索时自动展开全部分组';
    }

    const icon = document.createElement('i');
    icon.className = 'nav-category-icon ' + navCategoryIconClass(category);
    icon.setAttribute('aria-hidden', 'true');
    const iconify = String(getCustomCategoryIcons()[category] || '').match(/^iconify:([a-z0-9-]+):([a-z0-9-]+)$/i);
    if (iconify) {
        const image = document.createElement('img');
        image.width = image.height = 18;
        image.alt = '';
        image.addEventListener('load', () => { icon.className = 'nav-category-icon'; icon.append(image); });
        image.src = 'https://api.iconify.design/' + iconify[1] + '/' + iconify[2] + '.svg?height=20';
    }
    const title = document.createElement('span');
    title.className = 'nav-category-title';
    title.textContent = category;
    const count = document.createElement('span');
    count.className = 'nav-category-count';
    count.textContent = String(items.length);
    count.title = items.length + ' 个入口';
    const chevron = document.createElement('i');
    chevron.className = 'nav-category-toggle ri-arrow-down-s-line';
    chevron.setAttribute('aria-hidden', 'true');
    header.append(icon, title, count, chevron);

    header.addEventListener('click', () => {
        if (!options.allowToggle) return;
        const collapsedNow = section.classList.toggle('is-collapsed');
        header.setAttribute('aria-expanded', String(!collapsedNow));
        const set = getNavCollapsedCategories();
        if (collapsedNow) set.add(category);
        else set.delete(category);
        saveNavCollapsedCategories(set);
    });

    const list = document.createElement('ul');
    list.className = 'link-list navigation-grid';
    for (const item of sortNavCategoryItems(category, items)) {
        list.append(getSafeLinkUrls(item).length ? createHomeLinkElement(item) : createCatalogTile(item));
    }

    section.append(header, list);
    return section;
}

function renderLinksByCategory(allLinks) {
    const container = document.getElementById('link-container');
    if (!container) return;
    closeRoutePopover(false);
    const all = getNavigationItems();
    const overview = typeof window.countNavigationOverview === 'function'
        ? window.countNavigationOverview(all, getNavigationItemKind)
        : null;
    const terms = navigationQuery.split(/\s+/).filter(Boolean);
    const filtered = all.filter(item => {
        const kind = getNavigationItemKind(item);
        if (navigationKind && kind !== navigationKind && !(navigationKind === 'ai' && kind === 'model')) return false;
        if (!terms.length) return true;
        const text = getLinkSearchText(item);
        return terms.every(term => text.includes(term));
    });
    // 展示层合并：同一服务跑在多台设备上只出一张卡片（数据层仍是多条，右键可切换设备）
    const merged = typeof window.mergeDeviceItems === 'function'
        ? window.mergeDeviceItems(filtered, getSetting('mergeDeviceItems', true) !== false)
        : filtered;
    renderViewTabs(overview);

    // 分组显示（默认）：按分类出标题 + 折叠；关掉后退回单一网格
    const grouped = getSetting('shortcutGrouping', 'grouped') !== 'flat';
    if (grouped) {
        // 搜索时强制展开，避免命中项藏在折叠分组里
        const searching = Boolean(navigationQuery.trim());
        const collapsed = getNavCollapsedCategories();
        const fragment = document.createDocumentFragment();
        for (const [category, items] of sortNavGroups(groupNavigationItems(merged))) {
            fragment.append(createNavCategorySection(category, items, {
                collapsed: !searching && collapsed.has(category),
                allowToggle: !searching
            }));
        }
        container.replaceChildren(fragment);
    } else {
        const list = document.createElement('ul');
        list.className = 'link-list navigation-grid';
        merged.forEach(item => {
            list.append(getSafeLinkUrls(item).length ? createHomeLinkElement(item) : createCatalogTile(item));
        });
        container.replaceChildren(list);
    }

    if (getSetting('showThumbnails', true) === false) {
        container.querySelectorAll('.link-card-thumbnail').forEach(thumbnail => { thumbnail.style.display = 'none'; });
    }
    if (!merged.length) {
        const empty = document.createElement('div');
        empty.className = 'home-empty';
        const icon = document.createElement('i');
        icon.className = terms.length ? 'ri-search-line' : 'ri-apps-2-line';
        icon.setAttribute('aria-hidden', 'true');
        const label = document.createElement('strong');
        label.textContent = terms.length ? '没有找到匹配的快捷方式' : all.length ? '此类型暂无快捷方式' : '还没有快捷方式';
        const action = document.createElement('button');
        action.type = 'button';
        action.textContent = terms.length ? '清除搜索' : all.length ? '查看全部' : '打开设置';
        action.addEventListener('click', () => {
            if (terms.length) {
                const field = document.getElementById('navigation-search');
                field.value = '';
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.focus({ preventScroll: true });
            } else if (all.length) {
                window.activateViewTab('all');
            } else document.getElementById('open-settings')?.click();
        });
        empty.append(icon, label, action);
        container.append(empty);
    }
    applyHomeCategoryDisplayMode();
    refreshLinkStatusDots();
    watchDescriptionScroll(container);
}

// 描述文字是否真的放不下，只有在面板可见、布局稳定后才测得准：
// 首次悬停到某张卡片时判定一次并打标，之后由 CSS 接管滚动动画。
function watchDescriptionScroll(container) {
    if (!container || container.dataset.descWatch === '1') return;
    container.dataset.descWatch = '1';
    container.addEventListener('mouseover', event => {
        const desc = event.target?.closest?.('.link-card-desc');
        if (!desc || desc.dataset.scrollChecked === '1') return;
        desc.dataset.scrollChecked = '1';
        if (desc.scrollHeight > desc.clientHeight + 2) desc.classList.add('is-scrollable');
    });
}

// 每个状态点绑定自己的 URL，检测结果同步到气泡、延迟徽标与默认地址菜单。
// 探测结果是一批一批回来的：合并到下一帧统一刷新，
// 避免每回来一个地址就全量扫一遍 DOM（一轮几十次 → 一次）。
let linkStatusRefreshScheduled = false;
function scheduleRefreshLinkStatusDots() {
    if (linkStatusRefreshScheduled) return;
    linkStatusRefreshScheduled = true;
    window.requestAnimationFrame(() => {
        linkStatusRefreshScheduled = false;
        refreshLinkStatusDots();
    });
}
window.scheduleRefreshLinkStatusDots = scheduleRefreshLinkStatusDots;

function refreshLinkStatusDots() {
    // 设备徽章的在线状态和线路点是同一次探测结果，一起刷新
    window.refreshHostStatusBadges?.();
    document.querySelectorAll('.url-state[data-probe-url]').forEach(dot => {
        const status = getUrlProbeState(dot.dataset.probeUrl);
        dot.dataset.state = status.state;
        dot.title = status.text;
        const text = dot.parentElement.querySelector('.route-status-text');
        if (text) text.textContent = status.text;
        const chip = dot.closest('.route-chip');
        if (chip) {
            const label = chip.dataset.routeLabel;
            const suffix = chip.classList.contains('is-default') ? '，默认访问' : '';
            chip.title = `${label} · ${status.text}\n${chip.href}`;
            chip.setAttribute('aria-label', `${chip.dataset.linkName}，${label}，${status.text}${suffix}，点击打开`);
            const ms = chip.querySelector('.route-chip-ms');
            if (ms) ms.textContent = Number.isFinite(status.ms) && status.ms > 0 ? Math.round(status.ms) + 'ms' : '';
        }
    });
}

// 更新现有卡片的默认线路，保留当前焦点和已打开的地址菜单。
function refreshAutomaticRoutes() {
    const entries = new Map(getNavigationItems().map(item => [String(item.ID), item]));
    document.querySelectorAll('.navigation-grid .shortcut-item[data-link-id]').forEach(card => {
        const link = entries.get(card.dataset.linkId);
        if (!link) return;
        const preferred = getPreferredUrlInfo(link);
        const main = card.querySelector('.link-card');
        main.href = preferred.address;
        const openButton = main.querySelector('.link-card-open');
        if (openButton) openButton.title = '打开服务地址：' + preferred.address;
        main.title = [link.remarks, link.name, preferred.address].filter(Boolean).join('\n');
        if (!['mcp', 'skill'].includes(getNavigationItemKind(link))) {
            main.setAttribute('aria-label', `${link.name}，默认访问 ${getRouteChipLabel(preferred, getSafeLinkUrls(link))}`);
        }
        card.querySelectorAll('.route-chip').forEach(chip => {
            const selected = chip.getAttribute('href') === preferred.address;
            chip.classList.toggle('is-default', selected);
            const star = chip.querySelector('.ri-star-fill');
            if (!selected) star?.remove();
            else if (!star && getSafeLinkUrls(link).length > 1) {
                const icon = document.createElement('i');
                icon.className = 'ri-star-fill';
                icon.setAttribute('aria-hidden', 'true');
                chip.append(icon);
            }
        });
        // 探测结果落地后重排竖栏：延迟最低的线路始终在最上面
        const rail = card.querySelector('.route-scroll');
        if (rail) {
            const railUrls = getSafeLinkUrls(link);
            const ordered = sortRouteUrlsByLatency(railUrls, address => getCachedStatusForUrl(address));
            const byAddress = new Map(Array.from(rail.querySelectorAll('.route-chip')).map(chip => [chip.dataset.address, chip]));
            ordered.forEach(url => {
                const chip = byAddress.get(url.address);
                if (chip) rail.append(chip);
            });
        }
    });
    refreshLinkStatusDots();
}

function createUrlStatusIndicator(address) {
    const dot = document.createElement('span');
    dot.className = 'url-state';
    dot.dataset.probeUrl = address;
    dot.setAttribute('aria-hidden', 'true');
    return dot;
}

// 地址自带的简短名称（本地 / 局域网 / Tailscale…）直接作为按钮文字：
// 「本地」就是「本地」，不再拼成「局域网 · 本地」「局域网 · 局域网」这种重复又占宽的组合。
const PLAIN_ROUTE_LABELS = new Set([
    '本地', '本地网络', '本地回环', '回环', '局域网', '公网', '内网穿透', 'Tailscale',
    'localhost', 'loopback', 'LAN', 'WAN'
]);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
function isLoopbackAddress(host) {
    const value = String(host || '').toLowerCase();
    return LOOPBACK_HOSTS.has(value) || value.startsWith('127.');
}
function getRouteChipLabel(url, safeUrls) {
    const type = getUrlChoiceMeta(url).type;
    const parsed = new URL(url.address, window.location.href);
    const protocol = parsed.protocol;
    const host = parsed.hostname;
    const label = String(url.label || '').trim();
    if (window.isClientLoopback?.(url.address)) return '仅本机';
    if (PLAIN_ROUTE_LABELS.has(label)) return label;
    const tunnelName = isTunnelHost(host) || /tailscale/i.test(label) ? 'Tailscale' : '内网穿透';
    const name = { 'file:': '本地文件', 'mailto:': '邮件', 'tel:': '电话', 'ftp:': 'FTP' }[protocol]
        || (isLoopbackAddress(host) ? '本地' : { local: '局域网', tunnel: tunnelName, remote: '公网' }[type]);
    const peers = safeUrls.filter(item => getUrlChoiceMeta(item).type === type);
    return peers.length > 1 ? `${name} · ${label || peers.indexOf(url) + 1}` : name;
}

// 链路竖栏排序：测到延迟的线路按延迟升序（最低在最上面），
// 在线但没测到延迟的次之，不可达的垫底；同级别保持原有配置顺序（稳定排序）。
function sortRouteUrlsByLatency(urls, statusLookup) {
    const info = url => {
        if (window.isClientLoopback?.(url.address)) return { group: 3, ms: Number.POSITIVE_INFINITY };
        const status = statusLookup(url.address) || {};
        if (status.online === false) return { group: 2, ms: Number.POSITIVE_INFINITY };
        if (Number.isFinite(status.ms) && status.ms > 0) return { group: 0, ms: status.ms };
        return { group: 1, ms: Number.POSITIVE_INFINITY };
    };
    return Array.from(urls)
        .map((url, index) => Object.assign({ url, index }, info(url)))
        .sort((a, b) => a.group - b.group || a.ms - b.ms || a.index - b.index)
        .map(entry => entry.url);
}

function createHomeLinkElement(link, preferredType = '') {
    const listItem = document.createElement('li');
    listItem.className = 'shortcut-item';
    listItem.draggable = true;
    listItem.dataset.linkId = link.ID;
    const safeUrls = getSafeLinkUrls(link);
    let preferredUrlInfo = getPreferredUrlInfo(link, safeUrls, preferredType);
    const preferredMeta = getUrlChoiceMeta(preferredUrlInfo);
    const shell = document.createElement('div');
    shell.className = 'shortcut-card';
    const linkCard = document.createElement('a');
    linkCard.href = preferredUrlInfo.address;
    linkCard.className = 'link-card';
    linkCard.dataset.linkId = link.ID;
    linkCard.setAttribute('aria-label', `${link.name}，默认访问 ${getRouteChipLabel(preferredUrlInfo, safeUrls)}`);
    linkCard.title = [link.remarks, link.description, link.name, preferredUrlInfo.address].filter(Boolean).join('\n');
    // 多设备合并：把成员 ID 存在卡片上，右键菜单据此列出各设备的打开入口
    if (Array.isArray(link.members) && link.members.length > 1) {
        linkCard.dataset.memberIds = link.members.map(member => member.ID).join(',');
    }
    // 图标列只负责 Logo，始终在主体中垂直居中。
    const thumbCol = document.createElement('div');
    thumbCol.className = 'thumb-col';
    const thumbnail = document.createElement('div');
    thumbnail.className = 'link-card-thumbnail';
    // 图片加载期间显示本地占位图；图片不可用时仍可识别。
    thumbnail.classList.add('placeholder', 'letter');
    paintLinkFallback(thumbnail, link);

    // 图标候选链：自定义图片 → 服务自身 Logo（/api/favicon 同源代理）→ 在线截图/favicon → 本地图标。
    // 内网与 Tailscale 服务也能显示它自己的 logo，不再依赖第三方服务能否访问内网。
    const iconSources = typeof buildLinkIconSources === 'function'
        ? buildLinkIconSources(link, preferredUrlInfo.address, {
            mode: getSetting('linkIconMode', 'auto'),
            faviconProvider: getSetting('faviconProvider', 'google'),
            isRemote: preferredMeta.type === 'remote',
            cacheBust: typeof getLinkIconCacheBust === 'function' ? getLinkIconCacheBust() : 0
        })
        : [];
    if (iconSources.length) {
        const img = document.createElement('img');
        img.className = 'link-card-favicon';
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.width = 48;
        img.height = 48;
        let iconIndex = 0;
        const tryNextIcon = () => {
            if (iconIndex >= iconSources.length) {
                img.remove();
                return;
            }
            const candidate = iconSources[iconIndex++];
            img.dataset.iconKind = candidate.kind;
            img.src = candidate.src;
        };
        img.addEventListener('load', () => thumbnail.classList.add('has-icon'));
        img.addEventListener('error', tryNextIcon);
        thumbnail.appendChild(img);
        tryNextIcon();
    }


    const content = document.createElement('div');
    content.className = 'link-card-content';
    const title = document.createElement('div');
    title.className = 'link-card-title';
    title.textContent = link.name || '未命名';
    content.append(title);
    // 一句话说明：卡片高度固定，放不下的文字由底部渐隐提示、悬停时缓慢滚动展示
    if (link.description) {
        const description = document.createElement('p');
        description.className = 'link-card-desc';
        const descText = document.createElement('span');
        descText.className = 'desc-text';
        descText.textContent = link.description;
        description.append(descText);
        description.title = link.description;
        content.append(description);
    }
    thumbCol.append(thumbnail);
    linkCard.append(thumbCol, content);

    // AI 服务 / MCP 的卡片点击是「看详情」，必须再给一个明确的「打开服务」按钮，
    // 否则用户只看到一张卡，根本不知道从哪里打开它。
    const openKind = getNavigationItemKind(link);
    if (['ai', 'mcp'].includes(openKind) && !String(link.model || '').trim() && safeUrls.length) {
        const openTarget = getPreferredUrlInfo(link, safeUrls);
        if (openTarget && openTarget.address && openTarget.address !== '#') {
            const openButton = document.createElement('button');
            openButton.type = 'button';
            openButton.className = 'link-card-open';
            openButton.dataset.noOpen = '1';
            const openArrow = document.createElement('i');
            openArrow.className = 'ri-arrow-right-up-line';
            openArrow.setAttribute('aria-hidden', 'true');
            const openLabel = document.createElement('span');
            openLabel.textContent = '打开';
            // 图标在前、文字在后：平时只露图标不占地方，悬停时向左展开「打开」
            openButton.append(openArrow, openLabel);
            openButton.title = '打开服务地址：' + openTarget.address;
            openButton.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                openLinkUrl(link, getPreferredUrlInfo(link).address);
            });
            linkCard.append(openButton);
        }
    }

    function openPreferredUrl(event) {
        // 卡片内的任何控件（按钮、菜单热区）都不应该顺带触发「打开地址」
        if (event.target.closest?.('button, [role="button"], [data-no-open]')) return;
        preferredUrlInfo = getPreferredUrlInfo(link, safeUrls, preferredType);
        // MCP / Skills / AI / 模型条目：点卡片本体直接进详情（右侧线路按钮才是打开地址的入口）。
        // 之前 AI 服务点卡片是直接跳地址，想看模型看板只能去找角落的小按钮，非常别扭。
        const entryKind = getNavigationItemKind(link);
        const isModelEntry = Boolean(String(link.model || '').trim());
        if (['mcp', 'skill', 'ai'].includes(entryKind) || isModelEntry) {
            event.preventDefault();
            openResourceDetails(link, linkCard);
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        if (event.shiftKey) {
            const opened = window.open(preferredUrlInfo.address, '_blank', 'noopener,width=1100,height=780');
            if (opened) recordRecentLink(link);
            return;
        }
        openLinkUrl(link, preferredUrlInfo.address);
    }
    linkCard.addEventListener('click', openPreferredUrl);
    if (['mcp', 'skill', 'ai'].includes(getNavigationItemKind(link)) || String(link.model || '').trim()) {
        const entryKind = getNavigationItemKind(link);
        linkCard.setAttribute('aria-haspopup', 'dialog');
        linkCard.setAttribute('aria-label', `${link.name}，点击查看${link.model ? '模型调用方式' : entryKind === 'mcp' ? '连接与工具' : entryKind === 'ai' ? '模型与接入配置' : '使用指南与能力'}；右上角「打开」按钮直接打开服务`);
    }
    linkCard.addEventListener('keydown', event => {
        if (event.key === ' ') openPreferredUrl(event);
    });
    shell.append(linkCard);

    const routes = document.createElement('div');
    // 空线路栏用 class 隐藏：:has() 在旧 Safari 里整条规则失效，会留下一条空白竖栏
    routes.className = 'route-chips' + (safeUrls.length ? '' : ' is-empty');
    const routeScroll = document.createElement('div');
    routeScroll.className = 'route-scroll';
    routeScroll.setAttribute('aria-label', `${link.name} 的访问地址`);

    // 线路菜单相对整张卡片定位，独立于链接的点击区。
    if (safeUrls.length) {
        shell.classList.add('has-route-options');
        const options = document.createElement('button');
        options.type = 'button';
        options.className = 'route-settings-button';
        options.dataset.linkId = link.ID;
        options.title = '默认访问与状态';
        options.setAttribute('aria-label', `${link.name} 的默认访问地址`);
        options.setAttribute('aria-expanded', 'false');
        options.setAttribute('aria-controls', 'route-popover');
        options.innerHTML = '<i class="ri-more-line" aria-hidden="true"></i>';
        options.addEventListener('pointerdown', event => event.stopPropagation());
        options.addEventListener('click', event => {
            event.stopPropagation();
            openRoutePopover(link, options);
        });
        // 右键也走同一个菜单，避免弹出浏览器原生菜单
        options.addEventListener('contextmenu', event => {
            event.preventDefault();
            event.stopPropagation();
            openRoutePopover(link, options);
        });
        shell.prepend(options);
    }

    // AI 入口：主体右上角的「模型看板」按钮（点击卡片本体仍打开聊天界面）
    if (getNavigationItemKind(link) === 'ai') {
        const board = document.createElement('button');
        board.type = 'button';
        board.className = 'ai-board-button';
        board.title = '模型看板';
        board.setAttribute('aria-label', `${link.name}，查看模型看板`);
        board.setAttribute('aria-haspopup', 'dialog');
        board.innerHTML = '<i class="ri-cpu-line" aria-hidden="true"></i>';
        board.addEventListener('click', event => {
            event.stopPropagation();
            openResourceDetails(link, board);
        });
        linkCard.append(board);
        // 轻量探测模型数量（浏览器直连 + 60s 缓存），命中后显示徽标
        if (typeof probeAiModelCount === 'function') {
            probeAiModelCount(link).then(count => {
                if (!count || !board.isConnected) return;
                board.title = `模型看板 · ${count} 个模型`;
                const badge = document.createElement('span');
                badge.className = 'ai-board-count';
                badge.textContent = String(count);
                board.append(badge);
            });
        }
    }

    // 链路竖栏：延迟最低的线路排最上面（探测数据回来后由 refreshAutomaticRoutes 重排）
    const orderedUrls = sortRouteUrlsByLatency(safeUrls, address => getCachedStatusForUrl(address));
    orderedUrls.forEach(url => {
        const chip = document.createElement('a');
        chip.className = 'route-chip route-' + getUrlChoiceMeta(url).type;
        chip.href = url.address;
        chip.target = linkTargetAttr();
        if (chip.target === '_blank') chip.rel = 'noopener noreferrer';
        chip.dataset.routeLabel = getRouteChipLabel(url, safeUrls);
        // 标签固定单行（放不下省略号），完整含义放进 title 悬停可看
        chip.title = chip.dataset.routeLabel;
        chip.dataset.linkName = link.name;
        chip.dataset.address = url.address;
        const isDefault = url.address === preferredUrlInfo.address;
        chip.classList.toggle('is-default', isDefault);
        const text = document.createElement('span');
        text.className = 'route-chip-label';
        text.textContent = chip.dataset.routeLabel;
        const ms = document.createElement('small');
        ms.className = 'route-chip-ms';
        const cached = getCachedStatusForUrl(url.address);
        if (cached && Number.isFinite(cached.ms) && cached.ms > 0 && cached.online !== false) {
            ms.textContent = Math.round(cached.ms) + 'ms';
        }
        chip.append(createUrlStatusIndicator(url.address), text, ms);
        if (isDefault && safeUrls.length > 1) {
            const star = document.createElement('i');
            star.className = 'ri-star-fill';
            star.setAttribute('aria-hidden', 'true');
            chip.append(star);
        }
        chip.addEventListener('click', () => {
            recordRecentLink(link);
            recordVisitCount(link.ID);
        });
        routeScroll.append(chip);
    });
    routes.append(routeScroll);
    // 主机标识和标题、说明共用文本列。
    // 显示主机表里的名称（可改），悬浮提示里带上自动登记的主机名。
    // 多设备合并时显示「N 台设备」，悬浮列出设备名，右键可切换设备打开。
    const members = Array.isArray(link.members) && link.members.length > 1 ? link.members : null;
    const host = getLinkHost(link);
    const hostName = host ? host.name : (link.device || '');
    if (members) {
        const names = [...new Set(members.map(member => {
            const memberHost = getLinkHost(member);
            return (memberHost ? memberHost.name : member.device) || '';
        }).filter(Boolean))];
        const device = document.createElement('span');
        device.className = 'device-chip device-chip-multi';
        // 成员 hostId：徽章状态点和悬停列表都按设备维度取在线状态
        device.dataset.hostIds = members.map(member => member.hostId || '').filter(Boolean).join(',');
        device.title = '同一服务运行在 ' + (names.length ? names.join('、') : members.length + ' 台设备') + '（右键可切换设备）';
        const multiDot = document.createElement('span');
        multiDot.className = 'host-status-dot';
        multiDot.dataset.state = 'unknown';
        const icon = document.createElement('i');
        icon.className = 'ri-stack-line';
        icon.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'device-chip-name';
        name.textContent = (names.length || members.length) + ' 台设备';
        device.append(icon, name, multiDot);
        content.append(device);
    } else if (hostName) {
        const device = document.createElement('span');
        device.className = 'device-chip';
        device.dataset.device = hostName;
        if (host) device.dataset.hostId = host.id;
        device.title = host?.hostname && host.hostname !== hostName
            ? `${hostName}（主机名 ${host.hostname}）`
            : '服务运行在 ' + hostName;
        const dot = document.createElement('span');
        dot.className = 'host-status-dot';
        dot.dataset.state = 'unknown';
        const icon = document.createElement('i');
        icon.className = 'ri-computer-line';
        icon.setAttribute('aria-hidden', 'true');
        const name = document.createElement('span');
        name.className = 'device-chip-name';
        name.textContent = hostName;
        device.append(icon, name, dot);
        content.append(device);
    }
    shell.append(routes);
    listItem.append(shell);
    return listItem;
}

let routePopover = null;
let routePopoverAnchor = null;

function closeRoutePopover(restoreFocus = true) {
    const anchor = routePopoverAnchor;
    routePopover?.remove();
    routePopover = null;
    routePopoverAnchor = null;
    anchor?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
}

function openRoutePopover(link, anchor) {
    if (routePopoverAnchor === anchor) {
        closeRoutePopover();
        return;
    }
    closeRoutePopover(false);
    const safeUrls = getSafeLinkUrls(link);
    const pinned = getPinnedLinkUrl(link, safeUrls);
    routePopoverAnchor = anchor;
    routePopover = document.createElement('section');
    routePopover.id = 'route-popover';
    routePopover.className = 'route-popover';
    routePopover.setAttribute('role', 'dialog');
    routePopover.setAttribute('aria-label', `${link.name} 的默认访问地址`);
    const heading = document.createElement('header');
    heading.className = 'route-popover-heading';
    const headingText = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = '默认访问';
    const context = document.createElement('small');
    context.textContent = `${link.name} · 当前设备`;
    headingText.append(title, context);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-button';
    close.setAttribute('aria-label', '关闭默认地址菜单');
    close.innerHTML = '<i class="ri-close-line" aria-hidden="true"></i>';
    close.addEventListener('click', () => closeRoutePopover());
    heading.append(headingText, close);
    const choices = document.createElement('div');
    choices.className = 'route-default-choices';
    choices.setAttribute('role', 'radiogroup');
    choices.setAttribute('aria-label', '默认访问地址');

    function addChoice(url) {
        const selected = url ? pinned === url.address : !pinned;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'route-default-choice';
        button.dataset.defaultUrl = url?.address || '';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-checked', String(selected));
        const info = document.createElement('div');
        info.className = 'route-choice-info';
        const name = document.createElement('span');
        const routeLabel = url ? getRouteChipLabel(url, safeUrls) : '';
        name.textContent = url ? routeLabel + (url.label && !routeLabel.includes(url.label) ? ' · ' + url.label : '') : '跟随全局线路';
        const address = document.createElement('small');
        address.textContent = url?.address || ({ auto: '自动选择', local: '局域网优先', tunnel: '内网穿透优先', remote: '公网优先' }[getSetting('networkMode', 'auto')]);
        const titleRow = document.createElement('div');
        titleRow.className = 'route-choice-top';
        titleRow.append(name);
        info.append(titleRow, address);
        const check = document.createElement('i');
        check.className = selected ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line';
        check.setAttribute('aria-hidden', 'true');
        button.append(info, check);
        if (url) {
            const status = document.createElement('div');
            status.className = 'route-choice-status';
            const text = document.createElement('span');
            text.className = 'route-status-text';
            status.append(createUrlStatusIndicator(url.address), text);
            titleRow.append(status);
        }
        button.addEventListener('click', () => {
            setDefaultLinkUrl(link, url?.address || '');
            closeRoutePopover(false);
            renderLinksByCategory(links);
            renderRecentLinks(links);
            [...document.querySelectorAll('.route-settings-button')].find(button => button.dataset.linkId === String(link.ID))?.focus({ preventScroll: true });
            window.showMessage?.(url ? '已设置此设备的默认地址' : '已跟随全局线路');
        });
        choices.append(button);
    }
    addChoice(null);
    safeUrls.forEach(addChoice);
    choices.addEventListener('keydown', event => {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...choices.querySelectorAll('button')];
        const index = buttons.indexOf(document.activeElement);
        const next = (index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length;
        buttons[next].focus();
    });
    const footer = document.createElement('footer');
    footer.className = 'route-popover-footer';
    const scope = document.createElement('span');
    scope.textContent = '从当前浏览器检测';
    const recheck = document.createElement('button');
    recheck.type = 'button';
    recheck.textContent = getProbeIntervalMs() ? '重新检测' : '探测已关闭';
    recheck.disabled = getProbeIntervalMs() === 0;
    recheck.addEventListener('click', async () => {
        recheck.disabled = true;
        recheck.textContent = '检测中';
        try { await probeLinkStatuses([link]); }
        finally {
            recheck.disabled = getProbeIntervalMs() === 0;
            recheck.textContent = getProbeIntervalMs() ? '重新检测' : '探测已关闭';
        }
    });
    footer.append(scope, recheck);
    routePopover.append(heading, choices, footer);
    document.body.append(routePopover);
    refreshLinkStatusDots();
    // 以卡片的左上角为锚点：菜单从卡片位置展开，而不是按按钮右边缘往左铺开
    // （350px 宽的菜单右对齐到 30px 的按钮上，会一路盖住卡片并溢到抽屉外）
    const card = anchor.closest('.shortcut-card') || anchor;
    const bounds = card.getBoundingClientRect();
    const popup = routePopover.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    let left = bounds.left;
    let top = bounds.top;
    // 视口收边：宁可略微偏移，也不让菜单跑出屏幕
    left = Math.max(12, Math.min(left, viewportWidth - popup.width - 12));
    top = Math.max(12, Math.min(top, viewportHeight - popup.height - 12));
    routePopover.style.left = left + 'px';
    routePopover.style.top = top + 'px';
    routePopover.dataset.anchor = 'card';
    anchor.setAttribute('aria-expanded', 'true');
    choices.querySelector('[aria-checked="true"]').focus({ preventScroll: true });
}

document.addEventListener('click', event => {
    if (routePopover && !routePopover.contains(event.target) && !routePopoverAnchor.contains(event.target)) closeRoutePopover(false);
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && routePopover) {
        event.preventDefault();
        closeRoutePopover();
    }
});
document.addEventListener('focusin', event => {
    if (routePopover && !routePopover.contains(event.target) && event.target !== routePopoverAnchor) closeRoutePopover(false);
});
window.addEventListener('resize', () => closeRoutePopover(false));
window.addEventListener('scroll', event => {
    if (routePopover && !routePopover.contains(event.target)) closeRoutePopover(false);
}, { capture: true, passive: true });

// ================================

// 展开分组内方向键在磁贴间导航(左右换位、上下换行、Enter 打开)
document.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

    const cards = [...document.querySelectorAll('.navigation-grid .link-card')];
    if (!cards.length) return;
    const current = document.activeElement?.classList?.contains('link-card')
        ? document.activeElement
        : null;

    // Enter:打开当前聚焦的磁贴
    if (event.key === 'Enter') {
        if (current) {
            event.preventDefault();
            current.click();
        }
        return;
    }

    if (!current) return;
    event.preventDefault();
    const grid = current.closest('.navigation-grid');
    const item = current.closest('li');
    const gap = Number.parseFloat(getComputedStyle(grid).columnGap) || 0;
    const columns = Math.max(1, Math.round((grid.clientWidth + gap) / (item.offsetWidth + gap)));
    const idx = cards.indexOf(current);
    let next = idx;
    if (event.key === 'Home') { next = 0; }
    if (event.key === 'End') { next = cards.length - 1; }
    if (event.key === 'ArrowRight') next = idx + 1;
    if (event.key === 'ArrowLeft') next = idx - 1;
    if (event.key === 'ArrowDown') next = idx + columns;
    if (event.key === 'ArrowUp') next = idx - columns;
    next = Math.max(0, Math.min(cards.length - 1, next));
    cards[next]?.focus();
});


// ============ 磁贴右键上下文菜单 ============
// 动作:复制地址 / 小窗打开 / 在设置中编辑;多地址链接列出每个地址直达
(() => {
    let menu = null;

    function ensureMenu() {
        if (menu) return menu;
        menu = document.createElement('div');
        menu.id = 'link-context-menu';
        menu.setAttribute('role', 'menu');
        menu.hidden = true;
        document.getElementById('navigation-view').appendChild(menu);
        // 点击其他位置/Escape 关闭
        document.addEventListener('click', (e) => {
            if (!menu.contains(e.target)) hide();
        });
        let ctxSelected = -1;
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { hide(); return; }
            if (menu.hidden || menu.querySelectorAll('.ctx-menu-item').length === 0) return;
            const items = [...menu.querySelectorAll('.ctx-menu-item')];
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                ctxSelected = (ctxSelected + 1) % items.length; // 循环
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                ctxSelected = (ctxSelected - 1 + items.length) % items.length; // 循环
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (ctxSelected >= 0 && items[ctxSelected]) items[ctxSelected].click();
                return;
            } else return;
            items.forEach((it, i) => it.classList.toggle('selected', i === ctxSelected));
            items[ctxSelected]?.scrollIntoView({ block: 'nearest' });
        });
        window.addEventListener('blur', hide);
        return menu;
    }

    function hide() {
        if (menu) {
            menu.hidden = true;
            menu.innerHTML = '';
        }
    }

    function item(label, icon, action) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ctx-menu-item';
        b.setAttribute('role', 'menuitem');
        b.innerHTML = '<i class="' + icon + '"></i>' + label;
        b.addEventListener('click', (e) => {
            e.stopPropagation();
            hide();
            action();
        });
        return b;
    }

    function separator() {
        const s = document.createElement('div');
        s.className = 'ctx-menu-sep';
        return s;
    }

    document.addEventListener('contextmenu', (e) => {
        const card = e.target.closest('.link-card');
        if (!card) return;
        e.preventDefault();
        const linkId = card.dataset.linkId;
        const link = getNavigationItems().find(item => String(item.ID) === linkId);
        if (!link) return;
        const safeUrls = getSafeLinkUrls(link);
        const preferred = getPreferredUrlInfo(link, safeUrls);
        const m = ensureMenu();
        m.innerHTML = '';
        // 合并卡片的成员：右键「查看详情」时一并带进去，详情里可切换设备
        const memberIds = String(card.dataset.memberIds || '').split(',').filter(Boolean);
        const members = memberIds.length > 1
            ? memberIds.map(id => getNavigationItems().find(entry => String(entry.ID) === id)).filter(Boolean)
            : [];
        const detailEntry = members.length > 1 ? { ...link, members } : link;
        const hasDetail = ['ai', 'mcp', 'skill', 'service'].includes(getNavigationItemKind(link)) || Boolean(String(link.model || '').trim());
        // 右键是最稳的详情入口：不用去找卡片角落的小按钮
        if (hasDetail) {
            m.appendChild(item('查看「' + (link.name || '未命名') + '」详情', 'ri-information-line', () => openResourceDetails(detailEntry, card)));
        }
        // 端口服务没有地址时 getPreferredUrlInfo 兜底返回 '#'，必须按 safeUrls 判断
        if (safeUrls.length && preferred.address && preferred.address !== '#') {
            m.appendChild(item('打开「' + (link.name || '未命名') + '」', 'ri-external-link-line', () => openLinkUrl(link, preferred.address)));
            m.appendChild(item('小窗打开', 'ri-picture-in-picture-line', () => {
                window.open(preferred.address, '_blank', 'noopener,width=1100,height=780');
                recordRecentLink(link);
                rememberLastUsedLinkUrl(link, preferred.address);
            }));
        } else if (!hasDetail) {
            // 没有地址也不是资源条目：保持原来的兜底行为
            m.appendChild(item('查看「' + (link.name || '未命名') + '」详情', 'ri-information-line', () => openResourceDetails(link, card)));
        }
        m.appendChild(item('复制名称', 'ri-text', () => {
            navigator.clipboard?.writeText(link.name || '')
                .then(() => window.showMessage?.('名称已复制', 'success'))
                .catch(() => window.showMessage?.('复制失败', 'error'));
        }));
        if (safeUrls.length && preferred.address && preferred.address !== '#') {
            m.appendChild(item('复制地址', 'ri-file-copy-line', () => {
                navigator.clipboard?.writeText(preferred.address)
                    .then(() => window.showMessage?.('地址已复制', 'success'))
                    .catch(() => window.showMessage?.('复制失败', 'error'));
            }));
        }
        if (safeUrls.length > 1) {
            m.appendChild(separator());
            safeUrls.forEach(u => {
                const meta = getUrlChoiceMeta(u);
                const label = { local: '内网', tunnel: '隧道', remote: '公网' }[meta.type] || '公网';
                m.appendChild(item('直达' + label + '：' + (u.label || u.address), meta.icon, () => openLinkUrl(link, u.address, { direct: true })));
            });
        }
        // 同一服务跑在多台设备：列出每台设备的入口，点哪台就开哪台
        if (members.length > 1) {
            m.appendChild(separator());
            members.forEach(member => {
                const memberHost = getLinkHost(member);
                const deviceName = (memberHost && memberHost.name) || member.device || member.hostId || '设备';
                const memberUrls = getSafeLinkUrls(member);
                const target = getPreferredUrlInfo(member, memberUrls);
                m.appendChild(item('在「' + deviceName + '」打开', 'ri-computer-line', () => {
                    if (memberUrls.length) openLinkUrl(member, target.address);
                    else openResourceDetails(member, card);
                }));
            });
        }
        m.appendChild(separator());
        m.appendChild(item('在设置中编辑', 'ri-edit-line', () => {
            closeNavigation();
            window.openSettingsPanel?.();
            setTimeout(() => window.openEditModal?.(link), 150);
        }));

        // 定位:光标处,防溢出
        m.hidden = false;
        const mw = m.offsetWidth || 220, mh = m.offsetHeight || 160;
        m.style.left = Math.min(e.clientX, window.innerWidth - mw - 8) + 'px';
        m.style.top = Math.min(e.clientY, window.innerHeight - mh - 8) + 'px';
    });
})();
