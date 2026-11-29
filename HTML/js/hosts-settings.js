/* hosts-settings.js — 设置 → 导航 → 主机
 *
 * 一屏看清「哪些服务在哪台设备上」：主机名可改，链接只记主机 ID，所以改名不会断关联。
 * 主机表存在共享设置 settings.hosts 里，随其他导航设置一起同步到服务器与各设备。
 */
(function () {
    const listBox = () => document.getElementById('hosts-list');

    function hostLinks(hostId) {
        // 用解析后的归属，兼容只有 device 的旧数据
        return links.filter(link => getLinkHost(link)?.id === hostId);
    }

    function notify(text, type) {
        window.showMessage?.(text, type);
    }

    function firstAddress(link) {
        const urls = getSafeLinkUrls(link);
        return urls[0]?.address || '';
    }

    function refreshAll() {
        renderLinksByCategory(links);
        renderLinksInSettingsIfVisible(links);
        window.updateCategoryDatalist?.();
        renderHostsInSettings();
        window.updateStorageInfo?.();
    }

    function persistHosts(hosts, message) {
        saveHosts(hosts);
        refreshAll();
        if (message) notify(message);
    }

    function createServiceChip(link) {
        // 端口服务没有网页地址：做成按钮，点开二级详情看监听 / 连接 / 凭证引用
        if (link.kind === 'service') {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'host-service-chip is-service';
            const meta = window.ServiceMeta;
            const icon = document.createElement('i');
            icon.className = meta?.serviceIconFor?.(link) || 'ri-server-line';
            icon.setAttribute('aria-hidden', 'true');
            chip.append(icon, document.createTextNode(` ${link.name || '未命名'} · ${String(link.protocol || 'tcp').toUpperCase()} ${link.port}`));
            chip.title = [link.name, meta?.serviceSummary?.(link), link.listen, '点击查看监听与连接信息'].filter(Boolean).join('\n');
            chip.addEventListener('click', () => window.openResourceDetails?.(link, chip));
            if (link.enabled === false) chip.classList.add('is-disabled');
            return chip;
        }
        const address = firstAddress(link);
        const chip = document.createElement(address ? 'a' : 'span');
        chip.className = 'host-service-chip';
        chip.textContent = link.name || '未命名';
        chip.title = [link.name, link.description, address].filter(Boolean).join('\n');
        if (address) {
            chip.href = address;
            chip.target = linkTargetAttr();
            if (chip.target === '_blank') chip.rel = 'noopener noreferrer';
        }
        if (link.enabled === false) chip.classList.add('is-disabled');
        return chip;
    }

    function createMergeSelect(host, hosts, card) {
        const select = document.createElement('select');
        select.className = 'host-merge-select';
        select.setAttribute('aria-label', `把 ${host.name} 的服务合并到另一台主机`);
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = '合并到…';
        select.append(placeholder);
        hosts.filter(item => item.id !== host.id).forEach(item => {
            const option = document.createElement('option');
            option.value = item.id;
            const count = hostLinks(item.id).length;
            option.textContent = `${item.name}（${count}）`;
            select.append(option);
        });
        if (select.options.length === 1) {
            select.disabled = true;
            select.title = '只有一台主机，无需合并';
        }
        select.addEventListener('change', () => {
            const targetId = select.value;
            if (!targetId) return;
            const target = hosts.find(item => item.id === targetId);
            if (!target) return;
            const count = hostLinks(host.id).length;
            if (!confirm(`把「${host.name}」的 ${count} 个服务合并到「${target.name}」？\n合并后「${host.name}」会被删除，服务不会丢。`)) {
                select.value = '';
                return;
            }
            links.forEach(link => {
                if (link.hostId === host.id) link.hostId = target.id;
            });
            const next = getHosts().filter(item => item.id !== host.id);
            window.persistLinks?.();
            persistHosts(next, `已把 ${count} 个服务合并到「${target.name}」`);
            card.remove();
        });
        return select;
    }

    function createHostCard(host, hosts) {
        const card = document.createElement('article');
        card.className = 'host-card';
        card.dataset.hostId = host.id;

        const head = document.createElement('div');
        head.className = 'host-card-head';

        const icon = document.createElement('span');
        icon.className = 'host-card-icon';
        icon.innerHTML = '<i class="ri-computer-line" aria-hidden="true"></i>';

        const main = document.createElement('div');
        main.className = 'host-card-main';

        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.className = 'host-name-input';
        nameInput.value = host.name;
        nameInput.maxLength = 40;
        nameInput.setAttribute('aria-label', `主机名称：${host.name}`);
        nameInput.addEventListener('keydown', event => {
            if (event.key === 'Enter') nameInput.blur();
        });
        nameInput.addEventListener('change', () => {
            const next = nameInput.value.trim();
            const current = getHosts();
            const self = current.find(item => item.id === host.id);
            if (!self) return;
            if (!next) {
                nameInput.value = self.name;
                notify('主机名称不能为空', 'error');
                return;
            }
            if (current.some(item => item.id !== host.id && item.name.toLowerCase() === next.toLowerCase())) {
                nameInput.value = self.name;
                notify(`已经有名为「${next}」的主机了`, 'error');
                return;
            }
            if (next === self.name) return;
            self.name = next.slice(0, window.HostRegistry?.NAME_MAX || 40);
            self.updatedAt = new Date().toISOString();
            persistHosts(current, `主机已改名为「${self.name}」`);
        });

        const meta = document.createElement('div');
        meta.className = 'host-card-meta';

        if (host.hostname) {
            const hostname = document.createElement('span');
            hostname.className = 'host-hostname';
            hostname.title = '扫描时自动登记的主机名，用作匹配依据';
            hostname.innerHTML = '<i class="ri-fingerprint-line" aria-hidden="true"></i>';
            hostname.append(document.createTextNode(host.hostname));
            meta.append(hostname);
        }

        const idButton = document.createElement('button');
        idButton.type = 'button';
        idButton.className = 'host-id';
        idButton.title = '复制主机唯一 ID（给 API / AI 收集用）';
        idButton.textContent = host.id;
        idButton.addEventListener('click', async () => {
            try {
                if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(host.id);
                else window.prompt('主机 ID', host.id);
                notify('已复制主机 ID');
            } catch { window.prompt('主机 ID', host.id); }
        });
        meta.append(idButton);

        const count = document.createElement('span');
        count.className = 'host-count';
        const linkCount = hostLinks(host.id).length;
        count.textContent = `${linkCount} 个服务`;
        meta.append(count);

        main.append(nameInput, meta);

        const actions = document.createElement('div');
        actions.className = 'host-card-actions';

        const mergeSelect = createMergeSelect(host, hosts, card);
        actions.append(mergeSelect);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'host-delete-btn';
        remove.title = linkCount ? '还有服务挂在这台主机上，先合并或改归属' : '删除这台主机';
        remove.setAttribute('aria-label', `删除主机 ${host.name}`);
        remove.innerHTML = '<i class="ri-delete-bin-line" aria-hidden="true"></i>';
        remove.disabled = linkCount > 0;
        remove.addEventListener('click', () => {
            const current = getHosts();
            const used = hostLinks(host.id).length;
            if (used) {
                notify(`「${host.name}」还有 ${used} 个服务，先合并或改归属再删除`, 'warning');
                return;
            }
            if (!confirm(`删除主机「${host.name}」？`)) return;
            persistHosts(current.filter(item => item.id !== host.id), '已删除主机');
        });
        actions.append(remove);

        head.append(icon, main, actions);

        const services = document.createElement('div');
        services.className = 'host-services';
        const assigned = links.filter(link => getLinkHost(link)?.id === host.id);
        if (assigned.length) {
            assigned.forEach(link => services.append(createServiceChip(link)));
        } else {
            const empty = document.createElement('span');
            empty.className = 'host-services-empty';
            empty.textContent = '还没有服务归属这台主机';
            services.append(empty);
        }

        card.append(head, services);
        return card;
    }

    function renderHostsInSettings() {
        const box = listBox();
        if (!box) return;
        box.replaceChildren();
        const hosts = getHosts();
        const empty = document.getElementById('hosts-empty');

        if (!hosts.length) {
            box.hidden = true;
            if (empty) empty.hidden = false;
        } else {
            box.hidden = false;
            if (empty) empty.hidden = true;
            hosts.forEach(host => box.append(createHostCard(host, hosts)));
        }

        // 未归属统计：既有链接没有任何主机，也有主机表里查不到归属的
        const unassigned = links.filter(link => !getLinkHost(link));
        const hint = document.getElementById('hosts-unassigned');
        if (hint) {
            hint.textContent = unassigned.length
                ? `${links.length} 条链接中，有 ${unassigned.length} 条没有指定主机（多为路由器、公网站点或手动添加的入口）。`
                : `全部 ${links.length} 条链接都已归属到主机。`;
        }
        const syncCount = document.getElementById('hosts-sync-count');
        if (syncCount) syncCount.textContent = hosts.length ? `共 ${hosts.length} 台` : '';
    }

    window.renderHostsInSettings = renderHostsInSettings;

    document.getElementById('host-add-btn')?.addEventListener('click', () => {
        if (!window.HostRegistry) return;
        const hosts = getHosts();
        let index = hosts.length + 1;
        let name = '新主机';
        while (hosts.some(host => host.name === name)) name = `新主机 ${++index}`;
        const { host } = window.HostRegistry.ensureHost(hosts, { name });
        persistHosts(hosts, '已添加主机，改个名字吧');
        const input = document.querySelector(`.host-card[data-host-id="${host.id}"] .host-name-input`);
        input?.focus();
        input?.select();
    });

    // 从链接补建：把旧 device 字符串或悬空 hostId 重新登记成主机
    document.getElementById('host-sync-btn')?.addEventListener('click', () => {
        const before = getHosts().length;
        const changed = migrateHostsInPlace();
        const after = getHosts().length;
        if (changed) window.persistLinks?.();
        refreshAll();
        notify(changed ? `已补建 ${after - before} 台主机` : '没有需要补建的主机');
    });
})();
