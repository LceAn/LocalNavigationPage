/* 可选的首页小组件。私人内容使用独立的浏览器存储，不进入共享配置、链接同步或配置备份。 */
(function (global) {
    'use strict';

    const catalog = {
        calendar: ['月历', 'calendar-2', '翻月与今天', '简约', '格子月历'],
        tasks: ['待办', 'check-double', '勾选今天的任务', '清单', '任务卡'],
        notes: ['便签', 'sticky-note', '随写随存', '横线纸', '点阵纸'],
        focus: ['专注计时', 'timer', '专注与短休息', '进度条', '圆环'],
        countdown: ['倒数日', 'calendar', '记录重要日期', '简约', '票根'],
        world: ['世界时钟', 'earth', '对照两个时区', '简约', '日夜'],
        progress: ['时间进度', 'pie-chart-2', '今天、本周、今年', '进度条', '圆环'],
        network: ['线路概览', 'pulse', '本机探测结果', '数字', '状态条'],
        tools: ['AI 工具箱', 'robot-2', '模型、MCP 与技能', '简约', '彩色']
    };
    const prefix = 'lnp:desk:';
    // 在快捷抽屉、布局切换之间保留未提交的草稿，关闭页面时自动释放。
    let taskDraft = '';
    let taskEdit = null;
    let removedTasks = [];
    let onlyPending = false;
    const noteKeys = ['notes', 'notes-2', 'notes-3'];
    const noteDrafts = new Map();
    let noteIndex = 0;
    try {
        const index = Number(global.sessionStorage?.getItem(prefix + 'noteIndex'));
        if (Number.isInteger(index) && noteKeys[index]) noteIndex = index;
    } catch { /* 会话存储关闭时仍可以在本页切换 */ }
    let eventDraft = null;
    const day = 86400000;
    function civilDate(date) {
        return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    }
    function daysUntil(value, now = new Date()) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
        const date = new Date(value + 'T00:00:00.000Z');
        if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) return null;
        return (+date - civilDate(now)) / day;
    }
    function timeFractions(date) {
        const midnight = civilDate(date);
        const year = date.getFullYear();
        const today = (date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds()) / 86400;
        const week = ((date.getDay() + 6) % 7 + today) / 7;
        const start = Date.UTC(year, 0);
        return [today, week, (midnight + today * day - start) / (Date.UTC(year + 1, 0) - start)];
    }
    function monthCells(year, month) {
        const offset = (new Date(year, month, 1).getDay() + 6) % 7;
        const days = new Date(year, month + 1, 0).getDate();
        return Array.from({ length: 42 }, (_, i) => i < offset || i >= offset + days ? 0 : i + 1 - offset);
    }
    const periods = [5, 15, 25, 50];
    const validDuration = n => Number.isInteger(n) && n >= 1 && n <= 180;
    let durationDraft = null;
    function timer(value, now = Date.now()) {
        const minutes = validDuration(value?.minutes) ? value.minutes : 25;
        const max = minutes * 60;
        const until = Number.isFinite(value?.until) && value.until > 0 ? value.until : 0;
        const left = until ? Math.ceil((until - now) / 1000) : value?.left;
        const seconds = Number.isInteger(left) ? Math.max(0, Math.min(max, left)) : max;
        return { minutes, left: seconds, until: seconds ? until : 0 };
    }
    function routeSummary(addresses, lookup) {
        const result = { online: 0, offline: 0, unknown: 0, fastest: null };
        for (const address of new Set(addresses)) {
            const status = lookup(address);
            if (!status || status.online === undefined) result.unknown++;
            else if (status.online === false) result.offline++;
            else {
                result.online++;
                if (Number.isFinite(status.ms) && status.ms >= 0) {
                    result.fastest = Math.min(result.fastest ?? Infinity, status.ms);
                }
            }
        }
        return result;
    }
    const make = (tag, cls, text) => {
        const node = document.createElement(tag);
        node.className = cls;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    function glyph(name) {
        const icon = make('i', 'ri-' + name + '-line');
        icon.setAttribute('aria-hidden', 'true');
        return icon;
    }
    function action(label, icon, run, text = '') {
        const button = make('button', 'desk-action', text);
        button.type = 'button';
        button.title = label;
        button.setAttribute('aria-label', label);
        if (icon) button.prepend(glyph(icon));
        button.addEventListener('click', run);
        return button;
    }
    function input(label, type = 'text') {
        const field = make('input', 'desk-field');
        field.type = type;
        field.placeholder = label;
        field.setAttribute('aria-label', label);
        return field;
    }
    function read(key) {
        try { return JSON.parse(localStorage.getItem(prefix + key)); }
        catch { return null; }
    }
    function save(key, value) {
        try {
            localStorage.setItem(prefix + key, JSON.stringify(value));
            return true;
        } catch {
            global.showMessage?.('本机存储不可用，当前修改尚未保存', 'error');
            return false;
        }
    }

    function calendar(node, head) {
        const nav = make('div', 'desk-cal-nav');
        const today = action('回到本月', null, () => { offset = 0; render(); });
        const jump = action('查看倒数日所在月份', 'calendar-event', () => {
            const iso = read('countdown')?.date;
            if (daysUntil(iso) == null) return;
            const now = new Date();
            offset = (Number(iso.slice(0, 4)) - now.getFullYear()) * 12 + Number(iso.slice(5, 7)) - 1 - now.getMonth();
            render();
        });
        let offset = 0;
        const prev = action('上个月', 'arrow-left-s', () => { offset--; render(); });
        const next = action('下个月', 'arrow-right-s', () => { offset++; render(); });
        nav.append(prev, today, jump, next);
        const grid = make('div', 'desk-month');
        head.replaceChildren(nav);
        node.append(grid);
        let printed;
        function render() {
            const now = new Date();
            const month = new Date(now.getFullYear(), now.getMonth() + offset, 1);
            const year = month.getFullYear();
            const index = month.getMonth();
            prev.disabled = year <= 100 && index === 0;
            next.disabled = year >= 9999 && index === 11;
            const prefix = String(year).padStart(4, '0') + '-' + String(index + 1).padStart(2, '0') + '-';
            const entry = read('countdown');
            const target = daysUntil(entry?.date) !== null && Number(entry.date.slice(0, 4)) >= 100 ? entry.date : '';
            jump.hidden = !target;
            jump.title = target ? '定位到 ' + target : '查看倒数日所在月份';
            today.textContent = year + ' 年 ' + (index + 1) + ' 月';
            const cells = Array.from('一二三四五六日', label => make('span', 'desk-weekday', label));
            const linked = mounted.get('countdown');
            const cursor = target.startsWith(prefix) ? Number(target.slice(8)) : !offset ? now.getDate() : 1;
            const buttons = [];
            monthCells(year, index).forEach(date => {
                const iso = date && prefix + String(date).padStart(2, '0');
                const cell = make(date && linked ? 'button' : 'span', 'desk-day', date || '');
                if (date && !offset && date === now.getDate()) cell.setAttribute('aria-current', 'date');
                if (date && iso === target) {
                    cell.dataset.event = 'true';
                    cell.title = entry.name || '倒数日';
                }
                if (date && linked) {
                    cell.type = 'button';
                    cell.tabIndex = date === cursor ? 0 : -1;
                    cell.title = (cell.title ? cell.title + ' · ' : '') + '填入倒数日';
                    cell.setAttribute('aria-label', iso + ' ' + cell.title);
                    cell.addEventListener('click', () => linked.pick(iso));
                    cell.addEventListener('keydown', e => {
                        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 7, ArrowUp: -7 }[e.key];
                        if (!step) return;
                        e.preventDefault();
                        const dest = buttons[date - 1 + step];
                        if (!dest) return;
                        buttons.forEach(button => { button.tabIndex = button === dest ? 0 : -1; });
                        dest.focus();
                    });
                    buttons.push(cell);
                }
                cells.push(cell);
            });
            grid.replaceChildren(...cells);
            printed = civilDate(now);
        }
        render();
        return { reload: render, refresh() { if (printed !== civilDate(new Date())) render(); } };
    }
    function tasks(node, head) {
        const count = action('只看未完成', null, () => { onlyPending = !onlyPending; render(); });
        count.className += ' desk-count desk-task-count';
        const restore = action('撤销上次删除', 'arrow-go-back', () => {
            const items = current();
            const missing = removedTasks.filter(({ item }) => !items.some(t => t.id === item.id));
            if (items.length + missing.length > 80) return global.showMessage?.('先留出足够的待办位置');
            for (const { item, index } of missing) items.splice(index, 0, item);
            if (save('tasks', items)) {
                removedTasks = [];
                onlyPending = false;
                render();
            }
        });
        const clear = action('清理已完成待办', 'delete-bin-6', () => discard(item => item.done));
        head.append(count, clear, restore);
        const form = make('form', 'desk-task-entry');
        const field = input('添加待办');
        field.maxLength = 160;
        field.value = taskEdit?.draft ?? taskDraft;
        field.addEventListener('input', () => {
            if (taskEdit) taskEdit.draft = field.value;
            else taskDraft = field.value;
        });
        const add = action('加入待办', 'add', () => {});
        add.type = 'submit';
        function finishEdit() {
            taskEdit = null;
            field.value = taskDraft;
            render();
        }
        const cancel = action('取消编辑待办', 'close', finishEdit);
        form.append(field, add, cancel);
        field.addEventListener('keydown', e => {
            if (taskEdit && !e.isComposing && e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                finishEdit();
            }
        });
        const list = make('div', 'desk-task-list');
        node.append(form, list);
        function current() {
            const data = read('tasks');
            return Array.isArray(data) ? data.filter(item => item && typeof item.id === 'string' && typeof item.text === 'string').slice(0, 80) : [];
        }
        function update(items) {
            if (!save('tasks', items)) return false;
            render();
            return true;
        }
        function discard(matches) {
            const items = current();
            const removed = items.map((item, index) => ({ item, index })).filter(({ item }) => matches(item));
            if (!removed.length || !save('tasks', items.filter(item => !matches(item)))) return;
            removedTasks = removed;
            if (taskEdit && removed.some(({ item }) => item.id === taskEdit.id)) finishEdit();
            else render();
            global.showMessage?.('移除 ' + removed.length + ' 条待办，可在卡片右上角撤销');
        }
        form.addEventListener('submit', event => {
            event.preventDefault();
            const text = field.value.trim();
            if (!text) return field.focus();
            const items = current();
            if (taskEdit) {
                const item = items.find(t => t.id === taskEdit.id);
                if (!item || item.text !== taskEdit.original) {
                    global.showMessage?.('此待办已在另一页修改或移除，当前草稿已保留', 'error');
                    return field.focus();
                }
                item.text = text;
                if (save('tasks', items)) finishEdit();
            } else {
                if (items.length >= 80) return global.showMessage?.('已达 80 条，请先清理已完成项');
                items.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), text, done: false });
                if (update(items)) field.value = taskDraft = '';
            }
            field.focus();
        });
        function render() {
            const items = current();
            const done = items.filter(i => i.done).length;
            count.textContent = done + ' / ' + items.length;
            count.title = onlyPending ? '显示全部待办' : '只看未完成';
            count.setAttribute('aria-label', count.title);
            count.setAttribute('aria-pressed', String(onlyPending));
            clear.hidden = !done;
            restore.hidden = !removedTasks.length;
            cancel.hidden = !taskEdit;
            add.firstElementChild.className = taskEdit ? 'ri-check-line' : 'ri-add-line';
            add.title = taskEdit ? '保存待办' : '加入待办';
            add.setAttribute('aria-label', add.title);
            field.placeholder = taskEdit ? '编辑待办' : '添加待办';
            field.setAttribute('aria-label', field.placeholder);
            list.replaceChildren();
            const shown = items.filter(item => !onlyPending || !item.done)
                .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
            if (!shown.length) list.append(make('span', 'desk-muted', items.length ? '待办已全部完成' : '写下今天的第一件事'));
            for (const item of shown) {
                const row = make('div', 'desk-task');
                const check = document.createElement('input');
                check.type = 'checkbox';
                check.checked = Boolean(item.done);
                const label = make('label', '');
                label.append(check, make('span', '', item.text));
                check.addEventListener('change', () => {
                    const next = current().map(t => t.id === item.id ? { ...t, done: check.checked } : t);
                    if (!update(next)) check.checked = !check.checked;
                    else if (!onlyPending) list.querySelectorAll('input')[shown.indexOf(item)]?.focus({ preventScroll: true });
                    else count.focus({ preventScroll: true });
                });
                const pin = action((item.pinned ? '取消置顶 ' : '置顶待办 ') + item.text, 'pushpin', () => {
                    update(current().map(t => t.id === item.id ? { ...t, pinned: !t.pinned } : t));
                });
                pin.setAttribute('aria-pressed', String(Boolean(item.pinned)));
                const edit = action('编辑待办 ' + item.text, 'edit', () => {
                    if (taskEdit?.id === item.id) return field.focus();
                    if (taskEdit && taskEdit.draft !== taskEdit.original && !global.confirm('放弃当前待办的修改？')) return;
                    taskEdit = { id: item.id, original: item.text, draft: item.text };
                    field.value = item.text;
                    render();
                    field.focus();
                    field.select?.();
                });
                row.append(label, pin, edit, action('删除待办 ' + item.text, 'close', () => discard(t => t.id === item.id)));
                list.append(row);
            }
        }
        render();
        return { reload: render };
    }
    function notes(node, head) {
        const status = make('small', 'desk-count');
        status.setAttribute('role', 'status');
        const tabs = make('div', 'desk-note-choices');
        tabs.setAttribute('role', 'group');
        tabs.setAttribute('aria-label', '切换便签');
        const pages = noteKeys.map((_, i) => action('便签 ' + (i + 1), null, () => selectPage(i), String(i + 1)));
        tabs.append(...pages);
        head.append(tabs, status);
        const field = make('textarea', 'desk-note');
        field.placeholder = '在这里随手记下…';
        field.setAttribute('aria-label', '便签内容');
        field.maxLength = 10000;
        node.append(field);
        const currentText = () => {
            const text = read(noteKeys[noteIndex]);
            return typeof text === 'string' ? text : '';
        };
        let original = currentText();
        let conflict = false;
        function refreshTabs() {
            pages.forEach((btn, i) => {
                btn.setAttribute('aria-pressed', String(noteIndex === i));
                btn.dataset.pending = String(noteDrafts.has(noteKeys[i]));
            });
            field.title = '便签 ' + (noteIndex + 1) + ' · ' + field.value.length + ' / 10000';
        }
        function reload(force = false) {
            const text = currentText();
            const draft = noteDrafts.get(noteKeys[noteIndex]);
            if (draft) {
                if (field.value !== draft.value) field.value = draft.value;
                original = draft.original;
                conflict = text !== original && text !== field.value;
            } else if (!force && document.activeElement === field && text !== field.value) {
                conflict = text !== original;
            } else {
                if (field.value !== text) field.value = text;
                original = text;
                conflict = false;
            }
            status.textContent = conflict ? '另一页有更新' : draft ? '未保存' : '仅本机';
            refreshTabs();
        }
        function selectPage(index) {
            if (noteIndex === index) return field.focus();
            noteIndex = index;
            try { global.sessionStorage?.setItem(prefix + 'noteIndex', String(index)); } catch { /* 保留本页选择 */ }
            reload(true);
            field.focus();
        }
        function persist() {
            const key = noteKeys[noteIndex];
            if (save(key, field.value)) {
                original = field.value;
                noteDrafts.delete(key);
                status.textContent = '已保存';
            } else {
                noteDrafts.set(key, { value: field.value, original });
                status.textContent = '未保存';
            }
            refreshTabs();
        }
        field.addEventListener('input', () => {
            noteDrafts.set(noteKeys[noteIndex], { value: field.value, original });
            const current = currentText();
            conflict = current !== original && current !== field.value;
            if (conflict) {
                status.textContent = '另一页有更新';
                refreshTabs();
            } else persist();
        });
        field.addEventListener('blur', () => {
            const key = noteKeys[noteIndex];
            if (!noteDrafts.has(key)) return reload(true);
            const current = currentText();
            if (current !== original && current !== field.value && !global.confirm('其他标签页已修改便签。是否用本页文字覆盖它？取消会读取另一页内容。')) {
                noteDrafts.delete(key);
                return reload(true);
            }
            conflict = false;
            persist();
        });
        reload(true);
        return { reload };
    }
    function focus(node, head) {
        const select = make('select', 'desk-time-pick');
        select.setAttribute('aria-label', '计时时长');
        periods.forEach(value => select.add(new Option(value + ' 分钟', String(value))));
        const custom = new Option('', '');
        select.add(custom);
        select.add(new Option('自定时长…', 'custom'));
        head.append(select);
        const form = make('form', 'desk-duration');
        const field = input('自定专注时长（分钟）', 'number');
        field.min = 1;
        field.max = 180;
        field.step = 1;
        field.inputMode = 'numeric';
        field.required = true;
        const confirm = action('应用时长', 'check', () => {});
        confirm.type = 'submit';
        const cancel = action('取消修改时长', 'close', discard);
        form.append(make('span', '', '专注时长 · 1 至 180 分钟'), field, confirm, cancel);
        const row = make('div', 'desk-timer-row');
        const text = make('strong', 'desk-remaining');
        const play = action('开始专注', 'play', () => {
            const now = Date.now();
            const value = timer(read('focus'), now);
            const left = value.left || value.minutes * 60;
            save('focus', { ...value, left, until: value.until ? 0 : now + left * 1000 });
            render();
            schedule();
        });
        function discard() {
            durationDraft = null;
            render();
            select.focus();
        }
        function reset() {
            save('focus', { minutes: timer(read('focus')).minutes });
            render();
            schedule();
        }
        select.addEventListener('change', () => {
            const minutes = Number(select.value);
            const value = timer(read('focus'));
            if (!value.until && select.value === 'custom') {
                durationDraft = String(value.minutes);
                field.value = durationDraft;
                render();
                field.focus();
                field.select?.();
            } else {
                if (!value.until && validDuration(minutes)) save('focus', { minutes });
                render();
            }
        });
        field.addEventListener('input', () => { durationDraft = field.value; });
        field.addEventListener('keydown', e => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); discard(); }
        });
        form.addEventListener('submit', e => {
            e.preventDefault();
            const minutes = Number(field.value);
            if (timer(read('focus')).until) return discard();
            if (validDuration(minutes) && save('focus', { minutes })) discard();
        });
        const resetButton = action('重置专注计时', 'restart', reset);
        const bar = make('progress', 'desk-time-track');
        bar.setAttribute('aria-label', '专注计时进度');
        row.append(text, play, resetButton);
        node.append(row, bar, form);
        if (durationDraft !== null) field.value = durationDraft;
        let running, deadline;
        function render() {
            const value = timer(read('focus'));
            const label = value.until ? '暂停专注' : !value.left ? '重新专注'
                : value.left < value.minutes * 60 ? '继续专注' : '开始专注';
            if (value.until) durationDraft = null;
            form.hidden = durationDraft === null;
            row.hidden = bar.hidden = select.hidden = !form.hidden;
            custom.hidden = periods.includes(value.minutes);
            custom.value = custom.hidden ? '' : String(value.minutes);
            custom.textContent = custom.hidden ? '' : value.minutes + ' 分钟';
            select.value = String(value.minutes);
            select.disabled = Boolean(value.until);
            const next = Math.floor(value.left / 60).toString().padStart(2, '0') + ':' + (value.left % 60).toString().padStart(2, '0');
            if (text.textContent !== next) {
                text.textContent = next;
                text.dataset.long = String(next.length > 5);
            }
            if (running && !value.left) global.showMessage?.('专注计时结束');
            deadline = value.until;
            running = Boolean(value.until);
            play.firstElementChild.className = running ? 'ri-pause-line' : 'ri-play-line';
            play.title = label;
            play.setAttribute('aria-label', label);
            bar.max = value.minutes * 60;
            bar.value = bar.max - value.left;
            text.style.setProperty('--timer-angle', (bar.value / bar.max * 360) + 'deg');
        }
        render();
        return { refresh: render, reload: render, deadline: () => deadline };
    }
    function countdown(node, head) {
        const content = make('div', 'desk-countdown');
        const label = input('事件名称');
        label.maxLength = 42;
        const date = input('目标日期', 'date');
        const form = make('form', 'desk-date-form');
        const edit = action('修改倒数日', 'edit', () => { render(true); remember(); label.focus(); });
        const cancel = action('取消修改倒数日', 'close', () => {
            eventDraft = null;
            render();
            (edit.hidden ? label : edit).focus();
        });
        const done = action('保存倒数日', 'check', () => {});
        done.type = 'submit';
        date.required = true;
        form.append(label, date, done);
        head.append(edit, cancel);
        node.append(form, content);
        let last, original;
        function remember() {
            eventDraft = { name: label.value, date: date.value, original };
            cancel.hidden = false;
        }
        function render(editing = false) {
            const value = read('countdown');
            const days = daysUntil(value?.date);
            const modify = editing || days == null;
            original = JSON.stringify(value);
            last = civilDate(new Date());
            form.hidden = !modify;
            content.hidden = edit.hidden = modify;
            cancel.hidden = !editing;
            label.value = typeof value?.name === 'string' ? value.name : '';
            date.value = days == null ? '' : value.date;
            if (modify) return;
            content.replaceChildren(make('strong', '', !days ? '今天' : Math.abs(days) + ' 天'),
                make('span', '', (label.value || '目标日') + (days < 0 ? ' · 已过去' : days > 0 ? ' · 还有' : '')));
            content.title = value.date;
            content.dataset.date = value.date.replaceAll('-', ' / ');
        }
        function pick(iso) {
            if (form.hidden) render(true);
            date.value = iso;
            remember();
            node.scrollIntoView?.({ block: 'nearest' });
            label.focus();
        }
        form.addEventListener('input', remember);
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (daysUntil(date.value) == null) return;
            if (original !== JSON.stringify(read('countdown')) &&
                !global.confirm('其他标签页已修改倒数日。要覆盖它吗？取消将保留这份草稿。')) return;
            if (save('countdown', { name: label.value.trim(), date: date.value })) {
                eventDraft = null;
                render();
                mounted.get('calendar')?.reload();
                edit.focus();
            }
        });
        render(Boolean(eventDraft));
        if (eventDraft) {
            label.value = eventDraft.name;
            date.value = eventDraft.date;
            original = eventDraft.original;
        }
        return { pick, reload() { if (!eventDraft) render(); }, refresh() { if (form.hidden && last !== civilDate(new Date())) render(); } };
    }

    const zones = [
        ['上海', 'Asia/Shanghai'], ['东京', 'Asia/Tokyo'], ['新加坡', 'Asia/Singapore'],
        ['香港', 'Asia/Hong_Kong'], ['首尔', 'Asia/Seoul'], ['悉尼', 'Australia/Sydney'],
        ['迪拜', 'Asia/Dubai'], ['新德里', 'Asia/Kolkata'], ['伦敦', 'Europe/London'],
        ['巴黎', 'Europe/Paris'], ['柏林', 'Europe/Berlin'], ['莫斯科', 'Europe/Moscow'],
        ['纽约', 'America/New_York'], ['洛杉矶', 'America/Los_Angeles'], ['芝加哥', 'America/Chicago'],
        ['温哥华', 'America/Vancouver'], ['多伦多', 'America/Toronto'],
        ['台北', 'Asia/Taipei'], ['曼谷', 'Asia/Bangkok'], ['雅加达', 'Asia/Jakarta'], ['加德满都', 'Asia/Kathmandu'],
        ['奥克兰', 'Pacific/Auckland'], ['圣保罗', 'America/Sao_Paulo'], ['开普敦', 'Africa/Johannesburg'], ['UTC', 'UTC']
    ];
    // 直接比较两个地点的日历和表盘，包含夏令时及非整点时区。
    function zoneTime(format, now) {
        const p = Object.fromEntries(format.formatToParts(now).map(part => [part.type, part.value]));
        const dayOffset = (Date.UTC(+p.year, +p.month - 1, +p.day) - civilDate(now)) / day;
        const minutes = dayOffset * 1440 + (+p.hour - now.getHours()) * 60 + (+p.minute - now.getMinutes());
        const hours = Math.floor(Math.abs(minutes) / 60);
        const rest = Math.abs(minutes) % 60;
        const delta = minutes === 0 ? '同本地' : (minutes < 0 ? '−' : '+') + hours +
            (rest ? ':' + String(rest).padStart(2, '0') : 'h');
        const date = ['前天', '昨天', '', '明天', '后天'][dayOffset + 2];
        return { text: p.hour + ':' + p.minute, daylight: +p.hour >= 6 && +p.hour < 18, hint: [date, delta].filter(Boolean).join(' · ') };
    }
    function world(node) {
        const rows = [0, 1].map(i => {
            const row = make('div', 'desk-zone');
            const select = make('select', 'desk-time-pick');
            select.setAttribute('aria-label', '时区 ' + (i + 1));
            for (const [name, zone] of zones) select.add(new Option(name, zone));
            const label = make('strong', '');
            const icon = glyph('sun');
            const info = make('div', 'desk-zone-info');
            const hint = make('small', '');
            info.append(select, hint);
            row.append(icon, info, label);
            node.append(row);
            select.addEventListener('change', () => {
                save('world', rows.map(r => r.select.value));
                reload();
            });
            return { icon, select, label, hint };
        });
        function refresh() {
            const now = new Date();
            for (const { icon, label, format, hint } of rows) {
                const value = zoneTime(format, now);
                if (label.textContent !== value.text) label.textContent = value.text;
                if (hint.textContent !== value.hint) {
                    hint.textContent = value.hint;
                    hint.title = '与设备当前时间对比 · ' + value.hint;
                }
                icon.className = value.daylight ? 'ri-sun-line' : 'ri-moon-line';
            }
        }
        function reload() {
            const saved = read('world');
            rows.forEach((row, i) => {
                const timeZone = zones.find(z => z[1] === saved?.[i])?.[1] || (i ? 'America/New_York' : 'Asia/Shanghai');
                row.select.value = timeZone;
                row.format = new Intl.DateTimeFormat('en-GB', {
                    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
                    year: 'numeric', month: '2-digit', day: '2-digit'
                });
            });
            refresh();
        }
        reload();
        return { reload, refresh };
    }
    function progress(node) {
        const bars = ['今天', '本周', '今年'].map(text => {
            const row = make('div', 'desk-bar');
            const bar = make('progress', 'desk-time-track');
            bar.setAttribute('aria-label', text + '进度');
            const value = make('span', '');
            row.append(make('span', '', text), bar, value);
            node.append(row);
            return { bar, value };
        });
        function refresh() {
            timeFractions(new Date()).forEach((part, i) => {
                const { bar, value } = bars[i];
                bar.value = part;
                value.style.setProperty('--time-angle', part * 360 + 'deg');
                value.textContent = Math.floor(part * 100) + '%';
            });
        }
        refresh();
        return { refresh };
    }
    let showRoutes = false;
    function network(node, head) {
        const caption = make('small', 'desk-count');
        const toggle = action('按访问方式查看线路', 'list-check', () => {
            showRoutes = !showRoutes;
            refresh();
        });
        const retry = action('刷新本机线路', 'refresh', async () => {
            if (checking || !global.getProbeIntervalMs()) return;
            checking = true;
            refresh();
            try {
                await global.probeLinkStatuses(global.getNavigationItems());
            } catch {
                global.showMessage?.('线路刷新失败，请稍后再试', 'error');
            } finally {
                checking = false;
                refresh();
            }
        });
        const actions = make('div', 'desk-route-actions');
        actions.append(caption, retry, toggle);
        head.append(actions);
        const stats = make('div', 'desk-stats');
        const cells = ['可达', '离线', '未检测'].map(label => {
            const cell = make('span', '');
            const value = make('strong', '');
            cell.append(value, label);
            stats.append(cell);
            return value;
        });
        const strip = make('div', 'desk-route-strip');
        strip.setAttribute('aria-hidden', 'true');
        const list = make('div', 'desk-route-list');
        const groups = [['local', '内网', 'home-wifi'], ['tunnel', '隧道', 'shield-keyhole'], ['remote', '公网', 'global']].map(([key, label, icon]) => {
            const row = make('div', 'desk-route-line');
            const count = make('small', '');
            const speed = make('b', '');
            row.append(glyph(icon), make('span', '', label), count, speed);
            list.append(row);
            return { key, count, speed, row, label };
        });
        node.append(stats, strip, list);
        let checking = false;
        function refresh() {
            const disabled = global.getProbeIntervalMs() === 0;
            const urls = new Map();
            for (const item of global.getNavigationItems()) {
                for (const url of global.getSafeLinkUrls(item)) {
                    if (!/^https?:\/\//i.test(url.address) || urls.has(url.address) || global.isClientLoopback?.(url.address)) continue;
                    urls.set(url.address, url);
                }
            }
            const lookup = disabled ? () => null : global.getCachedStatusForUrl;
            toggle.setAttribute('aria-pressed', String(showRoutes));
            toggle.title = showRoutes ? '返回线路概览' : '按访问方式查看线路';
            toggle.firstElementChild.className = showRoutes ? 'ri-bar-chart-line' : 'ri-list-check';
            stats.hidden = strip.hidden = showRoutes;
            list.hidden = !showRoutes;
            caption.hidden = showRoutes && !disabled;
            retry.hidden = !showRoutes || disabled;
            retry.disabled = checking;
            retry.setAttribute('aria-busy', String(checking));
            if (disabled) caption.textContent = '探测已关';
            if (showRoutes) {
                const byType = { local: [], tunnel: [], remote: [] };
                for (const url of urls.values()) byType[global.getUrlChoiceMeta(url).type]?.push(url.address);
                for (const { key, count, speed, row, label } of groups) {
                    const addresses = byType[key];
                    const { online, offline, unknown, fastest } = routeSummary(addresses, lookup);
                    count.textContent = addresses.length ? online + '/' + addresses.length + ' 可达' : '未配置';
                    speed.textContent = fastest != null ? Math.round(fastest) + ' ms'
                        : !addresses.length || disabled ? '—' : unknown ? '待测' : online ? '有响应' : '离线';
                    row.title = label + ' · ' + online + ' 个有响应，' + offline + ' 个离线，' + unknown + ' 个未检测' +
                        (fastest != null ? ' · 最快 ' + speed.textContent : '');
                    row.dataset.online = String(Boolean(online));
                }
                return;
            }
            const { online, offline, unknown, fastest } = routeSummary(urls.keys(), lookup);
            if (!disabled) caption.textContent = fastest == null ? '按地址' : '最快 ' + Math.round(fastest) + ' ms';
            cells.forEach((el, i) => { el.textContent = [online, offline, unknown][i]; });
            const total = online + offline + unknown || 1;
            strip.style.setProperty('--online', online / total * 100 + '%');
            strip.style.setProperty('--seen', (online + offline) / total * 100 + '%');
        }
        refresh();
        return { refresh };
    }
    function refreshRoutes() {
        if (!paused()) mounted.get('network')?.refresh();
    }
    function tools(node) {
        const rows = [['ai', 'AI', 'robot-2'], ['mcp', 'MCP', 'plug'], ['skill', 'Skills', 'flashlight']].map(([kind, label, icon]) => {
            const button = action('打开 ' + label, icon, () => global.openNavigation(kind));
            const count = make('small', '');
            button.append(make('span', '', label), count);
            return { kind, button, count };
        });
        const box = make('div', 'desk-tools');
        box.append(...rows.map(r => r.button));
        node.append(box);
        function refresh(items = global.getNavigationItems()) {
            const kinds = items.map(item => global.getNavigationItemKind(item));
            for (const row of rows) {
                row.count.textContent = kinds.filter(kind => kind === row.kind || (kind === 'model' && row.kind === 'ai')).length;
            }
        }
        refresh();
        return { refresh };
    }

    // 目录可能比首页配置晚到。只重算工具数量，不触碰正在编辑的个人内容。
    function refreshCatalog(items) {
        mounted.get('tools')?.refresh(items);
    }

    const factories = { calendar, tasks, notes, focus, countdown, world, progress, network, tools };
    const mounted = new Map();
    const minuteKeys = ['calendar', 'countdown', 'world', 'progress', 'network'];
    let minuteTick, secondTick;
    function mount(key, host) {
        const [title, icon] = catalog[key];
        const node = make('section', 'desk-tool');
        node.setAttribute('aria-label', title);
        const head = make('div', 'desk-tool-head');
        head.append(glyph(icon), make('strong', '', title));
        node.append(head);
        host.append(node);
        mounted.set(key, factories[key](node, head));
        if (key === 'countdown') mounted.get('calendar')?.reload();
        schedule();
        return node;
    }
    function unmount(key) {
        if (mounted.delete(key) && key === 'countdown') mounted.get('calendar')?.reload();
        schedule();
    }
    function refresh() {
        for (const entry of mounted.values()) entry.refresh?.();
    }
    function paused() {
        return document.hidden || document.body.classList.contains('navigation-open');
    }
    function scheduleMinute() {
        clearTimeout(minuteTick);
        if (paused() || !minuteKeys.some(key => mounted.has(key))) return;
        minuteTick = setTimeout(() => {
            if (paused()) return;
            for (const key of minuteKeys) mounted.get(key)?.refresh();
            scheduleMinute();
        }, 60000 - Date.now() % 60000 + 8);
    }
    function scheduleSecond() {
        clearTimeout(secondTick);
        const until = mounted.get('focus')?.deadline();
        if (paused() || !until) return;
        const left = until - Date.now();
        secondTick = setTimeout(() => {
            if (paused()) return;
            mounted.get('focus')?.refresh();
            scheduleSecond();
        }, left > 0 ? (left - 1) % 1000 + 1 : 0);
    }
    function schedule() {
        scheduleMinute();
        scheduleSecond();
    }
    if (typeof document !== 'undefined') {
        function resume() {
            if (!paused()) refresh();
            schedule();
        }
        document.addEventListener('visibilitychange', resume);
        global.addEventListener('pageshow', resume);
        global.addEventListener('navigation-config-applied', resume);
        global.addEventListener('storage', event => {
            if (event.key?.startsWith(prefix)) {
                const key = event.key.slice(prefix.length);
                if (noteKeys.includes(key) && key !== noteKeys[noteIndex]) return;
                mounted.get(noteKeys.includes(key) ? 'notes' : key)?.reload?.();
                if (key === 'countdown') mounted.get('calendar')?.reload();
                schedule();
            }
        });

    }
    global.DeskWidgets = { catalog, mount, unmount, refresh, refreshCatalog, refreshRoutes, schedule, timeFractions, timer, daysUntil, monthCells, routeSummary, zoneTime };
})(typeof window !== 'undefined' ? window : globalThis);
