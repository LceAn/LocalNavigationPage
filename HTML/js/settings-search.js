/* 设置查找。只索引标题、控件名称及快捷方式的公开描述，不读取输入值和 API 示例。 */
function scoreSettingsMatch(words, title, context = '') {
    const name = String(title || '').toLowerCase();
    const text = name + ' ' + context.toLowerCase();
    if (!words.every(word => text.includes(word))) return 0;
    // 搜索配置时，仅在明确查找删除等操作时列出它们。
    const destructive = name.match(/^(清空|删除|清除|重置|恢复默认)/);
    if (destructive && !words.some(word => word.startsWith(destructive[0]))) return 0;
    const phrase = words.join(' ');
    if (name === phrase) return 100;
    if (name.startsWith(phrase)) return 90;
    if (name.includes(phrase)) return 80;
    return words.some(word => name.includes(word)) ? 65 : 30;
}

function initSettingsSearch({ activate, reveal }) {
    const input = document.getElementById('settings-search-input');
    const clear = document.getElementById('clear-settings-search');
    const count = document.getElementById('settings-search-count');
    const results = document.getElementById('settings-results');
    const content = document.querySelector('#settings-box > .settings-content');
    const aliases = {
        'homecontent.weather': '天气预报 温度 城市 定位',
        'homecontent.network': '网络环境 家里 公司 局域网 内网穿透 公网 tailscale 线路 延迟 ping',
        'weatherfx.master': '动态天气 雨雪 雾天 降温 天气特效',
        'weatherfx.preview': '雨 雪 雾 降温 特效预览',
        'components.studio': '自由桌面 拖动 拖拽 缩放 组件大小 4×4 5×5 4×6 网格布局 组件库 时钟字号 表盘 便签 待办 日历 计时 倒数 世界时钟',
        'appearance.theme': '主题模式 界面风格 经典 旧版 老版 晴海 新版 皮肤 浅色模式 深色模式 昼夜 夜间 跟随系统',
        'data.import-export': '导入 导出 备份 恢复',
        'interaction.keys': '键盘 快捷键',
        'api.token': 'api key token 密钥',
        'api.endpoints': 'api 接口 端点',
        'api.example': 'api curl 示例',
        'api.base': 'api url 地址'
    };
    let index = [];
    let matches = [];
    let selected = -1;
    function buildIndex() {
        index = [];
        for (const panel of content.querySelectorAll('.tab-content')) {
            const tab = panel.id.replace(/-tab$/, '');
            const btn = document.getElementById('tab-' + tab);
            if (!btn) continue;
            const label = btn.querySelector('.tab-button-text span').textContent.trim();
            const group = btn.closest('.tab-group').querySelector('.tab-group-name').textContent.trim();
            const icon = btn.querySelector('i')?.className || 'ri-settings-3-line';
            index.push({ title: label, path: group, icon, tab, text: '' });
            for (const section of panel.querySelectorAll('.settings-section')) {
                const title = section.querySelector('.section-title-left span, .section-title span')?.textContent.trim();
                if (!title) continue;
                const fields = [...section.querySelectorAll('.option-header span, .data-action-btn span, label[for], .option-item [aria-label], .theme-option, .appearance-modes button')]
                    .map(el => ({ name: (el.getAttribute('aria-label') || el.textContent).trim(), target: el.closest('.option-item, .data-action-btn') || el }))
                    .filter(field => field.name && field.name.length < 56);
                for (const tabButton of section.querySelectorAll('.widget-tab[data-keywords]')) {
                    for (const name of tabButton.dataset.keywords.split('|')) fields.push({ name, target: tabButton });
                }
                index.push({ title, path: label, icon, tab, section, fields, text: aliases[section.dataset.sectionId] || '' });
            }
        }
    }

    function find(query) {
        const words = query.toLowerCase().split(/\s+/);
        const hits = [];
        for (const item of index) {
            let score = item.title === item.path ? 0 : scoreSettingsMatch(words, item.title, item.text);
            let field;
            for (const option of item.fields || []) {
                const rank = scoreSettingsMatch(words, option.name, item.title + ' ' + item.path);
                if (rank > score && rank > 30) { score = rank; field = option; }
            }
            if (score) hits.push({ ...item, score, field });
        }
        const entries = [];
        for (const link of getNavigationItems(links, true)) {
            const text = getLinkSearchText(link);
            if (!words.every(word => text.includes(word))) continue;
            entries.push({
                title: link.name, path: '快捷方式 · ' + (link.category || '未分类') + (link.enabled === false ? ' · 已停用' : ''),
                icon: 'ri-links-line', link, score: scoreSettingsMatch(words, link.name, text)
            });
        }
        entries.sort((a, b) => b.score - a.score);
        const total = hits.length + entries.length;
        count.textContent = total ? total + ' 项' : '无结果';
        hits.push(...entries.slice(0, 8));
        hits.sort((a, b) => b.score - a.score);
        if (entries.length > 1) {
            hits.splice(hits.findIndex(hit => hit.link), 0, {
                title: '查看全部匹配的快捷方式', path: entries.length + ' 项', icon: 'ri-filter-3-line', query
            });
        }
        return hits;
    }

    function select(i) {
        if (!matches.length) return;
        if (selected >= 0) results.children[selected]?.setAttribute('aria-selected', 'false');
        selected = (i + matches.length) % matches.length;
        const row = results.children[selected];
        row.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', row.id);
        row.scrollIntoView({ block: 'nearest' });
    }

    function reset() {
        input.value = '';
        clear.hidden = true;
        count.textContent = '';
        results.hidden = true;
        results.replaceChildren();
        content.inert = false;
        matches = [];
        selected = -1;
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }

    function choose(i) {
        const hit = matches[i];
        if (!hit) return;
        reset();
        if (hit.link || hit.query) {
            resetLinksFilters(hit.query || '');
            activate('links');
            const row = hit.link && [...document.querySelectorAll('#existing-links .settings-link-item')]
                .find(node => node.dataset.linkId === String(hit.link.ID));
            reveal(row || document.getElementById('links-group-filter'));
        } else {
            activate(hit.tab);
            if (hit.field?.target.dataset?.widget) hit.field.target.click();
            reveal(hit.field?.target || hit.section || document.getElementById('tab-' + hit.tab));
        }
    }

    function search() {
        const query = input.value.trim();
        if (!query) { reset(); return; }
        if (!index.length) buildIndex();
        matches = find(query);
        selected = -1;
        input.removeAttribute('aria-activedescendant');
        results.replaceChildren();
        for (const [i, hit] of matches.entries()) {
            const row = document.createElement('div');
            row.id = 'settings-match-' + i;
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', 'false');
            const glyph = document.createElement('i');
            glyph.className = hit.icon;
            glyph.setAttribute('aria-hidden', 'true');
            const name = document.createElement('strong');
            name.textContent = hit.field?.name || hit.title;
            const path = document.createElement('small');
            path.textContent = hit.field ? hit.path + ' / ' + hit.title : hit.path;
            row.append(glyph, name, path);
            row.addEventListener('click', () => choose(i));
            results.append(row);
        }
        if (!matches.length) {
            const empty = document.createElement('p');
            empty.textContent = '没有匹配的设置或快捷方式，请换个关键词';
            results.append(empty);
        }
        results.hidden = false;
        content.inert = true;
        clear.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        results.scrollTop = 0;
        select(0);
    }

    input.addEventListener('input', event => { if (!event.isComposing) search(); });
    input.addEventListener('compositionend', search);
    input.addEventListener('keydown', event => {
        if (event.isComposing || event.keyCode === 229 || results.hidden) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            select(selected + (event.key === 'ArrowDown' ? 1 : -1));
        } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(selected);
        }
    });
    clear.addEventListener('click', () => { reset(); input.focus(); });
    reset();
    return { reset, input, results };
}
