/* 设置中的统一入口管理、分组筛选与排序。 */
let settingsLinkCategory = "";
function getLinksFilterState() {
    return {
        searchTerm: document.getElementById('links-search')?.value.trim().toLowerCase() || '',
        category: settingsLinkCategory,
        kind: document.getElementById('links-kind-filter')?.value || '',
        status: document.getElementById('links-status-filter')?.value || ''
    };
}

function resetLinksFilters(query = '') {
    settingsLinkCategory = '';
    document.getElementById('links-search').value = query;
    document.getElementById('links-kind-filter').value = '';
    document.getElementById('links-status-filter').value = '';
}

function usesManagedAddress(link) {
    return Boolean(link && (link.kind === 'service' || (link.model && link.serviceId != null)));
}

// 首页按 priority 排序。只交换数组位置会导致保存后看上去没有移动。
function moveSettingsUrl(urls, index, offset) {
    const target = index + offset;
    if (!urls[index] || !urls[target]) return false;
    [urls[index], urls[target]] = [urls[target], urls[index]];
    urls.forEach((url, i) => { url.priority = i + 1; });
    return true;
}

function settingsLinkType(link) {
    if (link.model) return 'model';
    return getNavigationItemKind(link);
}

const settingsTypeNames = { site: '网站', service: '端口服务', ai: 'AI', model: 'AI 模型', mcp: 'MCP', skill: 'Skill' };

function getLinkSearchText(link) {
    const kind = settingsLinkType(link);
    return [
        link.name, link.category || '未分类', link.tag, kind, settingsTypeNames[kind],
        link.description, link.remarks, link.copyValue, link.model, link.protocol,
        link.port, link.service, link.transport,
        typeof getLinkHostName === 'function' ? getLinkHostName(link) : link.device,
        ...getLinkUrls(link).flatMap(url => [url.address, url.label])
    ].filter(Boolean).join(' ').toLowerCase();
}

function linkMatchesSettingsFilters(link, filters) {
    if (filters.category && (link.category || '未分类') !== filters.category) return false;
    if (filters.status && (filters.status === 'disabled') !== (link.enabled === false)) return false;
    const kind = settingsLinkType(link);
    if (filters.kind && kind !== filters.kind && !(kind === 'model' && filters.kind === 'ai')) return false;
    if (!filters.searchTerm) return true;
    const text = getLinkSearchText(link);
    return filters.searchTerm.toLowerCase().trim().split(/\s+/).every(term => text.includes(term));
}

function formatUrlForDisplay(url) {
    try {
        const parsed = new URL(url, window.location.href);
        const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
        return `${parsed.host}${path}`;
    } catch (error) {
        return url;
    }
}

function updateLinksEmptyState(linksEmpty, hasLinks, hasResults) {
    if (!linksEmpty) return;

    const emptyTitle = linksEmpty.querySelector('p');
    const emptyDescription = linksEmpty.querySelector('span');
    linksEmpty.style.display = hasResults ? 'none' : 'block';

    if (hasResults) return;

    if (emptyTitle) {
        emptyTitle.textContent = hasLinks ? '没有匹配的入口' : '暂无入口';
    }
    if (emptyDescription) {
        emptyDescription.textContent = hasLinks
            ? '换个关键词或切换分组试试'
            : '点击“添加入口”开始';
    }
}

function renderLinksInSettingsIfVisible(sourceLinks) {
    const settingsContainer = document.getElementById('settings-container');
    const linksTab = document.getElementById('links-tab');
    const settingsOpen = settingsContainer?.classList.contains('show');
    const linksTabActive = linksTab?.classList.contains('active');

    if (settingsOpen && linksTabActive) {
        renderLinksInSettings(sourceLinks);
    }
}

function updateLinksResultCount(filteredCount, totalCount) {
    const resultCount = document.getElementById('links-result-count');
    if (!resultCount) return;

    resultCount.textContent = filteredCount === totalCount
        ? `共 ${totalCount} 项`
        : `${filteredCount} / ${totalCount} 项`;
}

function renderSettingsGroupFilters(allLinks, categoryNames) {
    const select = document.getElementById('links-group-filter');
    if (!select) return;
    if (!categoryNames.includes(settingsLinkCategory)) settingsLinkCategory = '';
    const counts = new Map();
    for (const link of allLinks) {
        const category = link.category || '未分类';
        counts.set(category, (counts.get(category) || 0) + 1);
    }
    const options = [
        '<option value="">全部分组</option>',
        ...categoryNames.map(category => {
            const count = counts.get(category) || 0;
            return `<option value="${escapeHTML(category)}">${escapeHTML(category)} (${count})</option>`;
        })
    ].join('');
    if (select._options !== options) {
        select.innerHTML = options;
        select._options = options;
    }
    select.value = settingsLinkCategory;
}

function renderLinksInSettings(sourceLinks) {
    const list = document.getElementById('existing-links');
    if (!list) return;
    const allLinks = getNavigationItems(Array.isArray(sourceLinks) ? sourceLinks : links, true);
    const categoryNames = getAllCategoryNames(allLinks);
    renderSettingsGroupFilters(allLinks, categoryNames);
    const filters = getLinksFilterState();
    const filteredLinks = allLinks.filter(link => linkMatchesSettingsFilters(link, filters));
    updateLinksResultCount(filteredLinks.length, allLinks.length);
    updateLinksEmptyState(document.getElementById('links-empty'), allLinks.length > 0, filteredLinks.length > 0);
    document.getElementById('links-collection-title').textContent = settingsLinkCategory || '所有入口';
    const summary = document.getElementById('links-filter-summary');
    if (summary) summary.textContent = filters.searchTerm ? `搜索“${filters.searchTerm}”` : '名称与访问地址';
    document.getElementById('links-filter-reset').hidden = !Object.values(filters).some(Boolean);
    const storedIds = new Set(links.map(link => link.ID));
    const previous = document.activeElement?.closest('.settings-link-item');
    const position = previous && [...list.children].indexOf(previous);
    const focused = document.activeElement;
    const control = focused?.matches('select') ? 'select' : focused?.matches('.settings-link-name') ? '.settings-link-name' : 'input';
    list.replaceChildren(...filteredLinks.map(link => createLinkItem(link, categoryNames, storedIds)));
    list.style.display = filteredLinks.length ? 'flex' : 'none';
    if (previous) {
        const row = [...list.children].find(item => item.dataset.linkId === previous.dataset.linkId)
            || list.children[Math.min(position, list.children.length - 1)];
        (row?.querySelector(control) || document.getElementById('links-status-filter')).focus({ preventScroll: true });
    }
    bindLinkListDrag();
}

// 扫描得到的目录项首次修改时保存为覆盖记录，后续扫描继续使用同一 catalogKey。
function ensureSettingsLinkRecord(link) {
    const stored = links.find(item => item.ID === link.ID || (link.catalogKey && item.catalogKey === link.catalogKey));
    if (stored) return stored;
    const nextId = Math.max(0, ...links.map(item => Number(item.ID) || 0)) + 1;
    const record = { ...link, ID: nextId };
    delete record.catalog;
    links.push(record);
    return record;
}

function assignSettingsLinkCategory(link, category) {
    ensureSettingsLinkRecord(link).category = category;
}

function setSettingsLinkEnabled(link, enabled) {
    const stored = ensureSettingsLinkRecord(link);
    stored.enabled = enabled !== false;
    window.persistLinks?.();
    refreshSettingsLinkViews();
    window.showMessage?.(stored.enabled ? `已启用「${link.name}」` : `已停用「${link.name}」`);
}

function refreshSettingsLinkViews() {
    renderLinksByCategory(links);
    renderLinksInSettingsIfVisible(links);
    window.updateCategoryDatalist?.();
    window.updateStorageInfo?.();
}

function deleteSettingsLink(link) {
    if (!confirm(`删除「${link.name}」？`)) return;
    const index = links.findIndex(item => item.ID === link.ID);
    const hidden = getSetting('hiddenCatalogKeys', []);
    const wasHidden = hidden.includes(link.catalogKey);
    if (index >= 0) {
        links.splice(index, 1);
        if (!links.length) window.allowEmptyNavigationSave = true;
    }
    if (link.catalogKey) setSetting('hiddenCatalogKeys', [...new Set([...hidden, link.catalogKey])]);
    window.persistLinks?.();
    refreshSettingsLinkViews();
    window.__pendingDeletedLink = { link, index, wasHidden };
    window.showMessage?.(`已删除「${link.name}」 · 点击撤销`, 'warning', 8000);
    const message = document.getElementById('message-container');
    message?.classList.add('clickable-undo');
    message?.setAttribute('role', 'button');
    message?.setAttribute('tabindex', '0');
    clearTimeout(window.__undoTimer);
    window.__undoTimer = setTimeout(clearSettingsDeleteUndo, 8000);
}

function clearSettingsDeleteUndo() {
    window.__pendingDeletedLink = null;
    const message = document.getElementById('message-container');
    message?.classList.remove('clickable-undo');
    message?.removeAttribute('role');
    message?.removeAttribute('tabindex');
}

function undoSettingsLinkDelete() {
    const pending = window.__pendingDeletedLink;
    if (!pending) return;
    clearTimeout(window.__undoTimer);
    clearSettingsDeleteUndo();
    const alreadyRestored = pending.link.catalogKey && links.some(link => link.catalogKey === pending.link.catalogKey);
    if (pending.index >= 0 && !alreadyRestored) {
        const restored = { ...pending.link };
        if (links.some(link => link.ID === restored.ID)) {
            restored.ID = Math.max(0, ...links.map(link => Number(link.ID) || 0)) + 1;
        }
        links.splice(Math.min(pending.index, links.length), 0, restored);
        window.allowEmptyNavigationSave = false;
    }
    if (pending.link.catalogKey && !pending.wasHidden) {
        setSetting('hiddenCatalogKeys', getSetting('hiddenCatalogKeys', []).filter(key => key !== pending.link.catalogKey));
    }
    window.persistLinks?.();
    refreshSettingsLinkViews();
    window.showMessage?.(`已撤销删除「${pending.link.name}」`);
}

// 绑定设置链接列表的拖拽排序（在分组内重排 links 数组顺序）
function bindLinkListDrag() {
    const list = document.getElementById('existing-links');
    if (!list) return;
    let draggingId = null;

    list.querySelectorAll('.settings-link-item[draggable="true"]').forEach(item => {
        item.addEventListener('dragstart', event => {
            draggingId = item.dataset.linkId;
            item.classList.add('dragging');
            event.dataTransfer.effectAllowed = 'move';
        });
        item.addEventListener('dragend', () => {
            item.classList.remove('dragging');
            draggingId = null;
            list.querySelectorAll('.settings-link-item').forEach(el => el.classList.remove('drag-over'));
        });
        item.addEventListener('dragover', event => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (item.dataset.linkId !== draggingId) {
                item.classList.add('drag-over');
            }
        });
        item.addEventListener('dragleave', () => {
            item.classList.remove('drag-over');
        });
        item.addEventListener('drop', event => {
            event.preventDefault();
            item.classList.remove('drag-over');
            const targetId = item.dataset.linkId;
            if (!draggingId || draggingId === targetId) return;

            // 在 links 数组中：找到 dragging 和 target 的位置，移动 dragging 到 target 前
            const fromIdx = links.findIndex(l => String(l.ID) === draggingId);
            const toIdx = links.findIndex(l => String(l.ID) === targetId);
            if (fromIdx === -1 || toIdx === -1) return;
            const category = links[fromIdx].category || '未分类';
            if ((links[toIdx].category || '未分类') !== category) {
                showMessage('跨分组移动请使用行内分组菜单');
                return;
            }
            const [moved] = links.splice(fromIdx, 1);
            // 移动后索引可能偏移，重新定位
            const newToIdx = links.findIndex(l => String(l.ID) === targetId);
            links.splice(newToIdx + (fromIdx < toIdx ? 1 : 0), 0, moved);
            const ids = links.filter(link => (link.category || '未分类') === category).map(link => link.ID);
            setSetting('customTileOrder', { ...getSetting('customTileOrder', {}), [category]: ids });
            persistLinks();
            renderLinksByCategory(links);
            renderRecentLinks(links);
            renderLinksInSettingsIfVisible(links);
            showMessage('已更新链接顺序');
        });
    });
}

function createLinkItem(link, categoryNames, storedIds) {
    const row = document.createElement('div');
    row.className = 'settings-link-item';
    row.dataset.linkId = String(link.ID);
    row.dataset.category = link.category || '未分类';
    row.draggable = storedIds.has(link.ID);
    const enabled = link.enabled !== false;
    if (!enabled) row.classList.add('is-disabled');

    const drag = document.createElement('span');
    drag.className = 'link-drag-handle';
    drag.title = row.draggable ? '拖动排序' : '扫描目录项';
    drag.setAttribute('aria-hidden', 'true');
    drag.innerHTML = `<i class="${row.draggable ? 'ri-draggable' : 'ri-refresh-line'}"></i>`;

    const info = document.createElement('div');
    info.className = 'link-info';
    const favicon = document.createElement('div');
    favicon.className = 'link-favicon';
    favicon.setAttribute('aria-hidden', 'true');
    const thumbnail = sanitizeUrl(link.thumbnail, '', ['http:', 'https:']);
    if (thumbnail && getSetting('showThumbnails', true) !== false) {
        favicon.classList.add('has-image');
        favicon.style.backgroundImage = `url("${thumbnail}")`;
    } else favicon.textContent = String(link.name || '?').trim().charAt(0).toUpperCase() || '?';

    const details = document.createElement('div');
    details.className = 'link-details';
    const titleRow = document.createElement('div');
    titleRow.className = 'settings-link-title';
    const name = document.createElement('button');
    name.className = 'settings-link-name';
    name.type = 'button';
    name.textContent = link.name;
    name.setAttribute('aria-label', `编辑 ${link.name}`);
    name.addEventListener('click', () => window.openEditModal(link));
    const kind = document.createElement('span');
    kind.className = 'settings-link-kind';
    kind.textContent = settingsTypeNames[settingsLinkType(link)] || '网站';
    kind.dataset.kind = settingsLinkType(link);
    name.title = link.name;
    titleRow.append(name, kind);
    if (link.tag && link.tag.toLowerCase() !== (link.kind || 'site')) {
        const tag = document.createElement('span');
        tag.className = 'settings-link-tag';
        tag.textContent = link.tag;
        titleRow.append(tag);
    }
    details.append(titleRow);

    const urls = getSafeLinkUrls(link);
    const addresses = document.createElement('div');
    addresses.className = 'settings-link-addresses';
    urls.forEach((url, index) => {
        const meta = getUrlChoiceMeta(url);
        const address = document.createElement('a');
        address.className = `settings-link-address ${meta.type}`;
        address.href = url.address;
        address.target = '_blank';
        address.rel = 'noopener noreferrer';
        address.title = url.address;
        const icon = document.createElement('i');
        icon.className = meta.icon;
        const text = document.createElement('span');
        text.textContent = urls.length === 1 ? formatUrlForDisplay(url.address) : getUrlDisplayLabel(url, index);
        address.append(icon, text);
        addresses.append(address);
    });
    if (!urls.length && link.kind === 'service') {
        const summary = document.createElement('span');
        summary.textContent = [getLinkHostName(link), window.ServiceMeta.serviceSummary(link)].filter(Boolean).join(' · ');
        addresses.append(summary);
    } else if (!urls.length && link.model) {
        const model = document.createElement('span');
        model.textContent = link.model + ' · 继承服务地址';
        addresses.append(model);
    } else if (!urls.length) {
        const copy = document.createElement('button');
        copy.className = 'settings-resource-copy';
        copy.type = 'button';
        copy.textContent = link.copyValue || link.remarks || '查看详情';
        copy.title = link.copyValue || link.remarks || link.name;
        copy.setAttribute('aria-label', `复制 ${link.name} 的命令或路径`);
        copy.addEventListener('click', async () => {
            const value = link.copyValue || link.remarks || link.name;
            try {
                if (navigator.clipboard && window.isSecureContext) {
                    await navigator.clipboard.writeText(value);
                    window.showMessage?.('已复制');
                } else window.prompt('复制内容', value);
            } catch { window.prompt('复制内容', value); }
        });
        addresses.append(copy);
    }
    details.append(addresses);
    info.append(favicon, details);

    const category = document.createElement('select');
    category.className = 'settings-row-category';
    category.setAttribute('aria-label', `移动 ${link.name} 到分组`);
    categoryNames.forEach(value => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        category.append(option);
    });
    category.value = link.category || '未分类';
    category.addEventListener('change', () => {
        assignSettingsLinkCategory(link, category.value);
        window.persistLinks?.();
        refreshSettingsLinkViews();
        window.showMessage?.('已移动到「' + category.value + '」');
    });

    const actions = document.createElement('div');
    actions.className = 'link-actions';

    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'toggle-switch mini settings-link-switch';
    toggleLabel.title = enabled ? '停用此快捷方式' : '启用此快捷方式';
    const toggleInput = document.createElement('input');
    toggleInput.type = 'checkbox';
    toggleInput.checked = enabled;
    toggleInput.setAttribute('aria-label', `${enabled ? '停用' : '启用'} ${link.name}`);
    const toggleSlider = document.createElement('span');
    toggleSlider.className = 'toggle-slider';
    toggleInput.addEventListener('change', () => setSettingsLinkEnabled(link, toggleInput.checked));
    toggleLabel.append(toggleInput, toggleSlider);
    actions.append(toggleLabel);

    [['edit', 'ri-edit-line', '编辑', () => window.openEditModal(link)],
     ['delete', 'ri-delete-bin-line', '删除', () => deleteSettingsLink(link)]].forEach(([type, icon, label, action]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `link-action-btn ${type}`;
        button.setAttribute('aria-label', `${label} ${link.name}`);
        button.title = label;
        button.innerHTML = `<i class="${icon}" aria-hidden="true"></i>`;
        button.addEventListener('click', action);
        actions.append(button);
    });
    row.append(drag, info, category, actions);
    return row;
}

(() => {
    for (const id of ['links-kind-filter', 'links-status-filter']) {
        document.getElementById(id)?.addEventListener('change', () => renderLinksInSettings(links));
    }
    document.getElementById('links-filter-reset')?.addEventListener('click', () => {
        resetLinksFilters();
        renderLinksInSettings(links);
        document.getElementById('links-group-filter').focus();
    });
    document.getElementById('links-group-filter')?.addEventListener('change', event => {
        settingsLinkCategory = event.target.value;
        renderLinksInSettings(links);
    });
    const message = document.getElementById('message-container');
    message?.addEventListener('click', undoSettingsLinkDelete);
    message?.addEventListener('keydown', event => {
        if (window.__pendingDeletedLink && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            undoSettingsLinkDelete();
        }
    });
})();
