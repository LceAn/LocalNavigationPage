/* host-status.js — 设备在线状态徽章与悬停明细（v1.88）
 *
 * 快捷方式卡上的设备徽章（单设备 / N 台设备）显示在线状态点：
 *   绿 = 在线，红 = 离线，蓝 = 检测中，灰 = 未检测
 * 悬停弹出设备列表，逐台显示状态与最快延迟。
 *
 * 状态来源：getHostStatusSummary()（links-data.js）——按 hostId 聚合该设备下所有探测地址，
 * 任一可达即在线。设备确认离线时，探测层会跳过同机其余地址（不再逐个 ping）。
 */
(function (global) {
    'use strict';

    let popover = null;

    function hostNameOf(hostId) {
        if (typeof getHosts !== 'function') return hostId;
        const host = getHosts().find(item => item.id === hostId);
        return (host && host.name) || hostId;
    }

    function stateText(state) {
        return { online: '在线', offline: '离线', checking: '检测中', unknown: '未检测' }[state] || '未检测';
    }

    function hostIdsOf(chip) {
        const list = String(chip.dataset.hostIds || '').split(',').filter(Boolean);
        if (list.length) return list;
        return chip.dataset.hostId ? [chip.dataset.hostId] : [];
    }

    function summarize(hostId) {
        if (typeof getHostStatusSummary !== 'function') return { state: 'unknown', online: 0, total: 0, ms: null };
        return getHostStatusSummary(hostId);
    }

    // 状态点 + 多设备文字（N/M 在线）；title 里保留逐台明细，没悬停也能看到
    function updateChip(chip) {
        const hostIds = hostIdsOf(chip);
        if (!hostIds.length) return;
        const summaries = hostIds.map(id => ({ id, ...summarize(id) }));
        const online = summaries.filter(item => item.state === 'online').length;
        const checking = summaries.some(item => item.state === 'checking');
        const allOffline = summaries.every(item => item.state === 'offline');
        const state = online ? 'online' : checking ? 'checking' : allOffline ? 'offline' : 'unknown';

        const dot = chip.querySelector('.host-status-dot');
        if (dot) dot.dataset.state = state;

        const nameEl = chip.querySelector('.device-chip-name');
        if (nameEl && hostIds.length > 1) {
            // 全部未检测时保留「N 台设备」，有结果后显示在线比例
            const hasResult = summaries.some(item => item.state !== 'unknown');
            nameEl.textContent = hasResult
                ? online + '/' + hostIds.length + ' 在线'
                : hostIds.length + ' 台设备';
        }

        const detail = summaries
            .map(item => hostNameOf(item.id) + ' · ' + stateText(item.state) + (item.ms != null ? ' · ' + item.ms + 'ms' : ''))
            .join('\n');
        chip.title = hostIds.length > 1 ? detail + '\n右键可切换设备' : detail;
    }

    function refresh(hostId) {
        const selector = hostId ? '.device-chip[data-host-id="' + hostId + '"]' : '.device-chip';
        document.querySelectorAll(selector).forEach(updateChip);
    }
    global.refreshHostStatusBadges = refresh;

    // ---------- 悬停明细 ----------
    function ensurePopover() {
        if (popover) return popover;
        popover = document.createElement('div');
        popover.className = 'host-status-popover';
        popover.setAttribute('role', 'tooltip');
        popover.innerHTML = '';
        document.body.append(popover);
        return popover;
    }

    function showPopover(chip) {
        const hostIds = hostIdsOf(chip);
        if (!hostIds.length) return;
        const box = ensurePopover();
        box.replaceChildren();
        hostIds.forEach(id => {
            const summary = summarize(id);
            const row = document.createElement('div');
            row.className = 'host-status-row';
            const dot = document.createElement('span');
            dot.className = 'host-status-dot';
            dot.dataset.state = summary.state;
            const name = document.createElement('span');
            name.className = 'host-status-name';
            name.textContent = hostNameOf(id);
            const meta = document.createElement('span');
            meta.className = 'host-status-meta';
            meta.textContent = stateText(summary.state) + (summary.ms != null ? ' · ' + summary.ms + 'ms' : '');
            row.append(dot, name, meta);
            box.append(row);
        });
        const rect = chip.getBoundingClientRect();
        box.classList.add('is-visible');
        box.style.visibility = 'hidden';
        const boxRect = box.getBoundingClientRect();
        const left = Math.min(Math.max(8, rect.left), window.innerWidth - boxRect.width - 8);
        const above = rect.top - boxRect.height - 8;
        box.style.left = left + 'px';
        box.style.top = (above > 8 ? above : rect.bottom + 8) + 'px';
        box.style.visibility = '';
    }

    function hidePopover() {
        if (popover) popover.classList.remove('is-visible');
    }

    function bind() {
        document.addEventListener('mouseover', event => {
            const chip = event.target.closest?.('.device-chip');
            if (!chip) return;
            if (!chip.dataset.hostId && !chip.dataset.hostIds) return;
            showPopover(chip);
        });
        document.addEventListener('mouseout', event => {
            const chip = event.target.closest?.('.device-chip');
            if (!chip) return;
            if (event.relatedTarget && chip.contains(event.relatedTarget)) return;
            hidePopover();
        });
        document.addEventListener('scroll', hidePopover, true);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bind);
    } else {
        bind();
    }
})(typeof window !== 'undefined' ? window : globalThis);
