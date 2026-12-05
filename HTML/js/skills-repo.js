/* skills-repo.js — 设置 → 数据 → Skills 仓库
 *
 * GitHub 仓库 → 导航服务器托管 → /skills/… 地址。
 * 同步成功后把链接重新拉一遍（先清掉本地草稿标记，避免旧草稿盖掉刚导入的条目）。
 */
(function () {
    const repoInput = document.getElementById('skills-repo-input');
    const branchInput = document.getElementById('skills-repo-branch');
    const tokenInput = document.getElementById('skills-repo-token');
    const autoImportSelect = document.getElementById('skills-repo-auto-import');
    const syncButton = document.getElementById('skills-repo-sync');
    const saveButton = document.getElementById('skills-repo-save');
    const statusBox = document.getElementById('skills-repo-status');
    const listBox = document.getElementById('skills-repo-list');
    if (!repoInput || !syncButton || !statusBox) return;

    function setStatus(text, state) {
        statusBox.textContent = text || '';
        statusBox.dataset.state = state || '';
    }

    function skillUrl(skill, baseUrl) {
        if (skill.url) return skill.url;
        const dir = skill.dir && skill.dir !== '.'
            ? skill.dir.split('/').map(encodeURIComponent).join('/') + '/'
            : '';
        return (baseUrl || location.origin) + '/skills/' + dir;
    }

    function renderSkills(skills, baseUrl) {
        listBox.replaceChildren();
        if (!Array.isArray(skills) || !skills.length) return;
        skills.slice(0, 60).forEach(skill => {
            const row = document.createElement('div');
            row.className = 'skills-repo-item';
            const name = document.createElement('span');
            name.className = 'skills-repo-item-name';
            name.textContent = skill.name || skill.dir;
            name.title = skill.description || skill.dir;
            const code = document.createElement('code');
            const url = skillUrl(skill, baseUrl);
            code.textContent = url;
            code.title = url;
            const copy = document.createElement('button');
            copy.type = 'button';
            copy.className = 'btn-secondary';
            copy.textContent = '复制';
            copy.addEventListener('click', () => {
                navigator.clipboard?.writeText(url)
                    .then(() => window.showMessage?.('地址已复制', 'success'))
                    .catch(() => window.showMessage?.('复制失败', 'error'));
            });
            row.append(name, code, copy);
            listBox.append(row);
        });
    }

    async function readConfig() {
        const response = await fetch('api/skills/repo', { cache: 'no-store' });
        if (!response.ok) throw new Error('读取 Skills 仓库配置失败');
        return response.json();
    }

    async function loadList() {
        try {
            const response = await fetch('api/skills/list', { cache: 'no-store' });
            if (!response.ok) return;
            const data = await response.json();
            renderSkills(data.skills);
        } catch { /* 列表失败不影响配置展示 */ }
    }

    function fillForm(config) {
        repoInput.value = config.repo || '';
        branchInput.value = config.branch || 'main';
        tokenInput.value = '';
        tokenInput.placeholder = config.hasToken ? '已配置（留空表示不修改）' : '留空表示不修改';
        autoImportSelect.value = config.autoImport === false ? 'off' : 'on';
    }

    function describe(config) {
        const parts = [];
        if (config.lastSyncAt) parts.push('上次同步 ' + new Date(config.lastSyncAt).toLocaleString());
        if (config.skillCount) parts.push(config.skillCount + ' 个技能');
        if (config.lastError) parts.push('错误：' + config.lastError);
        return parts.join(' · ') || '尚未同步';
    }

    async function load() {
        try {
            const config = await readConfig();
            fillForm(config);
            setStatus(describe(config), config.lastError ? 'error' : config.lastSyncAt ? 'ok' : '');
            if (config.repo) await loadList();
        } catch (error) {
            setStatus(String(error.message || error), 'error');
        }
    }

    async function save() {
        const payload = {
            repo: repoInput.value.trim(),
            branch: branchInput.value.trim() || 'main',
            autoImport: autoImportSelect.value !== 'off'
        };
        if (tokenInput.value.trim()) payload.token = tokenInput.value.trim();
        const response = await fetch('api/skills/repo', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || '保存失败');
        tokenInput.value = '';
        tokenInput.placeholder = data.hasToken ? '已配置（留空表示不修改）' : '留空表示不修改';
        return data;
    }

    // 同步后重新拉取链接：先清掉本地草稿标记，避免草稿把刚导入的条目覆盖回去
    async function reloadLinks() {
        try {
            if (typeof window.setSetting === 'function') window.setSetting('navigationDirty', false);
            if (typeof window.loadNavigationSource === 'function') await window.loadNavigationSource();
            if (typeof window.getNavigationItems === 'function' && typeof window.renderLinksByCategory === 'function') {
                window.renderLinksByCategory(window.getNavigationItems());
            }
        } catch { /* 刷新失败时至少设置已保存 */ }
    }

    async function sync() {
        if (!repoInput.value.trim()) {
            setStatus('请先填写仓库，例如 owner/repo', 'error');
            repoInput.focus();
            return;
        }
        syncButton.disabled = true;
        saveButton.disabled = true;
        setStatus('正在同步…', 'saving');
        try {
            await save();
            const response = await fetch('api/skills/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}'
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || '同步失败');
            const imported = data.imported || {};
            const count = Array.isArray(data.skills) ? data.skills.length : 0;
            setStatus(`同步完成：${count} 个技能 · 新增 ${imported.added || 0}、更新 ${imported.updated || 0}、移除 ${imported.removed || 0}`, 'ok');
            renderSkills(data.skills, data.baseUrl);
            window.showMessage?.('Skills 仓库已同步', 'success');
            await reloadLinks();
        } catch (error) {
            setStatus(String(error.message || error), 'error');
            window.showMessage?.(String(error.message || error), 'error');
        } finally {
            syncButton.disabled = false;
            saveButton.disabled = false;
        }
    }

    syncButton.addEventListener('click', sync);
    saveButton.addEventListener('click', async () => {
        saveButton.disabled = true;
        try {
            const data = await save();
            setStatus('设置已保存' + (data.repo ? ' · 点「保存并同步」拉取仓库' : ''), 'ok');
            window.showMessage?.('Skills 仓库设置已保存', 'success');
        } catch (error) {
            setStatus(String(error.message || error), 'error');
        } finally {
            saveButton.disabled = false;
        }
    });

    // 托管目录是服务端动态路由（不是静态文件），用按钮打开而不是写死在 href 里
    const openButton = document.getElementById('skills-repo-open');
    if (openButton) openButton.addEventListener('click', () => window.open('skills/', '_blank', 'noopener'));

    load();
})();
