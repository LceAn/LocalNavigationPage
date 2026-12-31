/* main.js — UI 与应用入口（设置面板、弹窗、启动器、事件绑定、分类手风琴）
 * 数据层: storage.js / links-data.js；渲染层: home-render.js；
 * 设置链接列表: settings-links.js。本文件必须最后加载。 */
/* main.js — UI 与应用入口（渲染、设置面板、弹窗、启动器、事件绑定）
 * 数据与存储层已拆分至 storage.js / links-data.js（经典脚本共享全局作用域，
 * 函数在调用时解析，无加载顺序约束；本文件必须最后加载）。 */
document.addEventListener("DOMContentLoaded", function () {
    // 触发 v1 → v2 一次性迁移（首次访问把分散的 localStorage key 合并到 lnp:settings 容器）
    try { getAllSettings(); } catch (e) { console.warn('初始化设置失败', e); }

    if (!getSetting('homeInfoRestored120', false)) {
        saveHomeFeatureSettings({ ...loadHomeFeatureSettings(), showInfoBar: true });
        setSetting('homeInfoRestored120', true);
    }
    applyHomeFeatureSettings();

    // 装饰性图标（图标字体）对辅助技术隐藏，避免朗读无意义字形
    document.querySelectorAll('i[class*="ri-"]:not([aria-hidden])').forEach(icon => {
        icon.setAttribute('aria-hidden', 'true');
    });

    // 设置开关：把同 option-item 里的 <span> 文本作为 aria-label 关联到 checkbox，
    // 让读屏软件朗读开关用途（原本只念"switch"）。
    document.querySelectorAll('.option-item').forEach(item => {
        const input = item.querySelector('input:not([type="hidden"]), select, textarea');
        const labelSpan = item.querySelector('.option-header span');
        if (input && labelSpan && !input.hasAttribute('aria-label') && !input.hasAttribute('aria-labelledby') && ![...input.labels].some(label => label.textContent.trim())) {
            input.setAttribute('aria-label', labelSpan.textContent.trim());
        }
    });

    // 备份提醒：若有数据但超过 14 天未导出，温和提示一次（关闭后记 dismissTs，不再打扰）
    (function backupReminder() {
        const hasLinks = getSetting(LINKS_STORAGE_KEY);
        if (!hasLinks) return; // 没数据不提醒
        const last = Number(getSetting('lastBackupTs', 0) || 0);
        const dismissed = Number(getSetting('backupReminderDismissTs', 0) || 0);
        const FOURTEEN_DAYS = 14 * 24 * 60 * 60 * 1000;
        if (last && (Date.now() - last) < FOURTEEN_DAYS) return;      // 近期导出过
        if (dismissed && (Date.now() - dismissed) < FOURTEEN_DAYS) return; // 近期已忽略
        setTimeout(() => {
            if (typeof showMessage === 'function') {
                showMessage('提示：建议定期导出备份以防数据丢失（设置 → 数据）', 'warning');
            }
            setSetting('backupReminderDismissTs', String(Date.now()));
        }, 1500);
    })();

    // 获取链接数据并渲染到页面
    window.loadNavigationSource()
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return response.json();
        })
        .then(data => {
            bundledLinks = normalizeLinks(data.links);
            if (!window.serverConfigLoaded) links = loadStoredLinks(bundledLinks);
            migrateHostsInPlace();
            renderLinksByCategory(links);
            renderRecentLinks(links);
            renderLinksInSettingsIfVisible(links);
            updateCategoryDatalist();
            updateStorageInfo();
            startStatusMonitor(links); // 启动内网链接状态监控
        })
        .catch(error => {
            console.error('加载链接数据失败：', error);
            bundledLinks = normalizeLinks(fallbackLinks);
            if (!window.serverConfigLoaded) links = loadStoredLinks(bundledLinks);
            migrateHostsInPlace();
            renderLinksByCategory(links);
            renderRecentLinks(links);
            renderLinksInSettingsIfVisible(links);
            updateCategoryDatalist();
            updateStorageInfo();
            showMessage('未能读取配置，已使用默认示例');
        });

    // 全局消息容器
    const messageContainer = document.getElementById('message-container');

    let messageHideTimer = null;
    function showMessage(message, type = 'success', duration = 2000) {
        message = (typeof t === 'function') ? t(message) : message;
        messageContainer.textContent = message;
        // 类型样式：success 保持默认渐变，warning/error 换色区分
        messageContainer.classList.toggle('type-warning', type === 'warning');
        messageContainer.classList.toggle('type-error', type === 'error');
        messageContainer.style.display = 'block';
        setTimeout(() => {
            messageContainer.style.opacity = '1';
        }, 10);
        // 清掉上一条消息的隐藏定时器，避免连续提示时被旧定时器提前藏掉
        clearTimeout(messageHideTimer);
        messageHideTimer = setTimeout(() => {
            hideMessage();
        }, duration);
    }
    window.showMessage = showMessage;
    window.persistLinks = persistLinks;

    function hideMessage() {
        messageContainer.style.opacity = '0';
        setTimeout(() => {
            messageContainer.style.display = 'none';
        }, 300);
    }
    // 搜索框滚动行为
    const searchContainer = document.querySelector('.search-container');
    const searchContainerWrapper = document.querySelector('.search-container-wrapper');
    let searchContainerOffset = searchContainerWrapper.offsetTop;
    let ticking = false;

    function initSearchContainerPosition() {
        searchContainerOffset = searchContainerWrapper.offsetTop;
        handleScroll();
    }

    function handleScroll() {
        if (document.body.classList.contains('navigation-open')) {
            searchContainer.classList.remove('fixed');
            ticking = false;
            return;
        }
        const scrollY = window.scrollY || window.pageYOffset;
        const documentHeight = document.documentElement.scrollHeight;
        const windowHeight = window.innerHeight;
        const hasScrollableContent = documentHeight > windowHeight;

        if (hasScrollableContent) {
            if (scrollY > searchContainerOffset + 50) {
                if (!searchContainer.classList.contains('fixed')) {
                    searchContainer.classList.add('fixed');
                }
            } else {
                searchContainer.classList.remove('fixed');
            }
        } else {
            searchContainer.classList.remove('fixed');
        }
        ticking = false;
    }

    function requestScrollTick() {
        if (!ticking) {
            requestAnimationFrame(handleScroll);
            ticking = true;
        }
    }

    window.addEventListener('scroll', requestScrollTick);
    window.addEventListener('resize', initSearchContainerPosition);
    window.addEventListener('load', initSearchContainerPosition);

    // ================================
    // 设置界面功能
    // ================================
    
    // 标签页切换功能
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabContents = document.querySelectorAll('.tab-content');

    // 一次性赋予 tablist 语义（role / aria-selected / aria-controls）
    // 两级导航：每个 .tab-group-items 是一个独立 tablist，分组标题不属于 tablist
    const tabGroups = document.querySelectorAll('.tab-group');
    document.querySelectorAll('.tab-group-items').forEach(list => {
        list.setAttribute('role', 'tablist');
        const name = list.closest('.tab-group')?.querySelector('.tab-group-name')?.textContent?.trim();
        if (name) list.setAttribute('aria-label', name);
    });
    tabButtons.forEach(btn => {
        btn.setAttribute('role', 'tab');
        const tab = btn.getAttribute('data-tab');
        btn.setAttribute('aria-controls', `${tab}-tab`);
        btn.setAttribute('aria-selected', btn.classList.contains('active') ? 'true' : 'false');
        btn.id = btn.id || `tab-${tab}`;
    });
    tabContents.forEach(content => {
        content.setAttribute('role', 'tabpanel');
        const tabName = (content.id || '').replace('-tab', '');
        if (tabName) content.setAttribute('aria-labelledby', `tab-${tabName}`);
    });

    // ---- 一级分组：折叠状态持久化 + 当前分组高亮 ----
    const SETTINGS_GROUP_KEY = 'lnp:settings-groups';

    function readGroupCollapse() {
        try {
            return JSON.parse(localStorage.getItem(SETTINGS_GROUP_KEY) || '{}') || {};
        } catch (e) {
            return {};
        }
    }

    function setGroupCollapsed(group, collapsed) {
        if (!group) return;
        group.classList.toggle('collapsed', Boolean(collapsed));
        const toggle = group.querySelector('.tab-group-toggle');
        if (toggle) toggle.setAttribute('aria-expanded', String(!collapsed));
        try {
            const state = readGroupCollapse();
            state[group.dataset.group] = collapsed ? 1 : 0;
            localStorage.setItem(SETTINGS_GROUP_KEY, JSON.stringify(state));
        } catch (e) { /* 隐私模式下忽略 */ }
    }

    function markActiveGroup(tabName) {
        const btn = document.querySelector(`.tab-button[data-tab="${tabName}"]`);
        const group = btn?.closest('.tab-group') || null;
        tabGroups.forEach(g => g.classList.toggle('is-active', g === group));
        if (group && group.classList.contains('collapsed')) setGroupCollapsed(group, false);
        return { btn, group };
    }

    // 恢复上次的折叠状态
    (function restoreGroupCollapse() {
        const state = readGroupCollapse();
        tabGroups.forEach(group => {
            if (state[group.dataset.group]) {
                group.classList.add('collapsed');
                group.querySelector('.tab-group-toggle')?.setAttribute('aria-expanded', 'false');
            }
        });
    })();

    tabGroups.forEach(group => {
        const toggle = group.querySelector('.tab-group-toggle');
        if (!toggle) return;
        toggle.addEventListener('click', () => {
            // 窄屏下分组是「切换分类」而不是折叠：直接进入该组第一个页面
            if (window.matchMedia('(max-width: 719px)').matches) {
                const firstTab = group.querySelector('.tab-button');
                if (firstTab && !group.classList.contains('is-active')) {
                    activateSettingsTab(firstTab.getAttribute('data-tab'));
                }
                return;
            }
            const collapsing = !group.classList.contains('collapsed');
            // 收起当前分组时至少保留一个展开，避免侧栏空掉
            const anyOpen = [...tabGroups].some(g => g !== group && !g.classList.contains('collapsed'));
            if (collapsing && !anyOpen) {
                setGroupCollapsed(group, false);
                return;
            }
            setGroupCollapsed(group, collapsing);
        });
    });

    markActiveGroup(getActiveSettingsTabName());

    const settingsContent = document.querySelector('.settings-content');
    const settingsFinder = initSettingsSearch({ activate: activateSettingsTab, reveal: revealSetting });

    function getActiveSettingsTabName() {
        return document.querySelector('.tab-button.active')?.dataset.tab || 'links';
    }

    function revealSetting(node) {
        if (!node) return;
        const section = node.closest('.settings-section');
        if (section?.classList.contains('collapsed')) {
            section.classList.remove('collapsed');
            syncSectionTitleState(section);
        }
        const focusable = node.matches('button, input, select, [tabindex]') ? node :
            node.querySelector('.settings-link-name, input:not([type="hidden"]), select, button, [tabindex="0"]');
        if (!focusable) node.tabIndex = -1;
        (focusable || node).focus({ preventScroll: true });
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        if (!node.classList.contains('tab-button')) {
            node.classList.add('settings-highlight');
            clearTimeout(node._highlightTimer);
            node._highlightTimer = setTimeout(() => node.classList.remove('settings-highlight'), 1800);
        }
    }

    function visitSettingsSection(id) {
        const section = [...settingsContent.querySelectorAll('[data-section-id]')].find(el => el.dataset.sectionId === id);
        if (!section) return;
        activateSettingsTab(section.closest('.tab-content').id.replace(/-tab$/, ''));
        revealSetting(section);
    }
    window.visitSettingsSection = visitSettingsSection;
    document.querySelectorAll('.settings-jump').forEach(btn => {
        btn.addEventListener('click', () => visitSettingsSection(btn.dataset.section));
    });

    tabButtons.forEach(button => {
        button.addEventListener('click', () => activateSettingsTab(button.dataset.tab));
        button.addEventListener('keydown', event => {
            const siblings = [...button.parentElement.querySelectorAll('.tab-button')];
            const position = siblings.indexOf(button);
            const next = { ArrowDown: position + 1, ArrowRight: position + 1, ArrowUp: position - 1,
                ArrowLeft: position - 1, Home: 0, End: siblings.length - 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            const target = siblings[(next + siblings.length) % siblings.length];
            target.focus();
            activateSettingsTab(target.dataset.tab);
        });
    });

    function refreshSettingsPage() {
        const tab = getActiveSettingsTabName();
        if (tab === 'links') renderLinksInSettingsIfVisible(links);
        if (tab === 'groups') renderCategoriesList();
        if (tab === 'hosts') window.renderHostsInSettings?.();
        document.dispatchEvent(new CustomEvent('lnp:settings-page', { detail: { tab } }));
    }

    function activateSettingsTab(targetTab) {
        const button = [...tabButtons].find(btn => btn.dataset.tab === targetTab);
        const panel = document.getElementById(targetTab + '-tab');
        if (!button || !panel) return;
        closeCategoryPicker(false);
        settingsFinder.reset();
        tabButtons.forEach(btn => {
            btn.classList.toggle('active', btn === button);
            btn.setAttribute('aria-selected', String(btn === button));
        });
        tabContents.forEach(el => el.classList.toggle('active', el === panel));
        markActiveGroup(targetTab);
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        settingsContent.scrollTop = 0;
        if (settingsContainer.classList.contains('show')) refreshSettingsPage();
    }
    window.activateSettingsTab = activateSettingsTab;
    document.getElementById('open-about')?.addEventListener('click', () => activateSettingsTab('about'));

    function openSettingsPanel(sectionId) {
        window.closeLayoutMenu?.(false);
        window.closeNetworkEnvironmentPopover?.();
        window.collapseToolbarTools?.();
        const settingsContainer = document.getElementById('settings-container');
        if (!settingsContainer) return;
        clearTimeout(settingsContainer._closeTimer);

        if (settingsContainer.classList.contains('show')) {
            if (typeof sectionId === 'string') visitSettingsSection(sectionId);
            return;
        }
        settingsFinder.reset();
        closeCategoryPicker(false);
        // 记录触发元素，关闭后恢复焦点
        settingsContainer._lastFocused = document.activeElement;

        settingsContainer.style.setProperty('display', 'flex', 'important');
        requestAnimationFrame(() => {
            settingsContainer.classList.add('show');
            updateStorageInfo();
            initSectionCollapseState();
            if (typeof sectionId === 'string') visitSettingsSection(sectionId);
            else {
                refreshSettingsPage();
                document.getElementById('close-settings')?.focus({ preventScroll: true });
            }
        });
        // §5.1：焦点陷阱——Tab 在面板内循环，不跑到背景元素
        document.addEventListener('keydown', trapSettingsFocus);
    }

    // §5.1：设置面板焦点陷阱（仅在面板打开时生效）
    function trapSettingsFocus(e) {
        if (e.key !== 'Tab') return;
        const settingsContainer = document.getElementById('settings-container');
        if (!settingsContainer || !settingsContainer.classList.contains('show')) return;
        const focusRoot = document.querySelector('.modal-overlay.show') || settingsContainer;
        const focusables = focusRoot.querySelectorAll(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (!focusables.length) return;
        const visible = [...focusables].filter(el => el.tabIndex >= 0 && !el.matches(':disabled') &&
            !el.closest('[inert]') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
        if (!visible.length) return;
        const first = visible[0];
        const last = visible[visible.length - 1];
        if (!focusRoot.contains(document.activeElement)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }

    window.openSettingsPanel = openSettingsPanel;

    // 关闭设置面板：统一入口，负责恢复焦点 + 移除焦点陷阱
    function closeSettingsPanel() {
        const settingsContainer = document.getElementById('settings-container');
        if (!settingsContainer) return;
        clearTimeout(settingsContainer._closeTimer);
        settingsContainer.classList.remove('show');
        document.removeEventListener('keydown', trapSettingsFocus);
        document.dispatchEvent?.(new CustomEvent('lnp:settings-page', { detail: { tab: null } }));
        settingsContainer._closeTimer = setTimeout(() => {
            if (settingsContainer.classList.contains('show')) return;
            const restoreFocus = settingsContainer.contains(document.activeElement) || document.activeElement === document.body;
            settingsContainer.style.display = 'none';
            // 恢复触发元素焦点
            if (restoreFocus && settingsContainer._lastFocused && typeof settingsContainer._lastFocused.focus === 'function') {
                settingsContainer._lastFocused.focus();
            }
        }, 250);
    }
    window.closeSettingsPanel = closeSettingsPanel;

    // 打开设置按钮
    const openSettingsBtn = document.getElementById('open-settings');
    if (openSettingsBtn) {
        openSettingsBtn.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            openSettingsPanel();
        });
    }

    // 全局快捷键统一由 interaction-settings.js 分发（可在设置里自定义键位）。
    // 这里不再硬编码 Cmd/Ctrl+K、Cmd/Ctrl+,、?、/，避免与自定义键位重复触发。



    if (new URLSearchParams(window.location.search).has('settings')) {
        requestAnimationFrame(openSettingsPanel);
    }

    // 关闭设置按钮
    const closeSettingsButton = document.getElementById('close-settings');
    if (closeSettingsButton) {
        closeSettingsButton.addEventListener('click', closeSettingsPanel);
    }

    // 点击设置容器背景关闭
    const settingsContainer = document.getElementById('settings-container');
    settingsContainer.addEventListener('click', function(e) {
        if (e.target === settingsContainer) {
            closeSettingsPanel();
        }
    });

    // Esc 关闭设置面板及各弹窗（之前只有 category-panel 有 Esc 处理）
    document.addEventListener('keydown', function(e) {
        if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        if (settingsContainer.classList.contains('show') && !document.querySelector('.modal-overlay.show') &&
            (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
            e.preventDefault();
            settingsFinder.input.focus();
            settingsFinder.input.select();
            return;
        }
        if (e.key !== 'Escape') return;
        // 各编辑弹窗：按可见性依次关闭（display:flex 表示打开）
        const modals = [
            { el: linkModal, close: () => closeModal() },
            { el: topButtonModal, close: () => closeTopButtonModal() },
            { el: document.getElementById('search-engine-modal'), close: () => closeSearchEngineModal() }
        ];
        for (const m of modals) {
            if (m.el && m.el.style.display === 'flex') {
                e.preventDefault();
                m.close();
                return;
            }
        }
        if (settingsContainer.classList.contains('show')) {
            e.preventDefault();
            if (!settingsFinder.results.hidden) {
                settingsFinder.reset();
                settingsFinder.input.focus();
            } else if (!closeCategoryPicker()) closeSettingsPanel();
        }
    });

    // 弹窗相关元素
    const linkModal = document.getElementById('link-modal');
    const modalTitle = document.getElementById('modal-title');
    const modalCloseBtn = document.getElementById('modal-close-btn');
    const addLinkToolbarBtn = document.getElementById('add-link-toolbar-btn');
    const urlsList = document.getElementById('urls-list');
    const addUrlBtn = document.getElementById('add-url-btn');
    
    // 当前编辑的 URL 列表
    let currentUrls = [];
    
    // 渲染 URL 列表
    function renderUrlsList() {
        if (!urlsList) return;
        
        if (currentUrls.length === 0) {
            urlsList.innerHTML = '<div class="empty-state" style="padding: 20px; text-align: center; color: var(--text-tertiary);"><i class="ri-link" style="font-size: 24px; margin-bottom: 8px;"></i><p>暂无地址，点击"添加地址"按钮添加</p></div>';
            return;
        }
        
        urlsList.innerHTML = currentUrls.map((urlObj, index) => `
            <div class="url-item" data-index="${index}">
                <div class="url-input-wrapper">
                    <label class="url-field"><span>线路名称</span><input type="text" class="url-label" aria-label="地址 ${index + 1} 的线路名称" placeholder="公司 / Tailscale" value="${escapeHTML(urlObj.label || '')}" data-field="label" data-index="${index}"></label>
                    <label class="url-field url-address-field"><span>访问地址</span><input type="text" class="url-address" aria-label="访问地址 ${index + 1}" placeholder="https://example.com" value="${escapeHTML(urlObj.address || '')}" data-field="address" data-index="${index}"></label>
                    <label class="url-field url-priority-field"><span>优先级</span><input type="number" class="url-priority" aria-label="地址 ${index + 1} 的优先级" value="${escapeHTML(urlObj.priority || index + 1)}" min="1" data-field="priority" data-index="${index}" title="数值越小越优先"></label>
                </div>
                <div class="url-actions">
                    <button type="button" class="url-action-btn move" data-action="move-up" data-index="${index}" title="上移" ${index === 0 ? 'disabled' : ''}>
                        <i class="ri-arrow-up-line"></i>
                    </button>
                    <button type="button" class="url-action-btn move" data-action="move-down" data-index="${index}" title="下移" ${index === currentUrls.length - 1 ? 'disabled' : ''}>
                        <i class="ri-arrow-down-line"></i>
                    </button>
                    <button type="button" class="url-action-btn delete" data-action="delete" data-index="${index}" title="删除">
                        <i class="ri-delete-bin-line"></i>
                    </button>
                </div>
            </div>
        `).join('');
        
        // 绑定 URL 项的事件
        urlsList.querySelectorAll('.url-item input').forEach(input => {
            input.addEventListener('input', (e) => {
                const index = parseInt(e.target.dataset.index);
                const field = e.target.dataset.field;
                const value = e.target.value;
                currentUrls[index][field] = field === 'priority' ? parseInt(value) || 1 : value;
            });
        });
        
        urlsList.querySelectorAll('.url-action-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.action;
                const index = parseInt(btn.dataset.index);
                
                if (action === 'delete') currentUrls.splice(index, 1);
                else if (moveSettingsUrl(currentUrls, index, action === 'move-up' ? -1 : 1) === false) return;
                renderUrlsList();
            });
        });
    }
    
    // 添加 URL
    function addUrl() {
        const priority = Math.max(0, ...currentUrls.map(url => Number(url.priority) || 0)) + 1;
        currentUrls.push({ address: '', label: '', priority });
        renderUrlsList();
        urlsList.querySelector('.url-item:last-child .url-label')?.focus();
    }
    
    // 添加 URL 按钮事件
    if (addUrlBtn) {
        addUrlBtn.addEventListener('click', addUrl);
    }
    
    let previewEntry;
    function prepareLinkEditor(link) {
        clearTimeout(linkModal._closeTimer);
        previewEntry = link;
        const inherited = link?.model && link.serviceId != null;
        const service = link?.kind === 'service';
        const locked = Boolean(inherited || service);
        const hint = document.getElementById('inherited-address');
        hint.hidden = !locked;
        hint.textContent = service ? '端口服务 · ' + window.ServiceMeta.serviceSummary(link)
            : inherited ? '模型 ' + link.model + ' 的访问地址跟随所属 AI 服务。' : '';
        const parentSelect = document.getElementById('edit-model-parent');
        document.getElementById('model-parent-field').hidden = !inherited;
        parentSelect.replaceChildren();
        parentSelect.onchange = null;
        if (inherited) {
            const parents = getNavigationItems(links, true).filter(item =>
                !item.model && (getNavigationItemKind(item) === 'ai' || String(item.ID) === String(link.serviceId)));
            for (const item of parents) {
                const host = getLinkHostName(item);
                parentSelect.add(new Option(item.name + (host ? ' · ' + host : '') + (item.enabled === false ? '（已停用）' : ''), String(item.ID)));
            }
            // 登记模型时复制了服务的主机。换服务时仅跟随原有主机，保留用户手动指定的值。
            const deviceField = document.getElementById('edit-device');
            const hostOf = id => {
                const owner = parents.find(item => String(item.ID) === String(id));
                return owner ? getLinkHostName(owner) : '';
            };
            let previousHost = hostOf(link.serviceId);
            parentSelect.onchange = () => {
                const nextHost = hostOf(parentSelect.value);
                if (deviceField.value.trim() === previousHost) deviceField.value = nextHost;
                previousHost = nextHost;
            };
            parentSelect.value = String(link.serviceId);
            if (parentSelect.selectedIndex === -1) {
                parentSelect.add(new Option('原服务已移除 · 请选择新服务', '', true, true), 0);
            }
        }
        document.getElementById('edit-addresses').hidden = locked;
        document.getElementById('edit-kind').disabled = locked;
        document.getElementById('edit-thumbnail').closest('.form-item').hidden = service;
        linkModal.querySelector('.modal-body').scrollTop = 0;
    }

    // 打开添加链接弹窗
    function openAddModal() {
        prepareLinkEditor();
        window.editingLinkId = null;
        window.editingCatalogKey = null;
        document.getElementById('edit-kind').value = 'site';
        document.getElementById('edit-copy-value').value = '';
        document.getElementById('copy-value-field').hidden = true;
        const aiKeyFieldAdd = document.getElementById('ai-api-key-field');
        if (aiKeyFieldAdd) aiKeyFieldAdd.hidden = true;
        const aiKeyInputAdd = document.getElementById('edit-ai-api-key');
        if (aiKeyInputAdd) aiKeyInputAdd.value = '';
        // 清空表单
        document.getElementById('edit-name').value = '';
        document.getElementById('edit-category').value = settingsLinkCategory;
        document.getElementById('edit-tag').value = '';
        const desc0 = document.getElementById('edit-description'); if (desc0) desc0.value = '';
        const dev0 = document.getElementById('edit-device'); if (dev0) dev0.value = '';
        const rm0 = document.getElementById('edit-remarks'); if (rm0) rm0.value = '';
        document.getElementById('edit-thumbnail').value = '';
        // URL 列表预置一行空地址，新链接可直接填写
        currentUrls = [{ address: '', label: '', priority: 1 }];
        renderUrlsList();
        // 清空预览
        renderThumbnailPreview('');
        // 更新标题
        modalTitle.innerHTML = '<i class="ri-add-circle-line"></i><span>添加入口</span>';
        // 显示弹窗
        linkModal._lastFocused = document.activeElement;
        linkModal.style.display = 'flex';
        requestAnimationFrame(() => {
            linkModal.classList.add('show');
            document.getElementById('edit-name').focus();
        });
    }
    
    window.openAddModal = openAddModal;

    // 打开编辑链接弹窗
    window.openEditModal = function(link) {
        prepareLinkEditor(link);
        window.editingLinkId = link.ID;
        window.editingCatalogKey = link.catalogKey || null;
        const entryKind = getNavigationItemKind(link);
        document.getElementById('edit-kind').value = entryKind;
        document.getElementById('edit-copy-value').value = link.copyValue || '';
        document.getElementById('copy-value-field').hidden = !['mcp', 'skill'].includes(entryKind);
        const aiKeyInput = document.getElementById('edit-ai-api-key');
        if (aiKeyInput) {
            aiKeyInput.value = link.model ? '' : link.aiApiKey || '';
            const aiKeyField = document.getElementById('ai-api-key-field');
            if (aiKeyField) aiKeyField.hidden = entryKind !== 'ai' || Boolean(link.model);
        }
        // 填充表单
        document.getElementById('edit-name').value = link.name;
        document.getElementById('edit-category').value = link.category || '未分类';
        document.getElementById('edit-tag').value = link.tag || '';
        const desc1 = document.getElementById('edit-description'); if (desc1) desc1.value = link.description || '';
        const dev1 = document.getElementById('edit-device'); if (dev1) dev1.value = getLinkHostName(link);
        const rm1 = document.getElementById('edit-remarks'); if (rm1) rm1.value = link.remarks || '';
        document.getElementById('edit-thumbnail').value = link.thumbnail || '';
        if (link.kind !== 'service') renderThumbnailPreview(link.thumbnail || '');
        
        // 填充 URL 列表 - 支持新旧格式兼容
        if (link.urls && Array.isArray(link.urls)) {
            // 新格式：多 URL
            currentUrls = link.urls.map(u => ({ ...u })).sort((a, b) => a.priority - b.priority);
        } else if (link.url) {
            // 旧格式：单 URL
            currentUrls = [{
                address: link.url,
                label: '默认',
                priority: 1
            }];
        } else {
            currentUrls = [];
        }
        renderUrlsList();
        
        // 更新标题
        modalTitle.innerHTML = '<i class="ri-edit-circle-line"></i><span>编辑入口</span>';
        // 显示弹窗
        linkModal._lastFocused = document.activeElement;
        linkModal.style.display = 'flex';
        requestAnimationFrame(() => {
            linkModal.classList.add('show');
            document.getElementById('edit-name').focus();
        });
    }
    
    // 关闭弹窗
    function closeModal() {
        previewEntry = undefined;
        linkModal.classList.remove('show');
        clearTimeout(linkModal._closeTimer);
        linkModal._closeTimer = setTimeout(() => {
            const editedId = window.editingLinkId;
            linkModal.style.display = 'none';
            window.editingLinkId = null;
            const previous = linkModal._lastFocused;
            const editedRow = [...document.querySelectorAll('#existing-links .settings-link-item')]
                .find(row => row.dataset.linkId === String(editedId));
            const target = previous?.isConnected ? previous : editedRow?.querySelector('.settings-link-name');
            (target || addLinkToolbarBtn).focus({ preventScroll: true });
            if (target && editedRow) editedRow.scrollIntoView({ block: 'nearest' });
            document.getElementById('edit-ai-api-key').value = '';
        }, 250);
    }
    
    // 工具栏添加链接按钮
    if (addLinkToolbarBtn) {
        addLinkToolbarBtn.addEventListener('click', openAddModal);
    }
    
    // 关闭弹窗按钮
    if (modalCloseBtn) {
        modalCloseBtn.addEventListener('click', closeModal);
    }
    
    // 点击弹窗背景关闭
    if (linkModal) {
        linkModal.addEventListener('click', (e) => {
            if (e.target === linkModal) {
                closeModal();
            }
        });
    }

    // ================================
    // 分类管理功能
    // ================================
    const newCategoryNameInput = document.getElementById('new-category-name');
    const addCategoryBtn = document.getElementById('add-category-btn');
    const categoriesList = document.getElementById('categories-list');

    // 渲染分类列表
    function renderCategoriesList() {
        const entries = getNavigationItems(links, true);
        const icons = getCustomCategoryIcons();
        const groups = new Map(getAllCategoryNames(entries).map(category => [category, []]));
        entries.forEach(link => groups.get(link.category || '未分类').push(link));
        const categoryNames = sortNavGroups(groups).map(([name]) => name);

        if (categoryNames.length === 0) {
            categoriesList.innerHTML = `
                <div class="categories-empty">
                    <i class="ri-folder-off-line"></i>
                    <p>暂无分组</p>
                </div>
            `;
            return;
        }
        
        categoriesList.innerHTML = categoryNames.map((name, index) => `
            <div class="category-item" data-category="${escapeHTML(name)}">
                <div class="category-item-info">
                    <button type="button" class="category-action-btn icon-edit" title="设置图标" aria-label="设置 ${escapeHTML(name)} 图标" data-action="icon" data-category="${escapeHTML(name)}">
                        ${renderButtonIcon(icons[name], categoryIconFor(name))}
                    </button>
                    <div class="category-name-field"><input class="category-name-input" aria-label="重命名 ${escapeHTML(name)}" value="${escapeHTML(name)}" data-category="${escapeHTML(name)}"><button class="category-action-btn" data-action="rename" data-category="${escapeHTML(name)}" title="保存分组名称" aria-label="保存分组名称"><i class="ri-check-line"></i></button></div>
                    <button type="button" class="category-action-btn category-item-count" data-action="view" data-category="${escapeHTML(name)}" aria-label="查看 ${escapeHTML(name)} 的快捷方式">${groups.get(name).length} 项 <i class="ri-arrow-right-s-line"></i></button>
                </div>
                <div class="category-item-actions">
                    <button class="category-action-btn move" title="上移" ${index === 0 ? 'disabled' : ''} data-action="up" data-category="${escapeHTML(name)}">
                        <i class="ri-arrow-up-line"></i>
                    </button>
                    <button class="category-action-btn move" title="下移" ${index === categoryNames.length - 1 ? 'disabled' : ''} data-action="down" data-category="${escapeHTML(name)}">
                        <i class="ri-arrow-down-line"></i>
                    </button>
                    <button class="category-action-btn delete" title="删除" data-action="delete" data-category="${escapeHTML(name)}">
                        <i class="ri-delete-bin-line"></i>
                    </button>
                </div>
            </div>
        `).join('');
        
        bindIconFallback(categoriesList, 'ri-folder-line');
        categoriesList.querySelectorAll('.category-name-input').forEach(input => {
            input.addEventListener('input', () => input.closest('.category-name-field').classList.toggle('changed', input.value.trim() !== input.dataset.category));
            input.addEventListener('keydown', event => {
                if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) editCategory(input.dataset.category, input.value);
            });
        });
        // 绑定分类项的事件
        categoriesList.querySelectorAll('.category-action-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const action = btn.dataset.action;
                const category = btn.dataset.category;
                if (action === 'view') {
                    resetLinksFilters();
                    settingsLinkCategory = category;
                    activateSettingsTab('links');
                    document.getElementById('links-group-filter').focus();
                } else if (action === 'rename') {
                    editCategory(category, btn.closest('.category-item').querySelector('.category-name-input').value);
                } else if (action === 'delete') {
                    deleteCategory(category);
                } else if (action === 'icon') {
                    toggleCategoryPicker(btn, category);
                } else if (action === 'up' || action === 'down') {
                    moveCategory(category, action === 'up' ? -1 : 1);
                }
            });
        });
    }
    
    function closeCategoryPicker(restore = true) {
        const picker = categoriesList.querySelector('.category-icon-picker');
        if (!picker) return false;
        const trigger = picker.previousElementSibling.querySelector('.icon-edit');
        trigger.setAttribute('aria-expanded', 'false');
        picker.remove();
        if (restore) trigger.focus({ preventScroll: true });
        return true;
    }

    function toggleCategoryPicker(trigger, category) {
        const open = trigger.getAttribute('aria-expanded') === 'true';
        closeCategoryPicker(false);
        if (open) return;
        const choices = [
            ['folder', '文件夹'], ['star', '收藏'], ['home-4', '家里'], ['building', '公司'],
            ['cloud', '云服务'], ['server', '服务器'], ['wifi', '网络'], ['database-2', '数据'],
            ['robot', 'AI'], ['code-s-slash', '开发'], ['tools', '工具'], ['shield-check', '安全'],
            ['book-open', '学习'], ['music', '音乐'], ['film', '影音'], ['gamepad', '游戏']
        ];
        const picker = document.createElement('form');
        picker.className = 'category-icon-picker';
        picker.setAttribute('aria-label', '选择分组图标');
        const current = getCustomCategoryIcons()[category] || '';
        picker.innerHTML = `<div>${choices.map(([icon, label]) =>
            `<button type="button" data-value="ri-${icon}-line" title="${label}" aria-label="${label}" aria-pressed="${current === 'ri-' + icon + '-line'}"><i class="ri-${icon}-line"></i></button>`
        ).join('')}</div>
            <input aria-label="自定义图标" placeholder="ri- 或 iconify:集合:名称" maxlength="90" autocomplete="off">
            <button type="submit">应用</button><button type="button" data-value="">自动</button>`;
        const input = picker.querySelector('input');
        input.value = current;
        function apply(value) {
            if (value && !/^(ri-[a-z0-9-]+|iconify:[a-z0-9-]+:[a-z0-9-]+)$/.test(value)) {
                input.focus();
                showMessage('请输入 ri- 图标类名或 iconify:集合:名称', 'error');
                return;
            }
            if (value.startsWith('iconify:')) {
                setSetting('customCategoryIcons', { ...getCustomCategoryIcons(), [category]: value });
            } else setCategoryIcon(category, value);
            trigger.innerHTML = renderButtonIcon(value, categoryIconFor(category));
            bindIconFallback(trigger, 'ri-folder-line');
            closeCategoryPicker();
            renderLinksByCategory(links);
            showMessage(value ? '分组图标已更新' : '已恢复自动图标');
        }
        picker.addEventListener('submit', event => { event.preventDefault(); apply(input.value.trim()); });
        picker.querySelectorAll('[data-value]').forEach(btn => btn.addEventListener('click', () => apply(btn.dataset.value)));
        trigger.setAttribute('aria-expanded', 'true');
        trigger.closest('.category-item').after(picker);
        picker.querySelector('button').focus({ preventScroll: true });
        picker.scrollIntoView({ block: 'nearest' });
    }

    // 手动排序:上移/下移分组,写入 customCategoryOrder 并即时生效
    function getCustomCategoryOrder() {
        const saved = getSetting('customCategoryOrder', []);
        return Array.isArray(saved) ? saved.filter(Boolean) : [];
    }

    function moveCategory(name, delta) {
        // 基于当前展示顺序建立完整序列(未记录的分组保持名称序附在后面)
        const known = [...categoriesList.querySelectorAll('.category-item')].map(row => row.dataset.category);
        const idx = known.indexOf(name);
        const target = idx + delta;
        if (idx === -1 || target < 0 || target >= known.length) return;
        [known[idx], known[target]] = [known[target], known[idx]];
        setSetting('customCategoryOrder', known);
        setSetting('groupSortMode', 'custom');
        renderCategoriesList();
        renderLinksByCategory(links);
        renderLinksInSettingsIfVisible(links);
        const sortSel = document.getElementById('group-sort-select');
        if (sortSel) sortSel.value = 'custom';
    }

    // 添加分类
    function addCategory(name) {
        if (!name || !name.trim()) {
            showMessage('请输入分组名称');
            return;
        }
        name = name.trim();
        
        const categories = getAllCategoryNames(getNavigationItems(links, true));
        if (categories.includes(name)) {
            showMessage('分组已存在');
            return;
        }

        saveCustomCategories([...getCustomCategories(), name]);
        setSetting('lastUpdate', new Date().toISOString());
        showMessage('已添加分组：' + name);
        renderCategoriesList();
        updateCategoryDatalist();
        updateStorageInfo();
        newCategoryNameInput.value = '';
        renderLinksInSettingsIfVisible(links);
    }
    
    // 编辑分类（重命名）
    function editCategory(oldName, newName) {
        const trimmedName = newName.trim();
        if (trimmedName && trimmedName !== oldName) {
            if (getAllCategoryNames(getNavigationItems(links, true)).includes(trimmedName)) {
                showMessage('已有同名分组，请换一个名称', 'warning');
                return;
            }
            const tileOrder = { ...getSetting('customTileOrder', {}) };
            if (Object.hasOwn(tileOrder, oldName)) {
                const order = tileOrder[oldName];
                delete tileOrder[oldName];
                setSetting('customTileOrder', { ...tileOrder, [trimmedName]: order });
            }
            const customCategories = getCustomCategories()
                .map(category => category === oldName ? trimmedName : category);

            getNavigationItems(links, true).filter(link => (link.category || '未分类') === oldName)
                .forEach(link => assignSettingsLinkCategory(link, trimmedName));
            if (settingsLinkCategory === oldName) settingsLinkCategory = trimmedName;
            saveCustomCategories([...new Set([...customCategories, trimmedName])]);
            const order = getCustomCategoryOrder().map(name => name === oldName ? trimmedName : name);
            setSetting('customCategoryOrder', [...new Set(order)]);
            const icons = getCustomCategoryIcons();
            if (icons[oldName]) {
                icons[trimmedName] = icons[oldName];
                delete icons[oldName];
                setSetting('customCategoryIcons', icons);
            }
            persistLinks();
            showMessage('已重命名分组');
            renderCategoriesList();
            renderLinksInSettingsIfVisible(links);
            renderLinksByCategory(links);
            updateCategoryDatalist();
            updateStorageInfo();
        } else renderCategoriesList();
    }
    
    // 删除分类
    function deleteCategory(name) {
        const categoryLinks = getNavigationItems(links, true).filter(link => (link.category || '未分类') === name);
        if (categoryLinks.length > 0) {
            if (!confirm(`分组"${name}"中有 ${categoryLinks.length} 个入口，删除后将移到“未分类”。确定要删除吗？`)) {
                return;
            }
            // 将该分类的所有链接移动到"未分组"
            categoryLinks.forEach(link => assignSettingsLinkCategory(link, '未分类'));
        } else {
            if (!confirm(`确定要删除空分组"${name}"吗？`)) {
                return;
            }
        }
        saveCustomCategories(getCustomCategories().filter(category => category !== name));
        setSetting('customCategoryOrder', getCustomCategoryOrder().filter(category => category !== name));
        const icons = getCustomCategoryIcons();
        delete icons[name];
        setSetting('customCategoryIcons', icons);
        persistLinks();
        showMessage('已删除分组');
        renderCategoriesList();
        renderLinksInSettingsIfVisible(links);
        renderLinksByCategory(links);
        updateCategoryDatalist();
        updateStorageInfo();
    }
    
    // 添加分类按钮
    if (addCategoryBtn) {
        addCategoryBtn.addEventListener('click', () => {
            addCategory(newCategoryNameInput.value);
        });
    }
    
    // 回车添加分类
    if (newCategoryNameInput) {
        newCategoryNameInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
                addCategory(newCategoryNameInput.value);
            }
        });
    }

    // 取消按钮
    const cancelButton = document.getElementById('cancel-button');
    cancelButton.addEventListener('click', closeModal);

    // 保存按钮
    const saveButton = document.getElementById('save-button');

    document.getElementById('edit-kind').addEventListener('change', event => {
        document.getElementById('copy-value-field').hidden = !['mcp', 'skill'].includes(event.target.value);
        const aiKeyField = document.getElementById('ai-api-key-field');
        if (aiKeyField) aiKeyField.hidden = event.target.value !== 'ai';
    });
    saveButton.addEventListener('click', () => {
        const kind = document.getElementById('edit-kind').value;
        const copyValue = ['mcp', 'skill'].includes(kind) ? document.getElementById('edit-copy-value').value.trim() : '';
        const original = links.find(item => item.ID === window.editingLinkId);
        const inherited = usesManagedAddress(original);
        if (document.getElementById('edit-kind').disabled && !inherited) {
            showMessage('此入口已变化，请关闭后重新编辑', 'warning');
            return;
        }
        const name = document.getElementById('edit-name').value.trim();
        const category = document.getElementById('edit-category').value.trim();
        const tag = document.getElementById('edit-tag').value.trim();
        const remarks = (document.getElementById('edit-remarks')?.value || '').trim();
        const description = (document.getElementById('edit-description')?.value || '').trim();
        const device = (document.getElementById('edit-device')?.value || '').trim();
        const thumbnail = document.getElementById('edit-thumbnail').value.trim();

        // 获取 URL 列表，过滤掉空地址
        const validUrls = currentUrls
            .map((url, index) => ({
                address: String(url.address || '').trim(),
                label: String(url.label || `地址 ${index + 1}`).trim(),
                priority: Number.parseInt(url.priority, 10) || index + 1
            }))
            .filter(url => url.address);
        
        if (!name || (!validUrls.length && !copyValue && !inherited)) {
            const target = !name ? 'edit-name' : ['mcp', 'skill'].includes(kind) ? 'edit-copy-value' : null;
            if (target) document.getElementById(target).focus();
            else (urlsList.querySelector('.url-address') || addUrlBtn).focus();
            showMessage(!name ? '请填写名称' : target ? '请填写网址或命令路径' : '请填写访问地址', 'error');
            return;
        }

        const invalid = currentUrls.findIndex(url => url.address?.trim() && !isSafeUrl(url.address.trim()));
        if (!inherited && invalid >= 0) {
            urlsList.querySelectorAll('.url-address')[invalid]?.focus();
            showMessage('第 ' + (invalid + 1) + ' 条访问地址格式无效', 'error');
            return;
        }

        if (thumbnail && !isSafeUrl(thumbnail, ['http:', 'https:'])) {
            showMessage('Logo 图标地址只支持 HTTP 或 HTTPS', 'error');
            return;
        }

        const editingLinkId = window.editingLinkId;
        const parentId = document.getElementById('edit-model-parent').value;
        const changeParent = original?.model && parentId && parentId !== String(original.serviceId);
        const parent = changeParent && getNavigationItems(links, true).find(item =>
            !item.model && getNavigationItemKind(item) === 'ai' && String(item.ID) === parentId);
        if (changeParent && !parent) {
            showMessage('服务列表已变化，请重新选择', 'warning');
            return;
        }
        if (changeParent && links.some(item => item.model === original.model && String(item.serviceId) === parentId)) {
            showMessage('此服务已登记同名模型', 'warning');
            return;
        }
        let savedLinkId = editingLinkId;
        // 主机：选择已有名称或输入新名称都走 ensureHostRecord；留空表示不归属任何主机
        const host = device ? ensureHostRecord(device) : null;
        // 获取第一个 URL 用于生成缩略图
        const firstUrl = validUrls[0]?.address || '';
        
        if (editingLinkId != null && links.some(link => link.ID === editingLinkId)) {
            // 编辑现有链接
            const linkIndex = links.findIndex(l => l.ID === editingLinkId);
            if (linkIndex !== -1) {
                links[linkIndex].name = name;
                links[linkIndex].kind = kind;
                if (parent) links[linkIndex].serviceId = parent.ID;
                if (!inherited) {
                    links[linkIndex].copyValue = copyValue;
                    links[linkIndex].urls = validUrls;
                    delete links[linkIndex].url;
                }
                links[linkIndex].category = category || '未分类';
                links[linkIndex].tag = tag;
                links[linkIndex].remarks = remarks;
                links[linkIndex].description = description;
                if (host) links[linkIndex].hostId = host.id;
                else delete links[linkIndex].hostId;
                delete links[linkIndex].device;
                if (!inherited || kind !== 'service') links[linkIndex].thumbnail = thumbnail || (firstUrl ? defaultThumbnailFor(firstUrl) : '');
                if (!original.model) {
                    const aiApiKey = (document.getElementById('edit-ai-api-key')?.value || '').trim();
                    if (kind === 'ai' && aiApiKey) links[linkIndex].aiApiKey = aiApiKey;
                    else delete links[linkIndex].aiApiKey;
                }
            }
            showMessage('已更新链接');
        } else {
            // 添加新链接
            const newId = links.length > 0 ? Math.max(...links.map(l => l.ID)) + 1 : 1;
            savedLinkId = newId;
            const newLink = {
                ID: newId,
                name: name,
                kind, copyValue,
                ...(window.editingCatalogKey ? { catalogKey: window.editingCatalogKey } : {}),
                category: category || '未分类',
                tag: tag,
                remarks: remarks,
                description: description,
                ...(host ? { hostId: host.id } : {}),
                thumbnail: thumbnail || (firstUrl ? defaultThumbnailFor(firstUrl) : '')
            };
            const aiApiKeyNew = (document.getElementById('edit-ai-api-key')?.value || '').trim();
            if (kind === 'ai' && aiApiKeyNew) newLink.aiApiKey = aiApiKeyNew;
            newLink.urls = validUrls;
            links.push(newLink);
            showMessage('已添加链接');
        }

        // 重复地址提醒：不阻止保存，仅提示（编辑自身不计入）
        const addresses = validUrls.map(u => u.address);
        const duplicate = links.find(l =>
            l.ID !== savedLinkId && getLinkUrls(l).some(u => addresses.includes(u.address))
        );
        if (duplicate) {
            showMessage(`提示：该地址已存在于「${duplicate.name}」`, 'warning');
        }

        persistLinks();
        // 新增条目若被已有筛选隐藏，则恢复全部列表并定位到新条目。
        if (editingLinkId == null) {
            const saved = links.find(link => link.ID === savedLinkId);
            if (saved && !linkMatchesSettingsFilters(saved, getLinksFilterState())) resetLinksFilters();
            linkModal._lastFocused = null;
        }
        window.editingLinkId = savedLinkId;
        closeModal();
        refreshLinkIcons();
        updateCategoryDatalist();
        updateStorageInfo();
    });

    function refreshLinkIcons() {
        renderLinksByCategory(links);
        renderRecentLinks(links);
        window.renderHomeIconGrid?.();
        renderLinksInSettingsIfVisible(links);
    }

    // 只用已登记的线路预览服务原图，尚未保存的新地址不提交给图标代理。
    const thumbnailInput = document.getElementById('edit-thumbnail');
    const thumbnailPreview = document.getElementById('thumbnail-preview');
    const sourceLabels = {
        custom: '自定义图片', service: '服务原图', provider: '在线图标',
        thumbnail: '网页缩略图', fallback: '本地占位图'
    };
    function renderThumbnailPreview(url) {
        const link = previewEntry;
        if (!thumbnailPreview) return;
        if (!link && !url) {
            thumbnailPreview.textContent = '保存后自动读取服务图标';
            return;
        }
        const slot = document.createElement('span');
        slot.className = 'thumbnail-preview-icon';
        const status = document.createElement('span');
        status.textContent = '正在读取图标…';
        thumbnailPreview.replaceChildren(slot, status);
        const custom = url && !isMshotsThumbnail(url);
        const entry = { ...link, name: link?.name || document.getElementById('edit-name').value, thumbnail: url };
        paintLinkIcon(slot, entry, undefined, {
            eager: true,
            onResolved(kind) {
                const mode = getSetting('linkIconMode', 'auto');
                if (mode === 'letter') status.textContent = '已设置为仅显示首字母';
                else if (custom && kind !== 'custom' && mode !== 'legacy') {
                    status.textContent = '自定义图片加载失败，当前显示' + sourceLabels[kind];
                } else status.textContent = sourceLabels[kind];
            }
        });
    }

    thumbnailInput.addEventListener('input', () => {
        renderThumbnailPreview(thumbnailInput.value.trim());
    });

    // 更新分类数据列表
    function updateCategoryDatalist() {
        const datalist = document.getElementById('category-list');
        const categories = getAllCategoryNames(getNavigationItems(links, true));
        datalist.innerHTML = categories.map(c => `<option value="${escapeHTML(c)}">`).join('');
        updateHostDatalist();
    }
    window.updateCategoryDatalist = updateCategoryDatalist;

    // 主机候选：value 是显示名（可改），label 提示自动登记的主机名
    function updateHostDatalist() {
        const datalist = document.getElementById('host-list');
        if (!datalist) return;
        datalist.innerHTML = getHosts().map(host => {
            const label = host.hostname && host.hostname !== host.name ? ` label="${escapeHTML(host.hostname)}"` : '';
            return `<option value="${escapeHTML(host.name)}"${label}>`;
        }).join('');
    }
    window.updateHostDatalist = updateHostDatalist;

    function getPersistentSettingsSnapshot() {
        // 直接返回 lnp:settings 容器（去掉 navigationLinks，因为 links 字段单独导出）
        const all = getAllSettings();
        const copy = { ...all };
        delete copy[LINKS_STORAGE_KEY];
        return copy;
    }

    function createFullBackup() {
        return {
            // 配置文件说明（可纳入 git 版本管理 / 多机同步）
            schemaVersion: 2,
            appVersion: currentVersion,
            app: 'LocalNavigationPage',
            exportedAt: new Date().toISOString(),
            links: normalizeLinks(links),
            settings: getPersistentSettingsSnapshot()
        };
    }

    function formatBytes(size) {
        return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(size < 10240 ? 1 : 2)} KB`;
    }

    function restoreSettingsSnapshot(settings) {
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;

        const current = getAllSettings();
        // 新格式：settings 就是 lnp:settings 容器；老格式：key→rawString 散值
        // 这里一律按"已知 key 才合并"处理，避免脏数据写入
        const knownKeys = new Set(V1_KEYS_TO_MIGRATE);
        Object.entries(settings).forEach(([key, value]) => {
            if (!knownKeys.has(key) || value == null) return;
            // 老格式是字符串，尝试解析；新格式已是对象
            if (typeof value === 'string') {
                try { current[key] = JSON.parse(value); }
                catch { current[key] = value; }
            } else {
                current[key] = value;
            }
        });
        setAllSettings(current);
    }

    // 更新存储信息
    function updateStorageInfo() {
        const backupSize = new Blob([JSON.stringify(createFullBackup())]).size;

        // 更新存储信息面板的数据
        const storageLinksCount = document.getElementById('storage-links-count');
        const storageSize = document.getElementById('storage-size');
        const storageLastUpdate = document.getElementById('storage-last-update');
        
        if (storageLinksCount) storageLinksCount.textContent = links.length;
        
        if (storageSize) {
            storageSize.textContent = formatBytes(backupSize);
        }

        // 最后更新时间
        if (storageLastUpdate) {
            const lastUpdate = getSetting('lastUpdate', null);
            if (lastUpdate) {
                storageLastUpdate.textContent = new Date(lastUpdate).toLocaleString('zh-CN');
            } else {
                storageLastUpdate.textContent = '-';
            }
        }
    }
    window.updateStorageInfo = updateStorageInfo;

    // 导出/导入数据功能
    const exportDataBtn = document.getElementById('export-data');
    if (exportDataBtn) {
        exportDataBtn.addEventListener('click', () => {
            const dataStr = JSON.stringify(createFullBackup(), null, 2);
            const blob = new Blob([dataStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `navigation-backup-v2-${new Date().toISOString().split('T')[0]}.json`;
            a.click();
            URL.revokeObjectURL(url);
            setSetting('lastBackupTs', Date.now());
            showMessage('完整配置已导出');
        });
    }

    const importDataBtn = document.getElementById('import-data');
    const importFileInput = document.getElementById('import-file');
    if (importDataBtn && importFileInput) {
        importDataBtn.addEventListener('click', () => {
            importFileInput.click();
        });

        importFileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (event) => {
                try {
                    const data = JSON.parse(event.target.result);
                    // 备份来自更新版本时提示（数据仍尝试导入，但不保证兼容）
                    if (data.appVersion && compareVersions(String(data.appVersion), currentVersion) > 0) {
                        showMessage(`注意：备份由更新版本 v${data.appVersion} 导出，可能存在不兼容字段`, 'warning');
                    }
                    const hasLinks = data.links && Array.isArray(data.links);
                    const hasSettings = data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings);

                    // 导入是覆盖式：任何写入发生前先确认，避免误点丢数据
                    if (hasLinks || hasSettings) {
                        const incomingCount = hasLinks ? normalizeLinks(data.links).length : 0;
                        const scope = [hasSettings && '全部设置', hasLinks && (incomingCount + ' 条链接')].filter(Boolean).join(' + ');
                        if (!confirm(`导入将替换${scope}，当前 ${links.length} 条链接会被覆盖，继续？`)) {
                            showMessage('已取消导入', 'warning');
                            importFileInput.value = '';
                            return;
                        }

                        // 导入前自动备份当前配置（Flare 式安全网），失败不阻断导入。
                        // 必须在写入任何数据之前生成，否则备份里是新设置而不是导入前的状态。
                        try {
                            const auto = JSON.stringify(createFullBackup(), null, 2);
                            const autoBlob = new Blob([auto], { type: 'application/json' });
                            const autoUrl = URL.createObjectURL(autoBlob);
                            const autoA = document.createElement('a');
                            autoA.href = autoUrl;
                            autoA.download = 'navigation-auto-backup-' + new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19) + '.json';
                            autoA.click();
                            setTimeout(() => URL.revokeObjectURL(autoUrl), 2000);
                        } catch (e) { console.warn('自动备份失败', e); }
                    }

                    if (hasSettings) {
                        restoreSettingsSnapshot(data.settings);
                    }

                    if (hasLinks) {
                        links = normalizeLinks(data.links);
                        persistLinks();
                        restartStatusMonitor();
                    }

                    if (hasLinks || hasSettings) {
                        renderLinksByCategory(links);
                        renderLinksInSettingsIfVisible(links);
                        updateCategoryDatalist();
                        updateStorageInfo();
                        showMessage(hasSettings ? '完整配置已导入，正在刷新' : '链接数据已导入');
                        if (hasSettings) {
                            setTimeout(() => window.location.reload(), 700);
                        }
                    } else {
                        showMessage('无效的数据格式', 'error');
                    }
                } catch (err) {
                    showMessage('导入失败：' + err.message, 'error');
                }
            };
            reader.readAsText(file);
            importFileInput.value = '';
        });
    }

    // ============ 书签导入（P1-4）：Netscape HTML + CSV ============
    // 导出为浏览器书签 HTML（Netscape 格式，可直接导入 Chrome/Edge/Firefox）
    const exportBookmarksBtn = document.getElementById('export-bookmarks-btn');
    if (exportBookmarksBtn) {
        exportBookmarksBtn.addEventListener('click', () => {
            const byCategory = {};
            links.forEach(l => {
                const cat = l.category || '未分类';
                (byCategory[cat] ||= []).push(l);
            });
            const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            let html = '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n';
            Object.entries(byCategory).sort((a, b) => a[0].localeCompare(b[0], 'zh-CN')).forEach(([cat, items]) => {
                html += '    <DT><H3>' + esc(cat) + '</H3>\n    <DL><p>\n';
                items.forEach(l => {
                    const url = l.url || (l.urls && l.urls[0]?.address) || '';
                    if (!url || !/^https?:/i.test(url)) return;
                    html += '        <DT><A HREF="' + esc(url) + '">' + esc(l.name || '未命名') + '</A>\n';
                });
                html += '    </DL><p>\n';
            });
            html += '</DL><p>\n';
            const blob = new Blob([html], { type: 'text/html' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'navigation-bookmarks-' + new Date().toISOString().slice(0, 10) + '.html';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            showMessage('已导出为浏览器书签文件');
        });
    }

    const importBookmarksBtn = document.getElementById('import-bookmarks-btn');
    const importBookmarksFile = document.getElementById('import-bookmarks-file');
    if (importBookmarksBtn && importBookmarksFile) {
        importBookmarksBtn.addEventListener('click', () => importBookmarksFile.click());
        importBookmarksFile.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
                const text = await file.text();
                const isHtml = /\.html?$/i.test(file.name) || /^\s*<!DOCTYPE|<HTML/i.test(text);
                let imported;
                if (isHtml) imported = parseNetscapeBookmarks(text);
                else imported = parseCsvBookmarks(text);
                if (!imported.length) { showMessage('未在文件中找到可导入的书签'); importBookmarksFile.value = ''; return; }

                // 去重：按 URL 跳过已存在的链接
                const existingUrls = new Set(links.flatMap(l => getLinkUrls(l).map(u => u.address)));
                const newLinks = imported.filter(b => b.url && !existingUrls.has(b.url));
                const skipped = imported.length - newLinks.length;
                if (!newLinks.length) { showMessage(`导入完成：${skipped} 个已存在，跳过`); importBookmarksFile.value = ''; return; }

                // 追加到 links（分配新 ID）
                let maxId = links.reduce((m, l) => Math.max(m, Number(l.ID) || 0), 0);
                const toAdd = newLinks.map(b => normalizeLinks([{
                    name: b.name, url: b.url, category: b.category || '', tag: '', thumbnail: ''
                }])[0]).map(l => { l.ID = ++maxId; return l; });
                links = [...links, ...toAdd];
                persistLinks();
                restartStatusMonitor(); // 数组已换成新引用，探测循环必须跟着换
                renderLinksByCategory(links);
                renderRecentLinks(links);
                renderLinksInSettingsIfVisible(links);
                showMessage(`已导入 ${toAdd.length} 个书签${skipped ? `（${skipped} 个重复已跳过）` : ''}`);
            } catch (err) {
                console.error(err);
                showMessage('导入失败：文件格式无法解析', 'error');
            }
            importBookmarksFile.value = '';
        });
    }

    // 解析 Netscape 书签 HTML（浏览器通用导出格式）
    function parseNetscapeBookmarks(html) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const results = [];
        // 每个书签是 <DT><A HREF="..." ADD_DATE="...">名称</A>；所属分组由最近的 <H3> 或 <DL> 内的 <H1>/<H3> 决定
        // 简化：遍历 A 标签，向上找最近的 H3 作为分组
        const anchors = [...doc.querySelectorAll('a[href]')];
        for (const a of anchors) {
            const name = (a.textContent || '').trim();
            const url = a.getAttribute('href') || '';
            if (!name || !/^https?:/i.test(url)) continue;
            // 向上找最近的分组标题（H3）
            let node = a.parentElement;
            let category = '';
            while (node && !category) {
                const h3 = node.querySelector(':scope > h3, :scope > H3');
                // 注意：H3 通常是 DT 的子元素，与 A 同级
                node = node?.parentElement;
            }
            // 用更可靠方式：找最近的 H3 文本
            let walker = a;
            for (let i = 0; i < 10 && walker; i++) {
                const prev = walker.previousElementSibling;
                if (prev && /^H[1-3]$/i.test(prev.tagName)) { category = prev.textContent.trim(); break; }
                walker = walker.parentElement;
            }
            results.push({ name, url, category: category || '导入书签' });
        }
        return results;
    }

    // 解析 CSV：支持列 name,url,category(可选),tag(可选)；首行可为表头
    function parseCsvBookmarks(text) {
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (!lines.length) return [];
        const results = [];
        // 检测表头
        const first = parseCsvLine(lines[0]);
        const hasHeader = first.some(f => /^(name|url|category|tag|分组|标签)$/i.test(f));
        const startIdx = hasHeader ? 1 : 0;
        for (let i = startIdx; i < lines.length; i++) {
            const cols = parseCsvLine(lines[i]);
            const url = (cols[1] || '').trim();
            if (!url) continue;
            results.push({
                name: (cols[0] || url).trim(),
                url,
                category: (cols[2] || '').trim(),
                tag: (cols[3] || '').trim()
            });
        }
        return results;
    }
    // 简易 CSV 行解析（支持引号包裹）
    function parseCsvLine(line) {
        const out = [];
        let cur = '', inQ = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') { if (inQ && line[i+1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
            else if (ch === ',' && !inQ) { out.push(cur); cur = ''; }
            else cur += ch;
        }
        out.push(cur);
        return out;
    }

    // 清空全部链接（保留设置与分组名）
    const clearLinksBtn = document.getElementById('clear-links');
    if (clearLinksBtn) {
        clearLinksBtn.addEventListener('click', () => {
            if (!confirm(`确定要清空全部 ${links.length} 条链接吗？分组名和外观设置将保留。此操作不可恢复！`)) return;
            // 服务端默认拒绝「非空 → 空」，这里是用户明确要清空，带一次性放行标记
            window.allowEmptyNavigationSave = true;
            links = [];
            persistLinks();
            restartStatusMonitor();
            renderLinksByCategory(links);
            renderLinksInSettingsIfVisible(links);
            updateCategoryDatalist();
            updateStorageInfo();
            showMessage('已清空全部链接');
        });
    }

    // 清空全部分组（删除分组名，链接归入「未分类」）
    const clearGroupsBtn = document.getElementById('clear-groups');
    if (clearGroupsBtn) {
        clearGroupsBtn.addEventListener('click', () => {
            if (!confirm('确定要清空全部分组吗？所有链接将归入「未分类」，链接本身不会删除。')) return;
            saveCustomCategories([]);
            links = links.map(l => ({ ...l, category: '未分类' }));
            persistLinks();
            restartStatusMonitor();
            renderLinksByCategory(links);
            renderLinksInSettingsIfVisible(links);
            updateCategoryDatalist();
            updateStorageInfo();
            showMessage('已清空全部分组');
        });
    }

    // 清空自定义搜索引擎（恢复默认）
    const clearSearchEnginesBtn = document.getElementById('clear-search-engines');
    if (clearSearchEnginesBtn) {
        clearSearchEnginesBtn.addEventListener('click', () => {
            if (!confirm('确定要清空全部自定义搜索引擎吗？将恢复为默认的百度/Google/必应。')) return;
            setSetting('searchEngines', null);
            setSetting('defaultSearchEngine', '');
            if (typeof updateSearchButtons === 'function') updateSearchButtons();
            if (typeof renderSearchEngines === 'function') renderSearchEngines();
            showMessage('已清空搜索引擎，恢复默认');
        });
    }

    // 清空自定义顶栏按钮
    const clearCustomButtonsBtn = document.getElementById('clear-custom-buttons');
    if (clearCustomButtonsBtn) {
        clearCustomButtonsBtn.addEventListener('click', () => {
            if (!confirm('确定要清空全部自定义顶栏按钮吗？')) return;
            setSetting('topButtonSettings', { system: getSetting('topButtonSettings', {})?.system || {}, customButtons: [] });
            if (typeof applyTopButtonSettings === 'function') applyTopButtonSettings();
            showMessage('已清空自定义按钮');
        });
    }

    // 清空网络环境配置
    const clearNetworkEnvsBtn = document.getElementById('clear-network-envs');
    if (clearNetworkEnvsBtn) {
        clearNetworkEnvsBtn.addEventListener('click', () => {
            if (!confirm('确定要清空全部网络环境配置吗？')) return;
            setSetting('networkEnvironments', []);
            setSetting('activeNetworkEnvironment', '');
            showMessage('已清空网络环境');
        });
    }

    // 清零访问统计 + 最近使用
    const clearVisitStatsBtn = document.getElementById('clear-visit-stats');
    if (clearVisitStatsBtn) {
        clearVisitStatsBtn.addEventListener('click', () => {
            if (!confirm('确定要清零访问统计与最近使用记录吗？')) return;
            setSetting('linkVisitCounts', {});
            setSetting('recentLinks', {});
            setSetting('lastUsedLinkUrls', {});
            if (typeof renderVisitStats === 'function') renderVisitStats();
            if (typeof renderLinksByCategory === 'function') renderLinksByCategory(links);
            showMessage('已清零访问统计');
        });
    }

    // 清空搜索历史
    const clearSearchHistoryBtn = document.getElementById('clear-search-history');
    if (clearSearchHistoryBtn) {
        clearSearchHistoryBtn.addEventListener('click', () => {
            setSetting('searchHistory', []);
            showMessage('已清空搜索历史');
        });
    }

    // 清除缓存
    const clearCacheBtn = document.getElementById('clear-cache');
    if (clearCacheBtn) {
        clearCacheBtn.addEventListener('click', () => {
            if (confirm('确定要清除全部缓存吗？将清除探测状态、天气缓存、AI 模型缓存等，页面将刷新。')) {
                // 只清缓存类 key，不清用户数据
                const cacheKeys = ['linkStatusCache', 'weatherCache', 'versionCheckCache', 'lnp:aiModelCache', 'lnp:catalogCache'];
                localStorage.removeItem('lnp:linkStatusCache');
                const s = JSON.parse(localStorage.getItem('lnp:settings') || '{}');
                cacheKeys.forEach(k => delete s[k]);
                localStorage.setItem('lnp:settings', JSON.stringify(s));
                showMessage('缓存已清除，即将刷新…');
                setTimeout(() => window.location.reload(), 600);
            }
        });
    }

    // 重置所有
    const resetAllBtn = document.getElementById('reset-all');
    if (resetAllBtn) {
        resetAllBtn.addEventListener('click', () => {
            if (confirm('确定要重置所有设置和数据吗？此操作不可恢复！')) {
                localStorage.clear();
                links = normalizeLinks(bundledLinks.length ? bundledLinks : fallbackLinks);
                restartStatusMonitor();
                renderLinksByCategory(links);
                renderLinksInSettingsIfVisible(links);
                updateCategoryDatalist();
                updateStorageInfo();
                showMessage('已重置所有设置');
            }
        });
    }

    // 版本检测功能
    const currentVersion = '1.99.1';
    document.getElementById('current-version').textContent = currentVersion;
    
    function renderVersionStatus(latestVersion) {
        const statusEl = document.getElementById('version-check-status');
        if (!statusEl || !latestVersion) return;

        if (compareVersions(latestVersion, currentVersion) > 0) {
            statusEl.innerHTML = `
                <a href="https://github.com/LceAn/LocalNavigationPage/releases/latest" target="_blank"
                   style="color: var(--accent-color); text-decoration: none; display: inline-flex; align-items: center; gap: 6px;">
                    <i class="ri-arrow-up-line"></i>
                    <span>发现新版本 ${escapeHTML(latestVersion)}，点击更新</span>
                </a>
            `;
        } else {
            statusEl.innerHTML = '<span style="color: var(--text-tertiary);"><i class="ri-check-line"></i> 已是最新版本</span>';
        }
    }

    // 渲染「检测失败 / 暂时无法检查」状态，并提供手动重试按钮（§4.4 超时兜底）
    function renderVersionCheckFailed(message) {
        const statusEl = document.getElementById('version-check-status');
        if (!statusEl) return;
        statusEl.innerHTML =
            `<span style="color: var(--text-tertiary); display: inline-flex; align-items: center; gap: 6px;">` +
            `<i class="ri-error-warning-line"></i> ${escapeHTML(message)}` +
            `</span>` +
            `<button type="button" id="retry-version-check" style="margin-left: 8px; background: none; border: 1px solid var(--bg-tertiary); border-radius: var(--rounded-full); padding: 2px 10px; font-size: 12px; color: var(--primary-color); cursor: pointer;">重试</button>`;
        const retryBtn = document.getElementById('retry-version-check');
        if (retryBtn) retryBtn.addEventListener('click', runVersionCheckNow);
    }

    let versionCheckController = null;
    function runVersionCheckNow() {
        // 超时兜底：8 秒未返回则中止并提示，避免永久停留在"检查更新中..."
        if (versionCheckController) { try { versionCheckController.abort(); } catch (_) {} }
        versionCheckController = ('AbortController' in window) ? new AbortController() : null;
        const timeoutId = window.setTimeout(() => {
            if (versionCheckController) { try { versionCheckController.abort(); } catch (_) {} }
        }, 8000);

        fetch('https://api.github.com/repos/LceAn/LocalNavigationPage/releases/latest',
            versionCheckController ? { signal: versionCheckController.signal } : {})
            .then(response => response.json())
            .then(data => {
                const latestVersion = String(data.tag_name || '').replace(/^v/i, '');
                if (!latestVersion) throw new Error('版本数据为空');
                setSetting('versionCheckCache', {
                    latestVersion,
                    checkedAt: Date.now()
                });
                renderVersionStatus(latestVersion);
            })
            .catch(error => {
                console.error('版本检测失败:', error);
                const isTimeout = error && (error.name === 'AbortError');
                renderVersionCheckFailed(isTimeout ? '暂时无法检查更新' : '检测失败');
            })
            .finally(() => {
                window.clearTimeout(timeoutId);
                versionCheckController = null;
            });
    }

    function scheduleVersionCheck() {
        const cached = getSetting('versionCheckCache', null);
        const sixHours = 6 * 60 * 60 * 1000;
        if (cached?.latestVersion && Date.now() - cached.checkedAt < sixHours) {
            renderVersionStatus(cached.latestVersion);
            return;
        }

        if ('requestIdleCallback' in window) {
            window.requestIdleCallback(runVersionCheckNow, { timeout: 3000 });
        } else {
            window.setTimeout(runVersionCheckNow, 1200);
        }
    }

    scheduleVersionCheck();
    
    // 版本号比较函数
    function compareVersions(v1, v2) {
        const parts1 = v1.split('.').map(Number);
        const parts2 = v2.split('.').map(Number);
        for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
            const num1 = parts1[i] || 0;
            const num2 = parts2[i] || 0;
            if (num1 > num2) return 1;
            if (num1 < num2) return -1;
        }
        return 0;
    }

    // 主题选择功能
    const themeOptions = document.querySelectorAll('.theme-option');
    const savedTheme = getSetting('theme', 'light');

    themeOptions.forEach(option => {
        option.classList.toggle('selected', option.dataset.theme === savedTheme);
        // §5.3：自定义可点 div 补 ARIA + 可聚焦，便于屏幕阅读器与键盘
        option.setAttribute('role', 'button');
        option.setAttribute('tabindex', '0');
        option.setAttribute('aria-label', option.textContent.trim());
        option.setAttribute('aria-pressed', String(option.dataset.theme === savedTheme));
        option.addEventListener('click', () => applyThemeOption(option));
        // 键盘可达：Enter / Space 触发与点击相同的效果
        option.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                applyThemeOption(option);
            }
        });
    });

    function applyThemeOption(option) {
            themeOptions.forEach(item => {
                item.classList.toggle('selected', item === option);
                item.setAttribute('aria-pressed', String(item === option));
            });
            const theme = option.dataset.theme;
            setSetting('theme', theme);

            const body = document.body;
            if (theme === 'dark') {
                body.classList.add('dark-mode');
            } else if (theme === 'light') {
                body.classList.remove('dark-mode');
            } else if (theme === 'auto') {
                if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
                    body.classList.add('dark-mode');
                } else {
                    body.classList.remove('dark-mode');
                }
            }
            const isDark = body.classList.contains('dark-mode');
            setSetting('darkMode', isDark ? 'enabled' : 'disabled');
            const themeIcon = document.getElementById('theme-icon');
            if (themeIcon) {
                themeIcon.classList.toggle('ri-sun-line', !isDark);
                themeIcon.classList.toggle('ri-moon-line', isDark);
            }
            showMessage('主题已切换');
    }

    // 网站标题设置
    const siteTitleInput = document.getElementById('site-title-input');
    const savedTitle = getSetting('siteTitle', '我的导航');
    siteTitleInput.value = savedTitle;
    document.querySelector('.page-header h1').textContent = savedTitle;

    // i18n:应用语言到主要静态文案(起步覆盖,逐步扩大)
    {
        const lang = getSetting('language', 'zh-CN');
        if (lang !== 'zh-CN') {
            document.title = (typeof t === 'function') ? t('我的导航') : document.title;
            const searchInput2 = document.getElementById('search-input');
            if (searchInput2) searchInput2.placeholder = (typeof t === 'function') ? t('输入搜索词') : searchInput2.placeholder;
        }
    }
    document.title = savedTitle;

    siteTitleInput.addEventListener('input', function() {
        const title = this.value.trim() || '我的导航';
        document.querySelector('.page-header h1').textContent = title;
        document.title = title;
        setSetting('siteTitle', title);
    });

    const showHomeTitleToggle = document.getElementById('show-home-title');
    const showHomeInfoToggle = document.getElementById('show-home-info');
    const showHomeSearchToggle = document.getElementById('show-home-search');

    function syncHomeFeatureControls(settings = loadHomeFeatureSettings()) {
        if (showHomeTitleToggle) showHomeTitleToggle.checked = settings.showTitle !== false;
        if (showHomeInfoToggle) showHomeInfoToggle.checked = settings.showInfoBar !== false;
        if (showHomeSearchToggle) showHomeSearchToggle.checked = settings.showSearch !== false;
    }

    function updateHomeFeatureSettings(patch, message) {
        const settings = { ...loadHomeFeatureSettings(), ...patch };
        saveHomeFeatureSettings(settings);
        applyHomeFeatureSettings(settings);
        syncHomeFeatureControls(settings);
        if (message) showMessage(message);
    }

    syncHomeFeatureControls();
    applyHomeFeatureSettings();

    if (showHomeTitleToggle) {
        showHomeTitleToggle.addEventListener('change', function() {
            updateHomeFeatureSettings(
                { showTitle: this.checked },
                this.checked ? '已显示首页标题' : '已隐藏首页标题'
            );
        });
    }

    if (showHomeInfoToggle) {
        showHomeInfoToggle.addEventListener('change', function() {
            updateHomeFeatureSettings(
                { showInfoBar: this.checked },
                this.checked ? '已显示首页信息条' : '已隐藏首页信息条'
            );
        });
    }

    if (showHomeSearchToggle) {
        showHomeSearchToggle.addEventListener('change', function() {
            updateHomeFeatureSettings(
                { showSearch: this.checked },
                this.checked ? '已显示搜索框' : '已隐藏搜索框'
            );
        });
    }

    // 首页视觉设置
    const homeBackgroundStyleSelect = document.getElementById('home-background-style');
    const homeGlassEffectToggle = document.getElementById('home-glass-effect');
    const homeLiquidEffectToggle = document.getElementById('home-liquid-effect');
    const homeDeepShadowToggle = document.getElementById('home-deep-shadow');
    const homeBlurStrengthInput = document.getElementById('home-blur-strength');
    const homeBlurValue = document.getElementById('home-blur-value');
    const homeVisualClassNames = [
        'homepage-background-tide',
        'homepage-background-clean',
        'homepage-background-soft',
        'homepage-background-mesh',
        'homepage-background-focus',
        'home-glass-enabled',
        'home-liquid-enabled',
        'home-shadow-deep'
    ];
    const defaultHomeVisualSettings = {
        backgroundStyle: 'tide',
        glassEffect: true,
        liquidEffect: false,
        deepShadow: false,
        blurStrength: 12
    };

    function loadHomeVisualSettings() {
        const saved = getSetting('homeVisualSettings', {}) || {};
        const settings = { ...defaultHomeVisualSettings, ...saved };
        if (!['tide', 'clean', 'soft', 'mesh', 'focus'].includes(settings.backgroundStyle)) {
            settings.backgroundStyle = defaultHomeVisualSettings.backgroundStyle;
        }
        const blurStrength = Number.parseInt(settings.blurStrength, 10);
        settings.blurStrength = Number.isFinite(blurStrength)
            ? Math.min(24, Math.max(0, blurStrength))
            : defaultHomeVisualSettings.blurStrength;
        settings.glassEffect = settings.glassEffect !== false;
        settings.liquidEffect = Boolean(settings.liquidEffect);
        settings.deepShadow = Boolean(settings.deepShadow);
        return settings;
    }

    function saveHomeVisualSettings(settings) {
        setSetting('homeVisualSettings', settings);
    }

    function applyHomeVisualSettings(settings = loadHomeVisualSettings()) {
        const body = document.body;
        body.classList.remove(...homeVisualClassNames);
        body.classList.add(`homepage-background-${settings.backgroundStyle}`);
        body.classList.toggle('home-glass-enabled', settings.glassEffect);
        body.classList.toggle('home-liquid-enabled', settings.liquidEffect);
        body.classList.toggle('home-shadow-deep', settings.deepShadow);
        document.documentElement.style.setProperty('--home-glass-blur', `${settings.blurStrength}px`);
        if (homeBlurValue) {
            homeBlurValue.textContent = `${settings.blurStrength}px`;
        }
    }

    // 缩略图与原选择框共用选项、变更事件及设置存储。选项加载成功后再隐藏原控件。
    function createBackgroundChoices(select) {
        if (!select?.options?.length) return [];
        const group = document.createElement('div');
        group.className = 'background-options';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', select.getAttribute('aria-label'));
        const choices = Array.from(select.options, option => {
            const button = document.createElement('button');
            button.className = 'background-option';
            button.type = 'button';
            button.dataset.scene = option.value;
            const preview = document.createElement('span');
            preview.className = 'background-preview';
            preview.setAttribute('aria-hidden', 'true');
            const check = document.createElement('i');
            check.className = 'ri-check-line';
            preview.append(check);
            button.append(preview, option.textContent);
            button.addEventListener('click', () => {
                if (select.value === option.value) return;
                select.value = option.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            });
            group.append(button);
            return button;
        });
        select.after(group);
        select.hidden = true;
        return choices;
    }

    const backgroundChoices = createBackgroundChoices(homeBackgroundStyleSelect);
    function syncHomeVisualControls(settings = loadHomeVisualSettings()) {
        if (homeBackgroundStyleSelect) homeBackgroundStyleSelect.value = settings.backgroundStyle;
        backgroundChoices.forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.scene === settings.backgroundStyle));
        });
        if (homeGlassEffectToggle) homeGlassEffectToggle.checked = settings.glassEffect;
        if (homeLiquidEffectToggle) homeLiquidEffectToggle.checked = settings.liquidEffect;
        if (homeDeepShadowToggle) homeDeepShadowToggle.checked = settings.deepShadow;
        if (homeBlurStrengthInput) homeBlurStrengthInput.value = settings.blurStrength;
        if (homeBlurValue) homeBlurValue.textContent = `${settings.blurStrength}px`;
    }

    function updateHomeVisualSettings(patch, message) {
        const settings = { ...loadHomeVisualSettings(), ...patch };
        saveHomeVisualSettings(settings);
        applyHomeVisualSettings(settings);
        syncHomeVisualControls(settings);
        if (message) showMessage(message);
    }

    applyHomeVisualSettings();
    syncHomeVisualControls();

    if (homeBackgroundStyleSelect) {
        homeBackgroundStyleSelect.addEventListener('change', function() {
            updateHomeVisualSettings({ backgroundStyle: this.value }, '已更新首页背景');
        });
    }

    if (homeGlassEffectToggle) {
        homeGlassEffectToggle.addEventListener('change', function() {
            updateHomeVisualSettings({ glassEffect: this.checked }, this.checked ? '已启用首页玻璃质感' : '已关闭首页玻璃质感');
        });
    }

    if (homeLiquidEffectToggle) {
        homeLiquidEffectToggle.addEventListener('change', function() {
            updateHomeVisualSettings({ liquidEffect: this.checked }, this.checked ? '已启用液态背景' : '已关闭液态背景');
        });
    }

    if (homeDeepShadowToggle) {
        homeDeepShadowToggle.addEventListener('change', function() {
            updateHomeVisualSettings({ deepShadow: this.checked }, this.checked ? '已增强首页阴影' : '已恢复柔和阴影');
        });
    }

    if (homeBlurStrengthInput) {
        homeBlurStrengthInput.addEventListener('input', function() {
            const blurStrength = Number.parseInt(this.value, 10) || 0;
            document.documentElement.style.setProperty('--home-glass-blur', `${blurStrength}px`);
            if (homeBlurValue) {
                homeBlurValue.textContent = `${blurStrength}px`;
            }
        });
        homeBlurStrengthInput.addEventListener('change', function() {
            updateHomeVisualSettings({ blurStrength: Number.parseInt(this.value, 10) || 0 }, '已更新玻璃模糊强度');
        });
    }

    // 布局选项功能
    // 旧「紧凑模式」开关已于 1.38.0 并入「首页显示密度 → 极紧凑」（见 links-data.js loadHomeLayoutSettings 迁移）
    const showThumbnailsToggle = document.getElementById('show-thumbnails');
    const enableAnimationsToggle = document.getElementById('enable-animations');

    function applyAnimationSetting(enabled) {
        document.body.classList.toggle('animations-off', !enabled);
        document.body.style.setProperty('--transition-fast', enabled ? '0.15s' : '0s');
        document.body.style.setProperty('--transition-normal', enabled ? '0.25s' : '0s');
    }

    // 显示缩略图功能
    if (showThumbnailsToggle) {
        function applyThumbnailSetting(show) {
            const thumbnails = document.querySelectorAll('.link-card-thumbnail');
            thumbnails.forEach(thumb => {
                if (show) {
                    thumb.style.display = '';
                } else {
                    thumb.style.display = 'none';
                }
            });
        }

        showThumbnailsToggle.addEventListener('change', function() {
            setSetting('showThumbnails', this.checked);
            applyThumbnailSetting(this.checked);
            showMessage(this.checked ? '已显示缩略图' : '已隐藏缩略图');
        });
        showThumbnailsToggle.checked = getSetting('showThumbnails', true) !== false;
        // 初始化应用缩略图设置
        applyThumbnailSetting(showThumbnailsToggle.checked);
    }

    // 显示最近使用快捷行
    const showRecentLinksToggle = document.getElementById('show-recent-links');
    if (showRecentLinksToggle) {
        function applyRecentLinksSetting(show) {
            const container = document.getElementById('recent-links');
            if (container && !show) {
                container.hidden = true;
            } else if (container && show && typeof links !== 'undefined') {
                renderRecentLinks(links);
            }
        }
        showRecentLinksToggle.checked = getSetting('showRecentLinks', true) !== false;
        applyRecentLinksSetting(showRecentLinksToggle.checked);
        showRecentLinksToggle.addEventListener('change', function() {
            setSetting('showRecentLinks', this.checked);
            applyRecentLinksSetting(this.checked);
            showMessage(this.checked ? '已显示最近使用' : '已隐藏最近使用');
        });
    }

    // 搜索按钮图标模式（仅图标 / 图标+文字 / 仅文字）
    const searchButtonIconModeSelect = document.getElementById('search-button-icon-mode');
    if (searchButtonIconModeSelect) {
        searchButtonIconModeSelect.value = getSearchButtonIconMode();
        searchButtonIconModeSelect.addEventListener('change', function() {
            setSetting('searchButtonIconMode', this.value);
            updateSearchButtons();
            const labels = { 'text': '仅文字', 'logo': '仅图标', 'logo-text': '图标 + 文字' };
            showMessage('搜索按钮图标：' + (labels[this.value] || ''));
        });
    }

    // 引擎按钮展示方式（全部 / 只显示当前 / 隐藏）
    const searchEngineDisplaySelect = document.getElementById('search-engine-display');
    if (searchEngineDisplaySelect) {
        searchEngineDisplaySelect.value = getSearchEngineDisplay();
        searchEngineDisplaySelect.addEventListener('change', function() {
            setSetting('searchEngineDisplay', this.value);
            updateSearchButtons();
            const labels = { all: '全部显示', single: '只显示当前引擎', hidden: '隐藏按钮' };
            showMessage('搜索引擎按钮：' + (labels[this.value] || ''));
        });
    }

    if (enableAnimationsToggle) {
        enableAnimationsToggle.checked = getSetting('enableAnimations', true) !== false;
        applyAnimationSetting(enableAnimationsToggle.checked);
        enableAnimationsToggle.addEventListener('change', function() {
            applyAnimationSetting(this.checked);
            setSetting('enableAnimations', this.checked);
            showMessage(this.checked ? '已启用动画' : '已禁用动画');
        });
    }

    // ================================
    // 新增设置功能
    // ================================
    
    // 页面位置设置
    const pagePositionSelect = document.getElementById('page-position-select');
    if (pagePositionSelect) {
        const savedPosition = getSetting('contentPosition', 'default');
        pagePositionSelect.value = savedPosition;

        applyContentPosition(savedPosition);

        pagePositionSelect.addEventListener('change', function() {
            const position = applyContentPosition(this.value);
            setSetting('contentPosition', position);
            window.refreshLayoutMenu?.();
            
            let message = '';
            switch(position) {
                case 'top': message = '内容已切换为靠上布局'; break;
                case 'default': message = '内容已切换为标准布局'; break;
                case 'bottom': message = '内容已切换为靠下布局'; break;
            }
            showMessage(message);
        });
    }

    // 搜索框布局
    const SEARCH_LAYOUTS = ['default', 'left-rail', 'right-rail', 'top-bar', 'bottom-bar', 'hero'];
    function applySearchLayout(layout = 'default') {
        const selected = SEARCH_LAYOUTS.includes(layout) ? layout : 'default';
        SEARCH_LAYOUTS.forEach(name => document.body.classList.toggle(`search-layout-${name}`, name === selected));
        return selected;
    }
    const searchLayoutSelect = document.getElementById('search-layout-select');
    if (searchLayoutSelect) {
        const savedLayout = applySearchLayout(getSetting('searchLayout', 'default'));
        searchLayoutSelect.value = savedLayout;
        searchLayoutSelect.addEventListener('change', function() {
            const layout = applySearchLayout(this.value);
            setSetting('searchLayout', layout);
            showMessage('已切换搜索框布局');
        });
    }

    // 搜索框视觉样式
    const SEARCH_BOX_STYLES = ['glass', 'solid', 'outline', 'minimal', 'square'];
    function applySearchBoxStyle(style = 'glass') {
        const selected = SEARCH_BOX_STYLES.includes(style) ? style : 'glass';
        SEARCH_BOX_STYLES.forEach(name => document.body.classList.toggle(`search-style-${name}`, name === selected));
        return selected;
    }
    window.applySearchBoxStyle = applySearchBoxStyle;
    const searchBoxStyleSelect = document.getElementById('search-box-style');
    if (searchBoxStyleSelect) {
        const savedStyle = applySearchBoxStyle(getSetting('searchBoxStyle', 'glass'));
        searchBoxStyleSelect.value = savedStyle;
        searchBoxStyleSelect.addEventListener('change', function() {
            const style = applySearchBoxStyle(this.value);
            setSetting('searchBoxStyle', style);
            const labels = { glass: '玻璃胶囊', solid: '纯色卡片', outline: '描边轻量', minimal: '下划线极简', square: '方角紧凑' };
            showMessage('搜索框样式：' + (labels[style] || ''));
        });
    }

    // 快捷方式面板：布局 + 材质
    const SHORTCUT_PANEL_LAYOUTS = ['cards', 'list', 'tiles'];
    const SHORTCUT_PANEL_SURFACES = ['glass', 'solid', 'plain'];
    function applyShortcutPanelLayout(value = 'cards') {
        const selected = SHORTCUT_PANEL_LAYOUTS.includes(value) ? value : 'cards';
        SHORTCUT_PANEL_LAYOUTS.forEach(name => document.body.classList.toggle(`panel-layout-${name}`, name === selected));
        return selected;
    }
    function applyShortcutPanelSurface(value = 'glass') {
        const selected = SHORTCUT_PANEL_SURFACES.includes(value) ? value : 'glass';
        SHORTCUT_PANEL_SURFACES.forEach(name => document.body.classList.toggle(`panel-surface-${name}`, name === selected));
        return selected;
    }
    window.applyShortcutPanelLayout = applyShortcutPanelLayout;
    window.applyShortcutPanelSurface = applyShortcutPanelSurface;

    const panelLayoutSelect = document.getElementById('shortcut-panel-layout');
    const panelLayoutChoices = Array.from(document.querySelectorAll('[data-panel-layout]'));
    function syncPanelLayoutChoices(value) {
        panelLayoutChoices.forEach(button => {
            const active = button.dataset.panelLayout === value;
            button.classList.toggle('active', active);
            button.setAttribute('aria-checked', active ? 'true' : 'false');
        });
    }
    if (panelLayoutSelect) {
        const initialLayout = applyShortcutPanelLayout(getSetting('shortcutPanelLayout', 'cards'));
        panelLayoutSelect.value = initialLayout;
        syncPanelLayoutChoices(initialLayout);
        panelLayoutSelect.addEventListener('change', function () {
            const layout = applyShortcutPanelLayout(this.value);
            setSetting('shortcutPanelLayout', layout);
            syncPanelLayoutChoices(layout);
            const labels = { cards: '卡片网格', list: '紧凑列表', tiles: '图标磁贴' };
            showMessage('快捷方式面板：' + (labels[layout] || ''));
        });
        // 可视化选项卡：点击即走同一条 change 链路，active 态由 sync 统一维护
        panelLayoutChoices.forEach(button => {
            button.addEventListener('click', () => {
                if (panelLayoutSelect.value === button.dataset.panelLayout) return;
                panelLayoutSelect.value = button.dataset.panelLayout;
                panelLayoutSelect.dispatchEvent(new Event('change'));
            });
        });
    }

    // 链接打开方式：新标签页 / 当前页面（卡片、线路按钮、最近使用、主机页统一跟随）
    const linkOpenModeSelect = document.getElementById('link-open-mode');
    if (linkOpenModeSelect) {
        linkOpenModeSelect.value = getLinkOpenMode();
        linkOpenModeSelect.addEventListener('change', function () {
            setSetting('linkOpenMode', this.value === 'current' ? 'current' : 'new-tab');
            refreshLinkOpenTargets();
            showMessage('链接打开方式：' + (this.value === 'current' ? '当前页面' : '新标签页'));
        });
    }

    const panelSurfaceSelect = document.getElementById('shortcut-panel-surface');    if (panelSurfaceSelect) {
        panelSurfaceSelect.value = applyShortcutPanelSurface(getSetting('shortcutPanelSurface', 'glass'));
        panelSurfaceSelect.addEventListener('change', function () {
            const surface = applyShortcutPanelSurface(this.value);
            setSetting('shortcutPanelSurface', surface);
            const labels = { glass: '玻璃', solid: '纯色', plain: '无框' };
            showMessage('面板材质：' + (labels[surface] || ''));
        });
    }

    // 分组显示：按分类出标题并可折叠；关掉退回单一网格
    const shortcutGroupingSelect = document.getElementById('shortcut-grouping');
    if (shortcutGroupingSelect) {
        const currentGrouping = getSetting('shortcutGrouping', 'grouped') === 'flat' ? 'flat' : 'grouped';
        shortcutGroupingSelect.value = currentGrouping;
        shortcutGroupingSelect.addEventListener('change', function () {
            const grouping = this.value === 'flat' ? 'flat' : 'grouped';
            setSetting('shortcutGrouping', grouping);
            renderLinksByCategory(links);
            showMessage(grouping === 'grouped' ? '快捷方式按分组显示' : '快捷方式改为平铺显示');
        });
    }

    // 多设备同服务合并（仅展示层）：数据层仍是多条，右键可切换设备打开
    const mergeDeviceSelect = document.getElementById('merge-device-items');
    if (mergeDeviceSelect) {
        mergeDeviceSelect.value = getSetting('mergeDeviceItems', true) === false ? 'off' : 'on';
        mergeDeviceSelect.addEventListener('change', function () {
            setSetting('mergeDeviceItems', this.value !== 'off');
            renderLinksByCategory(links);
            showMessage(this.value === 'off' ? '每台设备的服务独立显示' : '同服务多设备已合并为一张卡片');
        });
    }

    // 快捷方式搜索：并入主搜索框 / 保留面板内独立搜索框；合并模式的回车行为
    {
        const searchModeSel = document.getElementById('shortcut-search-mode');
        if (searchModeSel) {
            searchModeSel.value = getSetting('shortcutSearchMode', 'merged') === 'separate' ? 'separate' : 'merged';
            searchModeSel.addEventListener('change', () => {
                setSetting('shortcutSearchMode', searchModeSel.value);
                if (enterSel) enterSel.disabled = searchModeSel.value === 'separate';
                window.applyUnifiedSearchMode?.();
                showMessage(searchModeSel.value === 'merged' ? '已与首页同步关键词' : '已独立保存关键词');
            });
        }
        const enterSel = document.getElementById('shortcut-search-enter');
        if (enterSel) {
            enterSel.disabled = searchModeSel?.value === 'separate';
            enterSel.value = getSetting('shortcutSearchEnter', 'open-first') === 'web' ? 'web' : 'open-first';
            enterSel.addEventListener('change', () => {
                setSetting('shortcutSearchEnter', enterSel.value);
                window.applyUnifiedSearchMode?.();
                showMessage(enterSel.value === 'web' ? '回车仍执行网页搜索' : '回车打开首个匹配结果');
            });
        }
    }

    // 首页布局设置（密度）
    const homeDensitySelect = document.getElementById('home-density-select');


    // 在线状态探测频率：变更即时生效（重启监控循环）
    {
        const probeSelect = document.getElementById('probe-interval-select');
        if (probeSelect) {
            probeSelect.value = String(getProbeIntervalMs());
            probeSelect.addEventListener('change', () => {
                setSetting('probeIntervalMs', Number(probeSelect.value));
                startStatusMonitor(links);
                showMessage(Number(probeSelect.value) === 0 ? '已关闭在线状态探测' : '探测频率已更新');
            });
        }
    }

    // 自定义 CSS：注入 <style>，实时生效并持久化
    function applyCustomCss(css) {
        let el = document.getElementById('custom-user-css');
        if (!el) {
            el = document.createElement('style');
            el.id = 'custom-user-css';
            document.head.appendChild(el);
        }
        el.textContent = String(css || '');
    }
    window.applyCustomCss = applyCustomCss;
    {
        const cssBox = document.getElementById('custom-css-input');
        if (cssBox) {
            cssBox.value = getSetting('customCss', '');
            applyCustomCss(cssBox.value);
            let cssDebounce = null;
            cssBox.addEventListener('input', () => {
                clearTimeout(cssDebounce);
                cssDebounce = setTimeout(() => {
                    applyCustomCss(cssBox.value);
                    setSetting('customCss', cssBox.value);
                }, 400);
            });
        } else {
            applyCustomCss(getSetting('customCss', ''));
        }
    }

    // 主题色板:预设主色,写 :root / .dark-mode 主色变量(color-mix 派生色自动联动)
    const PRIMARY_PRESETS = [
        { id: 'indigo',  name: '靛蓝', light: 'oklch(62% 0.19 268)', dark: 'oklch(73% 0.14 268)', rgbLight: '93 95 239',   rgbDark: '129 140 248' },
        { id: 'violet',  name: '紫',   light: 'oklch(60% 0.20 300)', dark: 'oklch(72% 0.15 300)', rgbLight: '124 77 255',  rgbDark: '167 139 250' },
        { id: 'teal',    name: '青',   light: 'oklch(64% 0.13 195)', dark: 'oklch(74% 0.11 195)', rgbLight: '13 148 166',  rgbDark: '103 198 212' },
        { id: 'green',   name: '绿',   light: 'oklch(64% 0.16 150)', dark: 'oklch(74% 0.13 150)', rgbLight: '34 160 94',   rgbDark: '110 200 150' },
        { id: 'orange',  name: '橙',   light: 'oklch(70% 0.16 55)',  dark: 'oklch(78% 0.13 55)',  rgbLight: '235 130 52',  rgbDark: '246 166 90' },
        { id: 'pink',    name: '粉',   light: 'oklch(66% 0.19 350)', dark: 'oklch(75% 0.15 350)', rgbLight: '225 60 130',  rgbDark: '240 130 170' },
        { id: 'red',     name: '红',   light: 'oklch(60% 0.20 25)',  dark: 'oklch(70% 0.16 25)',  rgbLight: '220 60 60',   rgbDark: '235 110 110' },
        { id: 'blue',    name: '蓝',   light: '#196be4', dark: '#7fb7ff', rgbLight: '25 107 228', rgbDark: '127 183 255' }
    ];

    function applyCustomPrimary(id) {
        const preset = PRIMARY_PRESETS.find(p => p.id === id);
        let el = document.getElementById('custom-primary-css');
        if (!preset) {
            el?.remove();
            return;
        }
        if (!el) {
            el = document.createElement('style');
            el.id = 'custom-primary-css';
            document.head.appendChild(el);
        }
        el.textContent = [
            ':root { --primary-color: ' + preset.light + '; --primary-rgb: ' + preset.rgbLight + '; --primary-dark: ' + preset.dark + '; }',
            '.dark-mode { --primary-color: ' + preset.dark + '; --primary-rgb: ' + preset.rgbDark + '; --primary-dark: ' + preset.light + '; }'
        ].join('\n');

        // 浏览器外壳主题色跟随主色(移动端状态栏)
        const metaLight = document.querySelector('meta[name="theme-color"]:not([media])');
        const metaDark = document.querySelector('meta[name="theme-color"][media]');
        if (metaLight) metaLight.content = preset.light;
        if (metaDark) metaDark.content = preset.dark;
    }

    {
        const swatches = document.getElementById('theme-swatches');
        if (swatches) {
            const saved = getSetting('customPrimary', 'blue');
            swatches.innerHTML = PRIMARY_PRESETS.map(p =>
                '<button type="button" class="theme-swatch" data-preset="' + p.id + '" title="' + p.name +
                '" aria-label="主题色 ' + p.name + '"><span class="swatch-dot" style="background:' + p.light + '"></span><span class="swatch-name">' + p.name + (p.id === 'blue' ? '（默认）' : '') + '</span></button>'
            ).join('');
            applyCustomPrimary(saved);
            const buttons = swatches.querySelectorAll('.theme-swatch');
            const updateSwatches = id => buttons.forEach(button => {
                const active = button.dataset.preset === id;
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
            });
            updateSwatches(saved);
            buttons.forEach(btn => {
                btn.addEventListener('click', () => {
                    const id = btn.dataset.preset;
                    applyCustomPrimary(id);
                    setSetting('customPrimary', id);
                    updateSwatches(id);
                    showMessage('主题色已切换');
                });
            });
        }
    }

    // 自定义 JS:页面加载后执行一次（随设置备份导出）
    {
        const jsBox = document.getElementById('custom-js-input');
        const runCustomJs = (code) => {
            const safe = String(code || '').trim();
            if (!safe) return;
            try { new Function(safe)(); }
            catch (err) { console.warn('[lnp] 自定义 JS 执行失败', err); }
        };
        if (jsBox) {
            jsBox.value = getSetting('customJs', '');
            let jsDebounce = null;
            jsBox.addEventListener('input', () => {
                clearTimeout(jsDebounce);
                jsDebounce = setTimeout(() => {
                    setSetting('customJs', jsBox.value);
                    runCustomJs(jsBox.value);
                }, 600);
            });
        }
        runCustomJs(getSetting('customJs', ''));
    }

    // 界面语言(刷新生效——静态文案分布广,一次性重载最可靠)
    {
        const langSel = document.getElementById('language-select');
        if (langSel) {
            langSel.value = getSetting('language', 'zh-CN');
            langSel.addEventListener('change', () => {
                setSetting('language', langSel.value);
                showMessage('Language changed — reloading…');
                setTimeout(() => window.location.reload(), 500);
            });
        }
    }

    // 链接图标：来源策略 + 在线服务回退 + 重新抓取
    {
        const iconModeSel = document.getElementById('link-icon-mode');
        if (iconModeSel) {
            iconModeSel.value = getSetting('linkIconMode', 'auto');
            iconModeSel.addEventListener('change', () => {
                setSetting('linkIconMode', iconModeSel.value);
                refreshLinkIcons();
                const labels = { auto: '服务自身优先', service: '仅服务自身 Logo', legacy: '仅在线服务', letter: '仅首字母方块' };
                showMessage('链接图标来源：' + (labels[iconModeSel.value] || ''));
            });
        }
        const fpSel = document.getElementById('favicon-provider-select');
        if (fpSel) {
            fpSel.value = getSetting('faviconProvider', 'google');
            fpSel.addEventListener('change', () => {
                setSetting('faviconProvider', fpSel.value);
                refreshLinkIcons();
                showMessage('在线图标服务已切换');
            });
        }
        const refreshIconsBtn = document.getElementById('refresh-link-icons');
        if (refreshIconsBtn) {
            refreshIconsBtn.addEventListener('click', () => {
                window.bumpLinkIconCacheBust?.();
                refreshLinkIcons();
                showMessage('已重新获取服务图标');
            });
        }
    }

    // 分组排序：名称 / 链接数量（即时重渲染）
    {
        const sortSel = document.getElementById('group-sort-select');
        if (sortSel) {
            sortSel.value = getSetting('groupSortMode', 'name');
            sortSel.addEventListener('change', () => {
                setSetting('groupSortMode', sortSel.value);
                renderCategoriesList();
                renderLinksByCategory(links);
                showMessage('分组排序已更新');
            });
        }
    }


    // 把存储里的布局设置同步回控件（模块拆分时遗漏，初始化会直接抛异常）
    function syncHomeLayoutControls(settings = loadHomeLayoutSettings()) {
        if (homeDensitySelect) homeDensitySelect.value = settings.density;
    }

    // 初始化一次：把存储里的密度/展开状态应用到首页
    {
        const homeLayoutSettings = loadHomeLayoutSettings();
        syncHomeLayoutControls(homeLayoutSettings);
        applyHomeCategoryDisplayMode(homeLayoutSettings);
    }

    if (homeDensitySelect) {
        homeDensitySelect.addEventListener('change', function() {
            const settings = { ...loadHomeLayoutSettings(), density: this.value };
            saveHomeLayoutSettings(settings);
            applyHomeCategoryDisplayMode(settings);

            const densityMessages = {
                balanced: '首页已切换为均衡密度',
                compact: '首页已切换为紧凑密度',
                ultra: '首页已切换为极紧凑密度',
                spacious: '首页已切换为舒展密度'
            };
            showMessage(densityMessages[this.value] || '已更新首页密度');
        });
    }

    // 极简模式：只保留左下角搜索图标 + 右上角设置按钮（悬停展开），其余元素隐藏
    const minimalModeToggle = document.getElementById('minimal-mode-toggle');
    const minimalSearchEl = document.getElementById('minimal-search');
    const minimalClockBg = document.getElementById('minimal-clock-bg');
    const minimalWave = document.getElementById('minimal-wave');
    const minimalBackgroundSel = document.getElementById('minimal-background');
    const minimalClockOrientSel = document.getElementById('minimal-clock-orient');
    const minimalClockPosSel = document.getElementById('minimal-clock-position');

    // 极简模式背景样式：default 跟随主题，其余为纯 CSS 预设（不加载外部资源）
    const MINIMAL_BACKGROUNDS = ['default', 'plain', 'grid', 'paper', 'aurora'];
    function normalizeMinimalBackground(value) {
        return MINIMAL_BACKGROUNDS.includes(value) ? value : 'default';
    }
    function applyMinimalBackground() {
        document.body.dataset.minBg = normalizeMinimalBackground(getSetting('minimalBackground', 'default'));
    }

    // 把两位数字拆成单字符 span（逐字竖排时每字符独占一行）
    function glyphSpans(str) {
        return Array.from(str).map(ch => {
            const sp = document.createElement('span');
            sp.className = 'minimal-clock-glyph';
            sp.textContent = ch;
            return sp;
        });
    }
    // 小圆点分隔符（竖排时用时/分之间，比孤立的冒号优雅）
    function dotDivider() {
        const d = document.createElement('span');
        d.className = 'minimal-clock-dot';
        d.setAttribute('aria-hidden', 'true');
        return d;
    }

    // 重建极简时钟 DOM 结构以匹配方向：竖排两行 / 逐字竖排 / 横排
    let minimalClockTimer = null;
    // 当前结构对应的方向：只有方向变化才重建 DOM，每秒只更新文字（避免整块重绘导致秒数抖动）
    let minimalClockStructure = '';
    function renderMinimalClock() {
        if (!minimalClockBg) return;
        const orient = getSetting('minimalClockOrient', 'vertical-two');
        const now = new Date();
        const h = String(now.getHours()).padStart(2, '0');
        const m = String(now.getMinutes()).padStart(2, '0');
        const s = String(now.getSeconds()).padStart(2, '0');

        if (minimalClockStructure !== orient) {
            minimalClockBg.innerHTML = '';
            minimalClockStructure = orient;

            if (orient === 'horizontal') {
                // 横排：单行，数字等宽不跳动，冒号着色弱化
                const line = document.createElement('div');
                line.className = 'minimal-clock-line';
                line.innerHTML =
                    '<span class="minimal-clock-seg" data-clock-part="h"></span>' +
                    '<span class="minimal-clock-colon">:</span>' +
                    '<span class="minimal-clock-seg" data-clock-part="m"></span>' +
                    '<span class="minimal-clock-colon minimal-clock-colon--sec">:</span>' +
                    '<span class="minimal-clock-seg minimal-clock-seg--sec" data-clock-part="s"></span>';
                minimalClockBg.appendChild(line);
            } else if (orient === 'vertical-glyph') {
                // 逐字竖排：每位数字独占一行，时/分之间用小圆点分隔
                const wrap = document.createElement('div');
                wrap.className = 'minimal-clock-glyphs';
                ['h0', 'h1'].forEach(part => {
                    const sp = document.createElement('span');
                    sp.className = 'minimal-clock-glyph';
                    sp.dataset.clockPart = part;
                    wrap.appendChild(sp);
                });
                wrap.appendChild(dotDivider());
                ['m0', 'm1'].forEach(part => {
                    const sp = document.createElement('span');
                    sp.className = 'minimal-clock-glyph';
                    sp.dataset.clockPart = part;
                    wrap.appendChild(sp);
                });
                minimalClockBg.appendChild(wrap);
                const sec = document.createElement('div');
                sec.className = 'minimal-clock-seconds';
                sec.dataset.clockPart = 's';
                minimalClockBg.appendChild(sec);
            } else {
                // 竖排两行（默认）：小时一行、分钟一行，整体大字号，中间用小圆点分隔。
                // 注意：不要拆成单字——那是「逐字竖排」的效果，两行模式会读成 2/3/5/2 四行乱码。
                const wrap = document.createElement('div');
                wrap.className = 'minimal-clock-glyphs';
                const hours = document.createElement('span');
                hours.className = 'minimal-clock-glyph';
                hours.dataset.clockPart = 'h';
                const minutes = document.createElement('span');
                minutes.className = 'minimal-clock-glyph';
                minutes.dataset.clockPart = 'm';
                wrap.append(hours, dotDivider(), minutes);
                minimalClockBg.appendChild(wrap);
                const sec = document.createElement('div');
                sec.className = 'minimal-clock-seconds';
                sec.dataset.clockPart = 's';
                minimalClockBg.appendChild(sec);
            }
        }

        const setPart = (part, value) => {
            minimalClockBg.querySelectorAll('[data-clock-part="' + part + '"]').forEach(el => {
                el.textContent = value;
            });
        };
        if (orient === 'vertical-glyph') {
            setPart('h0', h[0]);
            setPart('h1', h[1]);
            setPart('m0', m[0]);
            setPart('m1', m[1]);
        } else {
            setPart('h', h);
            setPart('m', m);
        }
        setPart('s', s);
    }
    function updateMinimalClock() {
        // 仅在可见时刷新，方向切换时由 renderMinimalClock 重建 DOM
        if (!minimalClockBg || minimalClockBg.hidden) return;
        renderMinimalClock();
    }
    // 应用方向/位置到 body 的 data 属性（CSS 据此布局，且不会被 JS inline 样式覆盖）
    function applyMinimalClockStyle() {
        const orient = getSetting('minimalClockOrient', 'vertical-two');
        const pos = getSetting('minimalClockPosition', 'left-center');
        document.body.dataset.minClockOrient = orient;
        document.body.dataset.minClockPos = pos;
    }
    function applyMinimalMode(enabled) {
        if (enabled && document.body.classList.contains('navigation-open')) closeNavigation();
        document.body.classList.toggle('minimal-mode', enabled);
        applyMinimalBackground();
        if (minimalSearchEl) minimalSearchEl.hidden = !enabled;
        if (minimalClockBg) minimalClockBg.hidden = !enabled;
        if (minimalWave) minimalWave.hidden = !enabled;
        // §3.3：极简子项改为「禁用态」而非隐藏——由 body.minimal-mode 类驱动 CSS 的灰禁用/激活，
        // 此处只需同步子项控件的 disabled 属性，保证灰态下不可操作。
        document.querySelectorAll('.minimal-sub-option[data-gate="minimal-mode-toggle"]').forEach(el => {
            el.querySelectorAll('input, select, button').forEach(ctrl => { ctrl.disabled = !enabled; });
        });
        if (enabled) {
            applyMinimalClockStyle();
            renderMinimalClock();
            if (!minimalClockTimer) {
                minimalClockTimer = setInterval(updateMinimalClock, 1000);
            }
        } else if (minimalClockTimer) {
            clearInterval(minimalClockTimer);
            minimalClockTimer = null;
        }
    }
    if (minimalModeToggle) {
        // 恢复上次状态
        const minimalOn = getSetting('minimalMode', false) === true;
        minimalModeToggle.checked = minimalOn;
        applyMinimalMode(minimalOn);
        minimalModeToggle.addEventListener('change', function() {
            setSetting('minimalMode', this.checked);
            applyMinimalMode(this.checked);
            showMessage(this.checked ? '已开启极简模式' : '已关闭极简模式');
        });
    }
    // 时钟方向/位置选择
    if (minimalClockOrientSel) {
        minimalClockOrientSel.value = getSetting('minimalClockOrient', 'vertical-two');
        minimalClockOrientSel.addEventListener('change', function() {
            setSetting('minimalClockOrient', this.value);
            applyMinimalClockStyle();
            renderMinimalClock();
        });
    }
    if (minimalBackgroundSel) {
        minimalBackgroundSel.value = normalizeMinimalBackground(getSetting('minimalBackground', 'default'));
        minimalBackgroundSel.addEventListener('change', function() {
            const background = normalizeMinimalBackground(this.value);
            setSetting('minimalBackground', background);
            applyMinimalBackground();
            const labels = { default: '跟随主题', plain: '纯色', grid: '细网格', paper: '纸感', aurora: '极光' };
            showMessage('极简背景：' + (labels[background] || ''));
        });
    }
    if (minimalClockPosSel) {
        minimalClockPosSel.value = getSetting('minimalClockPosition', 'left-center');
        minimalClockPosSel.addEventListener('change', function() {
            setSetting('minimalClockPosition', this.value);
            applyMinimalClockStyle();
        });
    }

    // 极简模式：搜索表单提交 → 用设置里的默认搜索引擎搜索（在「搜索引擎」设置中切换默认引擎）
    const minimalSearchForm = document.getElementById('minimal-search-form');
    const minimalSearchInput = document.getElementById('minimal-search-input');
    if (minimalSearchForm) {
        minimalSearchForm.addEventListener('submit', function(e) {
            e.preventDefault();
            const query = minimalSearchInput.value.trim();
            if (!query) return;
            const engine = getDefaultSearchEngine();
            if (engine) {
                const searchInput = document.getElementById('search-input');
                if (searchInput) { searchInput.value = query; }
                performSearch(engine);
            } else {
                showMessage('暂无可用搜索引擎');
            }
        });
    }

    // 默认展开所有分类设置
    const defaultExpandFirstToggle = document.getElementById('default-expand-first');
    if (defaultExpandFirstToggle) {
        defaultExpandFirstToggle.checked = getSetting('defaultExpandFirst', false) === true;

        defaultExpandFirstToggle.addEventListener('change', function() {
            setSetting('defaultExpandFirst', this.checked);
            if (this.checked) {
                document.querySelector('.category-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                showMessage('已定位到首个分组');
            }
        });
    }
    
    // 右上角按钮管理
    const showToggleAllBtn = document.getElementById('show-toggle-all-btn');
    const showPositionBtn = document.getElementById('show-position-btn');
    const showThemeBtn = document.getElementById('show-theme-btn');
    const showBackToTopBtn = document.getElementById('show-back-to-top-btn');
    const showSettingsBtn = document.getElementById('show-settings-btn');
    const topButtonList = document.getElementById('top-button-list');
    const addTopButtonBtn = document.getElementById('add-top-button-btn');
    const topButtonModal = document.getElementById('top-button-modal');
    const topButtonModalTitle = document.getElementById('top-button-modal-title');
    const topButtonModalCloseBtn = document.getElementById('top-button-modal-close-btn');
    const topButtonCancelBtn = document.getElementById('top-button-cancel-btn');
    const topButtonSaveBtn = document.getElementById('top-button-save-btn');
    const topButtonLabelInput = document.getElementById('top-button-label');
    const topButtonUrlInput = document.getElementById('top-button-url');
    const topButtonIconInput = document.getElementById('top-button-icon');
    const defaultTopButtonSettings = {
        system: {
            toggleAll: true,
            position: true,
            theme: true,
            backToTop: true,
            settings: true
        },
        customButtons: []
    };

    // 图标渲染：ri- 类名走字体；iconify:集合:名称 走官方 API(SVG)
    // img 加载失败由调用点绑定 error 监听回退到 fallback
    function renderButtonIcon(iconClass, fallback = 'ri-star-line') {
        const raw = String(iconClass || '').trim();
        const m = raw.match(/^iconify:([a-z0-9-]+):([a-z0-9-]+)$/i);
        if (m) {
            const src = 'https://api.iconify.design/' + m[1] + '/' + m[2] + '.svg?height=20';
            return '<img class="custom-btn-icon" src="' + src + '" alt="" width="18" height="18" loading="lazy">';
        }
        return '<i class="' + sanitizeIconClass(raw, fallback) + '"></i>';
    }
    function bindIconFallback(container, fallback = 'ri-star-line') {
        container.querySelectorAll('img.custom-btn-icon').forEach(img => {
            img.addEventListener('error', () => {
                const i = document.createElement('i');
                i.className = fallback;
                img.replaceWith(i);
            });
        });
    }

    function sanitizeIconClass(iconClass, fallback = 'ri-star-line') {
        const value = String(iconClass || '').trim();
        return /^ri-[a-z0-9-]+$/i.test(value) ? value : fallback;
    }

    function normalizeCustomTopButtons(buttons) {
        return (Array.isArray(buttons) ? buttons : [])
            .filter(button => button && String(button.label || '').trim() && String(button.url || '').trim())
            .map((button, index) => ({
                id: String(button.id || `top-button-${Date.now()}-${index}`),
                label: String(button.label).trim(),
                url: String(button.url).trim(),
                icon: sanitizeIconClass(button.icon),
                enabled: button.enabled !== false
            }));
    }

    function loadTopButtonSettings() {
        const saved = getSetting(TOP_BUTTON_SETTINGS_KEY, {}) || {};
        const legacyButtonVisibility = getSetting('buttonVisibility', null);
        const hasSavedSystem = saved?.system && typeof saved.system === 'object';
        const system = {
            ...defaultTopButtonSettings.system,
            ...(hasSavedSystem ? saved.system : {})
        };

        if (!hasSavedSystem && legacyButtonVisibility) {
            system.toggleAll = legacyButtonVisibility.toggleAll !== false;
            system.position = legacyButtonVisibility.position !== false;
        }

        const showThemeBtnLegacy = getSetting('showThemeBtn', null);
        if (!hasSavedSystem && showThemeBtnLegacy !== null && showThemeBtnLegacy !== undefined) {
            system.theme = showThemeBtnLegacy !== 'false';
        }

        return {
            system,
            customButtons: normalizeCustomTopButtons(saved?.customButtons)
        };
    }

    function saveTopButtonSettings(settings) {
        setSetting(TOP_BUTTON_SETTINGS_KEY, {
            system: {
                ...defaultTopButtonSettings.system,
                ...settings.system
            },
            customButtons: normalizeCustomTopButtons(settings.customButtons)
        });
    }

    function renderCustomTopButtons(settings = loadTopButtonSettings()) {
        const functionButtons = document.querySelector('.function-buttons');
        if (!functionButtons) return;

        functionButtons.querySelectorAll('.custom-top-button').forEach(button => button.remove());

        const visibleButtons = settings.customButtons.filter(button => button.enabled !== false);
        if (!visibleButtons.length) return;

        const fragment = document.createDocumentFragment();
        visibleButtons.forEach(buttonConfig => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'icon-button custom-top-button';
            button.title = buttonConfig.label;
            button.setAttribute('aria-label', buttonConfig.label);
            button.innerHTML = renderButtonIcon(buttonConfig.icon);
            bindIconFallback(button, 'ri-links-line');
            button.addEventListener('click', () => openSafeUrl(buttonConfig.url));
            fragment.appendChild(button);
        });

        const firstSystemButton = document.getElementById('toggle-all-groups') || document.getElementById('position-button');
        functionButtons.insertBefore(fragment, firstSystemButton);
    }

    function updateTopButtonChrome() {
        const topRightButtons = document.querySelector('.top-right-buttons');
        const functionButtons = document.querySelector('.function-buttons');
        const settingsButtons = document.querySelector('.settings-buttons');
        const divider = document.querySelector('.button-divider');
        if (!topRightButtons || !functionButtons || !settingsButtons || !divider) return;

        const hasVisibleFunctionButton = [...functionButtons.children].some(button => {
            return button.style.display !== 'none';
        });
        const hasVisibleSettingsButton = [...settingsButtons.children].some(button => {
            return button.style.display !== 'none';
        });

        functionButtons.style.display = hasVisibleFunctionButton ? 'flex' : 'none';
        settingsButtons.style.display = hasVisibleSettingsButton ? 'flex' : 'none';
        const hasThemeButton = document.getElementById('toggle-mode').style.display !== 'none';
        document.getElementById('toolbar-extras').hidden = !hasVisibleFunctionButton && !hasThemeButton;
        divider.style.display = hasVisibleFunctionButton && hasThemeButton ? 'block' : 'none';
        topRightButtons.style.display = hasVisibleFunctionButton || hasVisibleSettingsButton || document.getElementById('network-environment-button') ? 'flex' : 'none';
        window.refreshToolbarButtons?.();
    }

    function applyTopButtonSettings(settings = loadTopButtonSettings()) {
        renderCustomTopButtons(settings);

        const toggleAllBtn = document.getElementById('toggle-all-groups');
        const positionBtn = document.getElementById('position-button');
        const themeBtn = document.getElementById('toggle-mode');
        const settingsBtn = document.getElementById('open-settings');
        const backToTopBtn = document.getElementById('back-to-top');

        if (toggleAllBtn) toggleAllBtn.style.display = settings.system.toggleAll !== false ? 'flex' : 'none';
        if (positionBtn) positionBtn.style.display = settings.system.position !== false ? 'flex' : 'none';
        if (themeBtn) themeBtn.style.display = settings.system.theme !== false ? 'flex' : 'none';
        if (settingsBtn) settingsBtn.style.display = settings.system.settings !== false ? 'flex' : 'none';
        if (backToTopBtn) {
            backToTopBtn.style.display = settings.system.backToTop !== false ? 'flex' : 'none';
            if (settings.system.backToTop === false) {
                backToTopBtn.classList.remove('show');
            }
        }

        updateTopButtonChrome();
    }

    function syncTopButtonControls(settings = loadTopButtonSettings()) {
        if (showToggleAllBtn) showToggleAllBtn.checked = settings.system.toggleAll !== false;
        if (showPositionBtn) showPositionBtn.checked = settings.system.position !== false;
        if (showThemeBtn) showThemeBtn.checked = settings.system.theme !== false;
        if (showBackToTopBtn) showBackToTopBtn.checked = settings.system.backToTop !== false;
        if (showSettingsBtn) showSettingsBtn.checked = settings.system.settings !== false;
    }

    function renderTopButtonSettingsList(settings = loadTopButtonSettings()) {
        if (!topButtonList) return;

        const buttons = settings.customButtons;
        topButtonList.replaceChildren();

        if (!buttons.length) {
            const empty = document.createElement('div');
            empty.className = 'top-button-empty';
            empty.innerHTML = '<i class="ri-function-add-line"></i><span>暂无自定义按钮</span>';
            topButtonList.appendChild(empty);
            return;
        }

        buttons.forEach((buttonConfig, index) => {
            const item = document.createElement('div');
            item.className = 'top-button-item';
            item.dataset.id = buttonConfig.id;
            item.innerHTML = `
                <div class="top-button-preview">
                    ${renderButtonIcon(buttonConfig.icon)}
                </div>
                <div class="top-button-info">
                    <h4>${escapeHTML(buttonConfig.label)}</h4>
                    <p>${escapeHTML(formatUrlForDisplay(buttonConfig.url))}</p>
                </div>
                <div class="top-button-actions">
                    <label class="toggle-switch mini" title="显示按钮">
                        <input type="checkbox" class="top-button-enabled" data-id="${escapeHTML(buttonConfig.id)}" ${buttonConfig.enabled !== false ? 'checked' : ''}>
                        <span class="toggle-slider"></span>
                    </label>
                    <button type="button" class="top-button-action" data-action="up" data-id="${escapeHTML(buttonConfig.id)}" title="上移" ${index === 0 ? 'disabled' : ''}>
                        <i class="ri-arrow-up-line"></i>
                    </button>
                    <button type="button" class="top-button-action" data-action="down" data-id="${escapeHTML(buttonConfig.id)}" title="下移" ${index === buttons.length - 1 ? 'disabled' : ''}>
                        <i class="ri-arrow-down-line"></i>
                    </button>
                    <button type="button" class="top-button-action" data-action="edit" data-id="${escapeHTML(buttonConfig.id)}" title="编辑">
                        <i class="ri-edit-line"></i>
                    </button>
                    <button type="button" class="top-button-action danger" data-action="delete" data-id="${escapeHTML(buttonConfig.id)}" title="删除">
                        <i class="ri-delete-bin-line"></i>
                    </button>
                </div>
            `;
            topButtonList.appendChild(item);
        });

        topButtonList.querySelectorAll('.top-button-enabled').forEach(input => {
            input.addEventListener('change', function() {
                const nextSettings = loadTopButtonSettings();
                const target = nextSettings.customButtons.find(button => button.id === this.dataset.id);
                if (target) {
                    target.enabled = this.checked;
                    saveTopButtonSettings(nextSettings);
                    applyTopButtonSettings(nextSettings);
                    renderTopButtonSettingsList(nextSettings);
                    showMessage(this.checked ? '已显示自定义按钮' : '已隐藏自定义按钮');
                }
            });
        });

        topButtonList.querySelectorAll('.top-button-action').forEach(button => {
            button.addEventListener('click', function() {
                const nextSettings = loadTopButtonSettings();
                const index = nextSettings.customButtons.findIndex(item => item.id === this.dataset.id);
                if (index < 0) return;

                const action = this.dataset.action;
                if (action === 'edit') {
                    openEditTopButtonModal(nextSettings.customButtons[index]);
                    return;
                }
                if (action === 'delete') {
                    if (!confirm(`确定要删除 "${nextSettings.customButtons[index].label}" 吗？`)) return;
                    nextSettings.customButtons.splice(index, 1);
                    showMessage('已删除自定义按钮');
                }
                if (action === 'up' && index > 0) {
                    [nextSettings.customButtons[index - 1], nextSettings.customButtons[index]] = [nextSettings.customButtons[index], nextSettings.customButtons[index - 1]];
                    showMessage('已调整按钮顺序');
                }
                if (action === 'down' && index < nextSettings.customButtons.length - 1) {
                    [nextSettings.customButtons[index], nextSettings.customButtons[index + 1]] = [nextSettings.customButtons[index + 1], nextSettings.customButtons[index]];
                    showMessage('已调整按钮顺序');
                }

                saveTopButtonSettings(nextSettings);
                applyTopButtonSettings(nextSettings);
                renderTopButtonSettingsList(nextSettings);
            });
        });
    }

    function updateSystemTopButtonSetting(key, checked, message) {
        const settings = loadTopButtonSettings();
        settings.system[key] = checked;
        saveTopButtonSettings(settings);
        syncTopButtonControls(settings);
        applyTopButtonSettings(settings);
        showMessage(message);
    }

    const systemButtonControls = [
        { element: showToggleAllBtn, key: 'toggleAll', on: '已显示分组入口按钮', off: '已隐藏分组入口按钮' },
        { element: showPositionBtn, key: 'position', on: '已显示布局调整按钮', off: '已隐藏布局调整按钮' },
        { element: showThemeBtn, key: 'theme', on: '已显示昼夜模式按钮', off: '已隐藏昼夜模式按钮' },
        { element: showBackToTopBtn, key: 'backToTop', on: '已显示回到顶部按钮', off: '已隐藏回到顶部按钮' },
        { element: showSettingsBtn, key: 'settings', on: '已显示设置按钮', off: '已隐藏设置按钮，可按 Ctrl/Cmd + , 打开设置' }
    ];

    systemButtonControls.forEach(({ element, key, on, off }) => {
        if (!element) return;
        element.addEventListener('change', function() {
            updateSystemTopButtonSetting(key, this.checked, this.checked ? on : off);
        });
    });

    function openAddTopButtonModal() {
        if (!topButtonModal) return;
        window.editingTopButtonId = null;
        topButtonModalTitle.innerHTML = '<i class="ri-add-circle-line"></i><span>添加首页按钮</span>';
        topButtonLabelInput.value = '';
        topButtonUrlInput.value = '';
        topButtonIconInput.value = '';
        topButtonModal.style.display = 'flex';
        requestAnimationFrame(() => topButtonModal.classList.add('show'));
    }

    function openEditTopButtonModal(buttonConfig) {
        if (!topButtonModal || !buttonConfig) return;
        window.editingTopButtonId = buttonConfig.id;
        topButtonModalTitle.innerHTML = '<i class="ri-edit-circle-line"></i><span>编辑首页按钮</span>';
        topButtonLabelInput.value = buttonConfig.label;
        topButtonUrlInput.value = buttonConfig.url;
        topButtonIconInput.value = buttonConfig.icon;
        topButtonModal.style.display = 'flex';
        requestAnimationFrame(() => topButtonModal.classList.add('show'));
    }

    function closeTopButtonModal() {
        if (!topButtonModal) return;
        topButtonModal.classList.remove('show');
        setTimeout(() => {
            topButtonModal.style.display = 'none';
            window.editingTopButtonId = null;
        }, 250);
    }

    function saveTopButtonFromModal() {
        const label = topButtonLabelInput.value.trim();
        const url = topButtonUrlInput.value.trim();
        const icon = sanitizeIconClass(topButtonIconInput.value);

        if (!label || !url) {
            showMessage('请填写按钮名称和地址', 'error');
            return;
        }

        if (!isSafeUrl(url)) {
            showMessage('按钮地址格式无效');
            return;
        }

        const settings = loadTopButtonSettings();
        const editingId = window.editingTopButtonId;
        if (editingId) {
            const target = settings.customButtons.find(button => button.id === editingId);
            if (target) {
                target.label = label;
                target.url = url;
                target.icon = icon;
            }
            showMessage('已更新首页按钮');
        } else {
            settings.customButtons.push({
                id: `top-button-${Date.now()}`,
                label,
                url,
                icon,
                enabled: true
            });
            showMessage('已添加首页按钮');
        }

        saveTopButtonSettings(settings);
        closeTopButtonModal();
        syncTopButtonControls(settings);
        applyTopButtonSettings(settings);
        renderTopButtonSettingsList(settings);
    }

    if (addTopButtonBtn) addTopButtonBtn.addEventListener('click', openAddTopButtonModal);
    if (topButtonModalCloseBtn) topButtonModalCloseBtn.addEventListener('click', closeTopButtonModal);
    if (topButtonCancelBtn) topButtonCancelBtn.addEventListener('click', closeTopButtonModal);
    if (topButtonSaveBtn) topButtonSaveBtn.addEventListener('click', saveTopButtonFromModal);
    if (topButtonModal) {
        topButtonModal.addEventListener('click', event => {
            if (event.target === topButtonModal) closeTopButtonModal();
        });
    }

    syncTopButtonControls();
    renderTopButtonSettingsList();
    // （搜索引擎管理已拆出至 search-engines.js）
    // （显示设置：时间/日期/天气已拆出至 display.js）
    
    // 每秒更新一次时间和日期（含极简模式大时钟）
    setInterval(() => {
        updateTimeDisplay();
        if (document.body.classList.contains('minimal-mode')) updateMinimalClock();
    }, 1000);
    
    // ================================
    // 设置折叠面板功能
    // ================================
    function syncSectionTitleState(section) {
        const sectionTitle = section?.querySelector(':scope > .section-title');
        if (!sectionTitle || sectionTitle.classList.contains('section-title-static')) return;
        sectionTitle.setAttribute('aria-expanded', section.classList.contains('collapsed') ? 'false' : 'true');
    }

    window.toggleSection = function(sectionTitle) {
        const section = sectionTitle.closest('.settings-section');
        if (section) {
            // §3.2：仅用稳定的 data-section-id 作为折叠持久化键，不再回退中文文案（文案改动会让旧态失效）
            const sectionId = section.dataset.sectionId || '';
            if (!sectionId) return;
            section.classList.toggle('collapsed');

            const collapsedSections = getSetting('collapsedSections', []) || [];

            if (section.classList.contains('collapsed')) {
                if (!collapsedSections.includes(sectionId)) {
                    collapsedSections.push(sectionId);
                }
            } else {
                const index = collapsedSections.indexOf(sectionId);
                if (index > -1) {
                    collapsedSections.splice(index, 1);
                }
            }

            setSetting('collapsedSections', collapsedSections);
            syncSectionTitleState(section);
        }
    };

    document.querySelectorAll('.settings-section .section-title').forEach(sectionTitle => {
        const section = sectionTitle.closest('.settings-section');
        if (!section?.querySelector(':scope > .section-content')) return;

        // §5.2：可折叠分区标题补 ARIA + 键盘支持；不可折叠（section-title-static）跳过
        const isStatic = sectionTitle.classList.contains('section-title-static');
        if (!isStatic) {
            sectionTitle.setAttribute('role', 'button');
            sectionTitle.setAttribute('tabindex', '0');
            syncSectionTitleState(section);
            sectionTitle.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    window.toggleSection(sectionTitle);
                }
            });
        }

        sectionTitle.addEventListener('click', () => {
            if (isStatic) return; // 不可折叠分区不响应点击
            window.toggleSection(sectionTitle);
        });
    });

    // 初始化折叠状态
    function initSectionCollapseState() {
        const collapsedSections = getSetting('collapsedSections', []) || [];
        // §3.2：仅按 data-section-id 匹配，无 id 的分区（如 .section-title-static）不参与折叠
        document.querySelectorAll('.settings-section[data-section-id]').forEach(section => {
            const sectionId = section.dataset.sectionId;
            const sectionTitle = section.querySelector(':scope > .section-title');
            const canCollapse = sectionTitle && !sectionTitle.classList.contains('section-title-static');
            section.classList.toggle('collapsed', Boolean(canCollapse && sectionId && collapsedSections.includes(sectionId)));
            syncSectionTitleState(section);
        });
    }
    
    const searchInput = document.getElementById('search-input');
    if (searchInput) {
        function searchWeb(value) {
            searchInput.value = value;
            // 前缀搜索："/b 关键词" 用 b 开头的引擎搜索（匹配引擎名前缀或自定义 prefix 字段）
            const raw = searchInput.value.trim();
            const prefixMatch = raw.match(/^\/(\S+)\s+(.+)$/);
            if (prefixMatch) {
                const prefix = prefixMatch[1].toLowerCase();
                const term = prefixMatch[2];
                const engines = loadSearchEngines();
                const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
                const hit = engines.find(en => en.name.toLowerCase().startsWith(prefix))
                    ?? engines.find(en => (en.prefix || '').toLowerCase() === prefix)
                    ?? engines.find(en => hostOf(en.url).startsWith(prefix));
                if (hit) {
                    performSearch(hit, term);
                    return;
                }
            }
            if (typeof recordSearchTerm === 'function') {
                const rawTrim = searchInput.value.trim();
                const pfx = rawTrim.match(/^\/(\S+)\s+(.+)$/);
                recordSearchTerm(pfx ? pfx[2] : rawTrim);
            }
            performSearch(getDefaultSearchEngine());
        }
        window.searchWebFromNavigation = searchWeb;
        searchInput.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            searchWeb(searchInput.value);
        });
    }

    // 置顶按钮功能（rAF 节流，避免滚动时高频触发）
    const backToTopBtn = document.getElementById('back-to-top');
    let backToTopTicking = false;
    window.addEventListener('scroll', () => {
        if (backToTopTicking) return;
        backToTopTicking = true;
        requestAnimationFrame(() => {
            backToTopBtn?.classList.toggle('show', window.scrollY > 200);
            backToTopTicking = false;
        });
    }, { passive: true });
    backToTopBtn?.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // 创建一键收起/展开按钮
    const toggleAllGroupsBtn = document.createElement('button');
    toggleAllGroupsBtn.id = 'toggle-all-groups';
    toggleAllGroupsBtn.className = 'icon-button';
    toggleAllGroupsBtn.type = 'button';
    toggleAllGroupsBtn.title = '打开快捷方式';
    toggleAllGroupsBtn.setAttribute('aria-label', '打开快捷方式');
    toggleAllGroupsBtn.setAttribute('aria-expanded', 'false');
    toggleAllGroupsBtn.setAttribute('aria-controls', 'navigation-view');
    toggleAllGroupsBtn.innerHTML = '<i class="ri-arrow-down-s-line" aria-hidden="true"></i>';

    const functionButtons = document.querySelector('.function-buttons');
    functionButtons.appendChild(toggleAllGroupsBtn);

    function updateCategoryActionButtonState() {
        const expanded = !document.getElementById('navigation-view').hidden;
        toggleAllGroupsBtn.setAttribute('aria-label', expanded ? '收起快捷方式' : '打开快捷方式');
        toggleAllGroupsBtn.setAttribute('aria-expanded', String(expanded));
    }
    window.updateCategoryActionButtonState = updateCategoryActionButtonState;
    toggleAllGroupsBtn.addEventListener('click', () => {
        if (document.getElementById('navigation-view').hidden) openNavigation();
        else closeNavigation();
    });

    const positionButton = document.createElement('button');
    positionButton.type = 'button';
    positionButton.className = 'icon-button';
    positionButton.id = 'position-button';
    positionButton.setAttribute('aria-label', '页面布局与密度');
    positionButton.setAttribute('aria-haspopup', 'menu');
    positionButton.setAttribute('aria-expanded', 'false');
    positionButton.setAttribute('aria-controls', 'position-dropdown');
    positionButton.innerHTML = '<i class="ri-layout-line" aria-hidden="true"></i>';
    functionButtons.appendChild(positionButton);

    applyTopButtonSettings();
    syncTopButtonControls();
    renderTopButtonSettingsList();

    document.addEventListener('click', event => {
        if (event.target.closest('.link-card-urls') || event.target.closest('.url-dropdown')) {
            return;
        }
        document.querySelectorAll('.url-dropdown.show').forEach(dropdown => {
            dropdown.classList.remove('show');
        });
    });
});

// 渲染「最近使用」快捷行：按访问时间倒序，最多 6 个，点击直达首选 URL
// 全局分类展开/收缩功能
// ================================

let activeCategoryContainer = null;
let categoryPanelElements = null;

function resetCategoryContainer(container) {
    if (!container) return;
    const toggleButton = container.querySelector('.toggle-button');
    const categoryHeader = container.querySelector('.category-header');

    container.classList.add('collapsed');
    container.classList.remove('expanded');
    if (toggleButton) {
        toggleButton.innerHTML = '<i class="ri-arrow-right-s-line"></i>';
        toggleButton.title = '打开分组';
        toggleButton.setAttribute('aria-expanded', 'false');
    }
    if (categoryHeader) {
        categoryHeader.setAttribute('aria-expanded', 'false');
    }
}

function setCategoryContainerActive(container) {
    if (!container) return;
    const toggleButton = container.querySelector('.toggle-button');
    const categoryHeader = container.querySelector('.category-header');

    container.classList.add('collapsed', 'expanded');
    if (toggleButton) {
        toggleButton.innerHTML = '<i class="ri-close-line"></i>';
        toggleButton.title = '关闭分组';
        toggleButton.setAttribute('aria-expanded', 'true');
    }
    if (categoryHeader) {
        categoryHeader.setAttribute('aria-expanded', 'true');
    }
}

function ensureCategoryPanel() {
    if (categoryPanelElements) {
        return categoryPanelElements;
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'category-panel-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');

    const panel = document.createElement('aside');
    panel.className = 'category-panel';
    panel.id = 'category-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
    panel.setAttribute('aria-hidden', 'true');

    panel.innerHTML = `
        <div class="category-panel-header">
            <div class="category-panel-title">
                <span class="category-panel-icon"><i class="ri-folder-open-line"></i></span>
                <div>
                    <h3></h3>
                    <p></p>
                </div>
            </div>
            <button class="category-panel-close" type="button" aria-label="关闭分组">
                <i class="ri-close-line"></i>
            </button>
        </div>
        <ul class="category-panel-list"></ul>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(panel);

    const closeButton = panel.querySelector('.category-panel-close');
    backdrop.addEventListener('click', () => {
        if (!window.dismissHomeCategoryTray?.({ message: false })) {
            closeCategoryPanel(true);
        }
    });
    closeButton.addEventListener('click', () => closeCategoryPanel(true));

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && activeCategoryContainer) {
            closeCategoryPanel(true);
        }
    });

    window.addEventListener('resize', () => {
        if (activeCategoryContainer) {
            positionCategoryPanel(activeCategoryContainer);
        }
    });

    window.addEventListener('scroll', () => {
        if (activeCategoryContainer && window.innerWidth > 768) {
            positionCategoryPanel(activeCategoryContainer);
        }
    }, { passive: true });

    categoryPanelElements = {
        backdrop,
        panel,
        title: panel.querySelector('.category-panel-title h3'),
        meta: panel.querySelector('.category-panel-title p'),
        list: panel.querySelector('.category-panel-list')
    };
    return categoryPanelElements;
}

function getCategoryPanelLinks(category) {
    // 记忆组内拖拽顺序；未记录过的链接按 ID 降序附后
    const tileOrder = getSetting('customTileOrder', {}) || {};
    const rank = Array.isArray(tileOrder[category])
        ? new Map(tileOrder[category].map((id, index) => [Number(id), index]))
        : null;

    return links
        .filter(link => (link.category || '未分类') === category)
        // 网络筛选生效时，分组展开的列表也必须只保留该路线的链接
        .filter(link => !currentViewType || getSafeLinkUrls(link).some(url => getUrlChoiceMeta(url).type === currentViewType))
        .sort((a, b) => {
            if (rank) {
                const rankA = rank.get(Number(a.ID));
                const rankB = rank.get(Number(b.ID));
                if (rankA !== undefined || rankB !== undefined) return (rankA ?? 1e9) - (rankB ?? 1e9);
            }
            return b.ID - a.ID;
        });
}

function positionCategoryPanel(container) {
    const { panel } = ensureCategoryPanel();
    const isMobile = window.innerWidth <= 768;
    panel.classList.toggle('mobile', isMobile);

    if (isMobile) {
        panel.style.left = '';
        panel.style.top = '';
        panel.style.bottom = '';
        panel.style.width = '';
        return;
    }

    const rect = container.getBoundingClientRect();
    const viewportPadding = 16;
    const panelWidth = Math.min(560, window.innerWidth - viewportPadding * 2);
    const panelHeight = Math.min(panel.scrollHeight || 520, window.innerHeight - viewportPadding * 2);

    let left = rect.left + rect.width / 2 - panelWidth / 2;
    left = Math.max(viewportPadding, Math.min(left, window.innerWidth - panelWidth - viewportPadding));

    const belowTop = rect.bottom + 12;
    const aboveTop = rect.top - panelHeight - 12;
    const top = belowTop + panelHeight <= window.innerHeight - viewportPadding
        ? belowTop
        : Math.max(viewportPadding, aboveTop);

    panel.style.width = `${panelWidth}px`;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.bottom = 'auto';
}

function openCategoryPanel(container, saveState = true) {
    const category = container.dataset.category;
    const categoryLinks = getCategoryPanelLinks(category);
    const { backdrop, panel, title, meta, list } = ensureCategoryPanel();

    document.querySelectorAll('.category-container.expanded').forEach(resetCategoryContainer);
    activeCategoryContainer = container;
    setCategoryContainerActive(container);

    title.textContent = category || '未分类';
    meta.textContent = `${categoryLinks.length} 个链接`;
    list.replaceChildren();
    categoryLinks.forEach(link => {
        list.appendChild(createHomeLinkElement(link, currentViewType));
    });

    if (getSetting('showThumbnails', true) === false) {
        list.querySelectorAll('.link-card-thumbnail').forEach(thumbnail => {
            thumbnail.style.display = 'none';
        });
    }

    positionCategoryPanel(container);
    requestAnimationFrame(() => {
        backdrop.classList.add('show');
        panel.classList.add('show');
        panel.setAttribute('aria-hidden', 'false');
    });

    window.updateCategoryActionButtonState?.();
}

function closeCategoryPanel(saveState = true) {
    if (!categoryPanelElements) {
        activeCategoryContainer = null;
        return;
    }

    if (activeCategoryContainer) {
        resetCategoryContainer(activeCategoryContainer);
    }
    activeCategoryContainer = null;

    document.querySelectorAll('.url-dropdown.show').forEach(dropdown => {
        dropdown.classList.remove('show');
    });

    categoryPanelElements.backdrop.classList.remove('show');
    categoryPanelElements.panel.classList.remove('show', 'mobile');
    categoryPanelElements.panel.setAttribute('aria-hidden', 'true');

    window.updateCategoryActionButtonState?.();
}

// 快捷键速查面板（"?" 键切换）
function toggleShortcutCheatSheet() {
    let panel = document.getElementById('shortcut-cheatsheet');
    if (panel) {
        panel.remove();
        return;
    }
    const dynamicRows = typeof window.getShortcutCheatRows === 'function' ? window.getShortcutCheatRows() : [];
    const rows = [
        ...dynamicRows,
        ['Esc', '关闭设置 / 弹窗 / 启动器 / 面板'],
        ['Shift + 点击磁贴', '以小窗打开链接'],
        ['右键磁贴', '复制地址 / 小窗 / 编辑 / 按路径直达'],
        ['分组内 ↑ ↓ ← →', '磁贴间导航，Enter 打开'],
    ];
    panel = document.createElement('div');
    panel.id = 'shortcut-cheatsheet';
    panel.innerHTML =
        '<div class="cheatsheet-card">' +
        '<div class="cheatsheet-head"><i class="ri-keyboard-line"></i>键盘快捷键<button type="button" class="cheatsheet-close" aria-label="关闭"><i class="ri-close-line"></i></button></div>' +
        '<div class="cheatsheet-body">' +
        rows.map(([k, d]) => '<div class="cheatsheet-row"><kbd>' + k + '</kbd><span>' + d + '</span></div>').join('') +
        '</div></div>';
    document.body.appendChild(panel);
    panel.querySelector('.cheatsheet-close').addEventListener('click', () => panel.remove());
    panel.addEventListener('click', (e) => { if (e.target === panel) panel.remove(); });
}


    // 访问排行（设置 → 数据）：Top 5 最常打开的链接
    function renderVisitStats() {
        const host = document.getElementById('visit-stats');
        if (!host) return;
        const counts = getVisitCounts();
        const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
        if (!entries.length) {
            host.innerHTML = '<p class="visit-stats-empty">暂无访问记录——打开链接后会在这里统计。</p>';
            return;
        }
        const max = entries[0][1] || 1;
        host.innerHTML = entries.map(([id, n]) => {
            const link = links.find(l => String(l.ID) === String(id));
            if (!link) return '';
            const pct = Math.round((n / max) * 100);
            return '<div class="visit-stat-row">' +
                '<span class="visit-stat-name">' + escapeHTML(link.name || '未命名') + '</span>' +
                '<span class="visit-stat-bar"><span style="width:' + pct + '%"></span></span>' +
                '<span class="visit-stat-n">' + n + '</span></div>';
        }).join('');
    }
    // 设置容器可见性变化时刷新
    {
        const sc = document.getElementById('settings-container');
        if (sc) new MutationObserver(() => {
            if (sc.classList.contains('show')) renderVisitStats();
        }).observe(sc, { attributes: true });
        setTimeout(renderVisitStats, 600);

    // 访问统计清零
    {
        const clearBtn = document.getElementById('clear-visit-stats');
        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                if (!confirm('确定清零所有访问统计？此操作不可恢复。')) return;
                setSetting('linkVisitCounts', {});
                renderVisitStats();
                showMessage('访问统计已清零');
            });
        }
    }
    }

    // 全局错误边界：未捕获异常以一次性提示告知（不过度打扰）
    let globalErrShown = false;
    window.addEventListener('error', (e) => {
        if (globalErrShown) return;
        globalErrShown = true;
        showMessage('页面发生异常，建议刷新或导出备份', 'error');
    });
    window.addEventListener('unhandledrejection', () => {
        if (globalErrShown) return;
        globalErrShown = true;
        showMessage('页面发生异常，建议刷新或导出备份', 'error');
    });

// Service Worker：离线缓存（仅 http/https 生效；file:// 打开时无此 API）
if ('serviceWorker' in navigator) {
    // 之前新 SW 接管后直接 location.reload()：发版期间开着的每个标签都会同时自刷，
    // 页面上看起来就是「一会显示一会不显示」。改成只提示，由用户自己刷新。
    let hadController = Boolean(navigator.serviceWorker.controller);
    let updateNoticeShown = false;
    const showUpdateNotice = () => {
        if (updateNoticeShown) return;
        updateNoticeShown = true;
        showMessage('有新版本已就绪，刷新页面后生效', 'info');
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        // 首次安装（原来没有 controller）不算更新，静默接管
        if (!hadController) { hadController = true; return; }
        showUpdateNotice();
    });
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').then(registration => {
            // 已有等待中的新版本（上次打开时下载完但没接管）也提示一下
            if (registration.waiting) showUpdateNotice();
        }).catch(error => {
            console.info('[lnp] Service Worker 注册失败，离线缓存不可用', error);
        });
    });
}

// ================= 关于页：子页切换 + 更新记录 =================
// 数据来自 about-changelog.js（发版时由 scripts/build-about-changelog.mjs 从 CHANGELOG 生成）。
// 更新记录单独成页，每个版本默认只露 3 条、先显示最近 5 个版本，避免关于页长得要滚很久。
(function () {
    const VISIBLE_RELEASES = 5;
    const VISIBLE_ITEMS = 3;

    function createReleaseCard(release) {
        const card = document.createElement('div');
        card.className = 'about-changelog-item';
        const head = document.createElement('div');
        head.className = 'about-changelog-head';
        const version = document.createElement('strong');
        version.textContent = 'v' + release.version;
        const date = document.createElement('span');
        date.textContent = release.date || '';
        head.append(version, date);
        card.append(head);
        if (release.title) {
            const title = document.createElement('p');
            title.className = 'about-changelog-title';
            title.textContent = release.title;
            card.append(title);
        }
        const items = Array.isArray(release.items) ? release.items : [];
        if (items.length) {
            const list = document.createElement('ul');
            items.slice(0, VISIBLE_ITEMS).forEach(text => {
                const li = document.createElement('li');
                li.textContent = text;
                list.append(li);
            });
            card.append(list);
            const rest = items.slice(VISIBLE_ITEMS);
            if (rest.length) {
                const expand = document.createElement('button');
                expand.type = 'button';
                expand.className = 'about-changelog-expand';
                expand.textContent = '展开其余 ' + rest.length + ' 条';
                expand.addEventListener('click', () => {
                    rest.forEach(text => {
                        const li = document.createElement('li');
                        li.textContent = text;
                        list.append(li);
                    });
                    expand.remove();
                });
                card.append(expand);
            }
        }
        return card;
    }

    function renderAboutChangelog() {
        const box = document.getElementById('about-changelog');
        const releases = window.ABOUT_CHANGELOG;
        if (!box || !Array.isArray(releases) || !releases.length) return;
        const countBadge = document.getElementById('about-changelog-count');
        if (countBadge) countBadge.textContent = releases.length + ' 个版本';
        let shown = VISIBLE_RELEASES;
        const paint = () => {
            box.replaceChildren();
            releases.slice(0, shown).forEach(release => box.append(createReleaseCard(release)));
            if (shown < releases.length) {
                const more = document.createElement('button');
                more.type = 'button';
                more.className = 'btn-secondary about-changelog-more';
                more.textContent = '查看更早的 ' + (releases.length - shown) + ' 个版本';
                more.addEventListener('click', () => { shown = releases.length; paint(); });
                box.append(more);
            }
        };
        paint();
    }

    function bindAboutSubtabs() {
        const subtabs = [...document.querySelectorAll('.about-subtab')];
        if (!subtabs.length) return;
        subtabs.forEach(button => {
            button.addEventListener('click', () => {
                const target = button.dataset.aboutPanel;
                subtabs.forEach(item => {
                    const active = item === button;
                    item.classList.toggle('is-active', active);
                    item.setAttribute('aria-selected', String(active));
                });
                document.querySelectorAll('.about-panel').forEach(panel => {
                    panel.hidden = panel.dataset.aboutPanel !== target;
                });
            });
        });
    }

    function initAbout() {
        bindAboutSubtabs();
        renderAboutChangelog();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAbout);
    else initAbout();
})();

// ================= 本地存储明细 =================
// 「存储已满」时最需要知道是谁占的：按 localStorage 各 key 的字符数排序（配额按字符计），
// 可重建的缓存直接给一个「清」按钮。只读展示，不动用户数据。
(function () {
    const CACHE_KEYS = ['lnp:linkStatusCache', 'linkStatusCache', 'lnp:aiModelCache', 'lnp:catalogCache', 'weatherCache', 'versionCheckCache'];

    function renderStorageBreakdown() {
        const box = document.getElementById('storage-breakdown');
        if (!box || typeof localStorage === 'undefined') return;
        const rows = [];
        let total = 0;
        for (let i = 0; i < localStorage.length; i += 1) {
            const key = localStorage.key(i);
            if (!key) continue;
            const chars = (localStorage.getItem(key) || '').length;
            total += chars;
            rows.push({ key, chars });
        }
        rows.sort((a, b) => b.chars - a.chars);
        box.replaceChildren();
        const head = document.createElement('p');
        head.className = 'storage-breakdown-total';
        head.textContent = `${rows.length} 项 · ${(total / 1024).toFixed(1)} K 字符（浏览器配额约 5000 K 字符）`;
        box.append(head);
        rows.slice(0, 12).forEach(row => {
            const line = document.createElement('div');
            line.className = 'storage-breakdown-row';
            if (row.chars > 300 * 1024) line.classList.add('is-heavy');
            const name = document.createElement('code');
            name.textContent = row.key;
            const size = document.createElement('span');
            size.className = 'storage-breakdown-size';
            size.textContent = (row.chars / 1024).toFixed(1) + ' K';
            line.append(name, size);
            if (CACHE_KEYS.includes(row.key)) {
                const clear = document.createElement('button');
                clear.type = 'button';
                clear.className = 'storage-breakdown-clear';
                clear.textContent = '清缓存';
                clear.addEventListener('click', () => {
                    localStorage.removeItem(row.key);
                    renderStorageBreakdown();
                    window.showMessage?.('已清除 ' + row.key, 'success');
                });
                line.append(clear);
            }
            box.append(line);
        });
        box.hidden = false;
    }
    window.renderStorageBreakdown = renderStorageBreakdown;

    function bind() {
        const toggle = document.getElementById('storage-breakdown-toggle');
        const box = document.getElementById('storage-breakdown');
        if (!toggle || !box) return;
        toggle.addEventListener('click', () => {
            const label = toggle.querySelector('span');
            if (!box.hidden) {
                box.hidden = true;
                if (label) label.textContent = '查看本地存储明细';
                return;
            }
            renderStorageBreakdown();
            if (label) label.textContent = '收起存储明细';
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
})();
