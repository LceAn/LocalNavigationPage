/* 首页网格的几何计算独立于 DOM。坐标从 0 开始，尺寸以格为单位。 */
(function (global) {
    'use strict';

    const grids = ['4x4', '5x5', '4x6', '6x4', '8x6', '12x6'];
    const builtins = ['title', 'clock', 'date', 'weather', 'search', 'grid'];
    const extras = ['calendar', 'tasks', 'notes', 'focus', 'countdown', 'world', 'progress', 'network', 'tools'];
    const finishes = {
        glass: '玻璃', clear: '透明', paper: '云白', lagoon: '海盐', peach: '杏桃',
        night: '午夜', pine: '雾松', iris: '鸢尾', linen: '方格纸'
    };
    const surfaces = Object.keys(finishes);
    const finishesStrength = { soft: '轻透', normal: '标准', solid: '浓郁' };
    const limits = {
        title: [2, 1], clock: [2, 1], date: [2, 1], weather: [2, 1], search: [4, 1], grid: [3, 1],
        calendar: [3, 3], tasks: [3, 2], notes: [3, 2], focus: [3, 2], countdown: [3, 2],
        world: [3, 2], progress: [3, 2], network: [3, 2], tools: [3, 2]
    };
    const clamp = (value, min, max, fallback = min) => Number.isFinite(value)
        ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
    const box = (x, y, w, h) => ({ x, y, w, h });
    const intersects = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

    function dimensions(grid) {
        const [cols, rows] = (grids.includes(grid) ? grid : '12x6').split('x').map(Number);
        return { cols, rows };
    }
    function sizes(key, cols) {
        const [w, h] = limits[key];
        // 宽屏允许对半并排；小屏保留输入框和四指触控所需的实际宽度。
        const wide = cols < 6 && (extras.includes(key) || key === 'grid');
        return { w: wide ? cols : Math.min(w, cols), h };
    }
    function fit(key, rect, cols) {
        const min = sizes(key, cols);
        const w = clamp(rect?.w, min.w, cols);
        const h = clamp(rect?.h, min.h, 8);
        return box(clamp(rect?.x, 0, cols - w), clamp(rect?.y, 0, 128 - h), w, h);
    }

    function sameBox(a, b) {
        return a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
    }
    // 轻盈模板的时钟与右侧信息共享首屏。只有其余组件仍是自动排列时才跟着伸缩。
    // 一旦用户手动改了某块的尺寸或位置，回到通用避让算法，保持用户指定的尺寸。
    function besideClock(grid, clock, title) {
        const { cols, rows } = dimensions(grid);
        const { x, y, w, h } = clock;
        if (y !== (title ? 1 : 0)) return null;
        const left = x, right = cols - x - w;
        const side = Math.max(left, right);
        const start = left > right ? 0 : x + w;
        const bottom = y + h;
        const r = { clock };
        if (title) r.title = box(x, 0, w, 1);
        let end;
        if (left >= 2 && right >= 2 && bottom <= rows - 2) {
            r.date = box(0, 0, left, bottom);
            r.weather = box(x + w, 0, right, bottom);
            end = bottom;
        } else if (side >= 4) {
            const a = Math.floor(side / 2);
            const split = bottom > rows - 2;
            const band = split ? Math.min(2, rows - 2) : Math.max(1, bottom - 1);
            r.date = box(start, 0, a, band);
            r.weather = box(start + a, 0, side - a, band);
            r.search = box(start, band, side, 1);
            if (split && cols >= 6) {
                r.grid = box(start, band + 1, side, rows - band - 1);
                return r;
            }
            end = Math.max(bottom, band + 1);
        } else if (side >= 2 && bottom >= 2) {
            const half = Math.floor(bottom / 2);
            r.date = box(start, 0, side, half);
            r.weather = box(start, half, side, bottom - half);
            end = bottom;
        } else {
            const a = Math.floor(cols / 2);
            r.date = box(0, bottom, a, 1);
            r.weather = box(a, bottom, cols - a, 1);
            end = bottom + 1;
        }
        if (!r.search) r.search = box(0, end++, cols, 1);
        r.grid = box(0, end, cols, Math.max(1, rows - end));
        return r;
    }
    function adjustClock(page, keys, clock) {
        const title = keys.includes('title');
        if (!['clock', 'search', 'date', 'weather', 'grid'].every(key => keys.includes(key))) return null;
        const { cols } = dimensions(page.grid);
        if (page.extras.length) {
            // 多组件模板顶部两行独立变化，下方工作区保持不动。
            if (cols !== 12 || clock.x !== 0 || clock.y !== (title ? 1 : 0) ||
                clock.y + clock.h !== 2 || cols - clock.w < 4) return null;
            const bar = item => {
                const side = cols - item.w;
                const a = Math.floor(side / 2);
                const r = { clock: item, search: box(item.w, 0, side, 1),
                    date: box(item.w, 1, a, 1), weather: box(item.w + a, 1, side - a, 1) };
                if (title) r.title = box(0, 0, item.w, 1);
                return r;
            };
            const old = page.rects.clock;
            if (old.x || old.y !== clock.y || old.h !== clock.h) return null;
            if (!Object.entries(bar(old)).every(([key, rect]) => sameBox(page.rects[key], rect))) return null;
            return { ...page.rects, ...bar(clock) };
        }
        const current = besideClock(page.grid, page.rects.clock, title);
        if (!current || !keys.every(k => sameBox(current[k], page.rects[k]))) return null;
        const next = besideClock(page.grid, clock, title);
        return next && { ...page.rects, ...next };
    }

    // 每次以手势起点重新排布。固定当前操作块，再保留未碰撞的块，最后给被挤开的块寻找最近空位。
    function arrange(page, visible, active, desired) {
        const { cols, rows } = dimensions(page.grid);
        const keys = [...new Set(visible)].filter(key => builtins.includes(key) || extras.includes(key));
        const pinned = (page.pinned || []).filter(k => keys.includes(k));
        keys.sort((a, b) => Number(pinned.includes(b)) - Number(pinned.includes(a)));
        // 固定块是当前网格中的障碍。无效落点保持原状，不让别的卡片替它让位。
        if (keys.includes(active) && desired && (pinned.includes(active) ||
            pinned.some(k => intersects(fit(active, desired, cols), fit(k, page.rects[k], cols))))) {
            return arrange(page, keys);
        }
        if (!pinned.length && active === 'clock' && desired) {
            const auto = adjustClock(page, keys, fit('clock', desired, cols));
            if (auto) return auto;
        }
        const rects = { ...page.rects };
        const reserved = [];
        const pending = [];
        for (const key of keys) rects[key] = fit(key, rects[key], cols);
        const height = Math.max(rows, ...keys.map(key => rects[key].y + rects[key].h));
        function place(key, rect) {
            reserved.push(rect);
            rects[key] = rect;
        }
        if (keys.includes(active)) place(active, fit(active, desired, cols));
        for (const key of keys) {
            if (key === active) continue;
            const rect = fit(key, rects[key], cols);
            if (reserved.some(other => intersects(rect, other))) pending.push(key);
            else place(key, rect);
        }
        for (const key of pending) {
            const base = fit(key, rects[key], cols);
            let best, score = Infinity;
            const end = Math.min(128 - base.h, Math.max(...reserved.map(r => r.y + r.h), base.y));
            for (let y = 0; y <= end; y++) {
                for (let x = 0; x + base.w <= cols; x++) {
                    const cost = Math.abs(base.x - x) + Math.abs(base.y - y) * 1.15 + Math.max(0, y + base.h - height) * 4;
                    if (cost >= score) continue;
                    const candidate = box(x, y, base.w, base.h);
                    if (reserved.some(other => intersects(candidate, other))) continue;
                    best = candidate;
                    score = cost;
                }
            }
            if (!best) {
                // 导入的极端稀疏布局可能没有连续空行。最多 15 块 × 8 行，保留活动块也能装下。
                if (active && pinned.length) return arrange(page, keys);
                let y = 0;
                const fixed = keys.includes(active) && rects[active];
                for (const id of keys.filter(id => id !== active).sort((a, b) => rects[a].y - rects[b].y)) {
                    const rect = rects[id];
                    if (fixed && y < fixed.y + fixed.h && y + rect.h > fixed.y) y = fixed.y + fixed.h;
                    rects[id] = { ...rect, y };
                    y += rect.h;
                }
                return rects;
            }
            place(key, best);
        }
        return rects;
    }

    // 只在用户选择整理时收起空位。保留占格和隐藏组件的坐标，优先原列。
    function compact(page, visible) {
        const { cols } = dimensions(page.grid);
        const rects = arrange(page, visible);
        const keys = [...new Set(visible)].filter(k => builtins.includes(k) || extras.includes(k));
        const pinned = keys.filter(key => page.pinned?.includes(key));
        const placed = pinned.map(key => rects[key]);
        const prior = { ...rects };
        const order = keys.sort((a, b) => prior[a].y - prior[b].y || prior[a].x - prior[b].x);
        for (const key of order) {
            if (pinned.includes(key)) continue;
            const rect = prior[key];
            const columns = Array.from({ length: cols - rect.w + 1 }, (_, x) => x)
                .sort((a, b) => Math.abs(a - rect.x) - Math.abs(b - rect.x));
            let found;
            for (let y = 0; y <= 128 - rect.h && !found; y++) {
                for (const x of columns) {
                    const candidate = { ...rect, x, y };
                    if (placed.every(other => !intersects(other, candidate))) {
                        found = candidate;
                        break;
                    }
                }
            }
            if (!found) return prior;
            placed.push(found);
            rects[key] = found;
        }
        const bottom = layout => Math.max(0, ...keys.map(k => layout[k].y + layout[k].h));
        return bottom(rects) <= bottom(prior) ? rects : prior;
    }

    function template(grid, name = 'home', showTitle = false) {
        const { cols, rows } = dimensions(grid);
        const compact = cols < 8;
        const r = {
            title: box(0, 0, cols, 1),
            clock: box(0, 0, cols, 2),
            date: box(0, 2, Math.floor(cols / 2), 1),
            weather: box(Math.floor(cols / 2), 2, Math.ceil(cols / 2), 1),
            search: box(0, 3, cols, 1),
            grid: box(0, 4, cols, rows - 4)
        };
        if (rows <= 5) {
            const side = Math.floor(cols / 2);
            Object.assign(r, {
                title: box(0, 0, side, 1), clock: box(0, 0, side, 2),
                date: box(side, 0, cols - side, 1), weather: box(side, 1, cols - side, 1),
                search: box(0, 2, cols, 1), grid: box(0, 3, cols, rows - 3)
            });
        } else if (!compact) {
            const side = Math.floor(cols * .42);
            const left = Math.floor((cols - side) / 2);
            Object.assign(r, {
                title: box(0, 0, side, 1), clock: box(0, 0, side, 3),
                date: box(side, 0, left, 2), weather: box(side + left, 0, cols - side - left, 2),
                search: box(side, 2, cols - side, 1), grid: box(0, 3, cols, 3)
            });
        }
        const list = name === 'work' ? ['tasks', 'focus', 'notes'] :
            name === 'overview' ? ['network', 'tools', 'world'] :
            name === 'today' ? ['calendar', 'countdown', 'progress'] : [];
        if (list.length && cols === 12) {
            const [first, second, third] = list;
            Object.assign(r, {
                title: box(0, 0, 4, 1), clock: box(0, 0, 4, 2),
                search: box(4, 0, 8, 1), date: box(4, 1, 4, 1), weather: box(8, 1, 4, 1),
                [first]: box(0, 2, 4, 4), grid: box(4, 2, 5, 4),
                [second]: box(9, 2, 3, 2), [third]: box(9, 4, 3, 2)
            });
            if (name === 'today') {
                Object.assign(r, {
                    grid: box(0, 2, 5, 4), calendar: box(8, 2, 4, 4),
                    countdown: box(5, 2, 3, 2), progress: box(5, 4, 3, 2)
                });
            } else if (name === 'overview') {
                Object.assign(r, {
                    network: box(0, 2, 4, 2), world: box(0, 4, 4, 2),
                    grid: box(4, 2, 5, 4), tools: box(9, 2, 3, 4)
                });
            }
        } else if (list.length) {
            const y = r.grid.y;
            const side = Math.floor(cols / 2);
            if (cols >= 6) {
                r[list[0]] = box(0, y, side, 4);
                r.grid = box(side, y, cols - side, 4);
                r[list[1]] = box(0, y + 4, side, 2);
                r[list[2]] = box(side, y + 4, cols - side, 2);
            } else {
                r[list[0]] = box(0, y, cols, list[0] === 'calendar' ? 3 : 2);
                r.grid = box(0, y + r[list[0]].h, cols, 3);
                r[list[1]] = box(0, r.grid.y + r.grid.h, cols, 2);
                r[list[2]] = box(0, r[list[1]].y + 2, cols, 2);
            }
        }
        if (showTitle) {
            r.clock.y++;
            r.clock.h--;
        }
        for (const key of extras) if (!r[key]) r[key] = box(0, 0, compact ? cols : 4, key === 'calendar' ? 4 : 3);
        return { enabled: true, grid, rects: r, extras: list, looks: {} };
    }

    function normalize(raw, mobile = false, showTitle = false, withSaved = true) {
        const allowed = grids.includes(raw?.grid) && (!mobile || dimensions(raw.grid).cols <= 5);
        const grid = allowed ? raw.grid : mobile ? '4x6' : '12x6';
        const { cols } = dimensions(grid);
        const result = template(grid, 'home', showTitle);
        result.enabled = raw?.enabled === true;
        result.gap = ['tight', 'normal', 'wide'].includes(raw?.gap) ? raw.gap : 'normal';
        result.extras = Array.isArray(raw?.extras) ? [...new Set(raw.extras.filter(k => extras.includes(k)))] : [];
        result.pinned = Array.isArray(raw?.pinned)
            ? [...new Set(raw.pinned.filter(k => builtins.includes(k) || result.extras.includes(k)))] : [];
        for (const key of [...builtins, ...extras]) {
            const rect = raw?.rects?.[key];
            if (rect && ['x', 'y', 'w', 'h'].every(k => Number.isFinite(rect[k]))) result.rects[key] = fit(key, rect, cols);
            const style = raw?.looks?.[key];
            const fallback = key === 'search' ? 'clear' : key === 'clock' ? 'lagoon' : key === 'countdown' ? 'peach' : 'glass';
            result.looks[key] = {
                surface: surfaces.includes(style?.surface) ? style.surface : fallback,
                detail: typeof style?.detail === 'boolean' ? style.detail :
                    ['tasks', 'focus', 'progress', 'countdown', 'world', 'tools', 'network'].includes(key),
                scale: [70, 85, 100, 110].includes(style?.scale) ? style.scale : 100,
                round: [10, 22, 32].includes(style?.round) ? style.round : 22,
                ...(['soft', 'solid'].includes(style?.strength) ? { strength: style.strength } : {}),
                align: ['start', 'center', 'end'].includes(style?.align) ? style.align : 'center'
            };
        }
        if (withSaved) {
            result.saved = [];
            if (Array.isArray(raw?.saved)) {
                for (const entry of raw.saved.slice(0, 4)) {
                    const name = typeof entry?.name === 'string' && entry.name.trim().slice(0, 20);
                    if (!name || !entry.layout?.rects || result.saved.some(item => item.name === name)) continue;
                    result.saved.push({ name, layout: normalize(entry.layout, mobile, showTitle, false) });
                }
            }
        }
        return result;
    }
    function templateName(page, showTitle = false) {
        for (const name of ['home', 'work', 'today', 'overview']) {
            const sample = template(page.grid, name, showTitle);
            if (page.extras.join() !== sample.extras.join()) continue;
            const keys = [...builtins, ...sample.extras];
            if (keys.every(key => sameBox(page.rects[key], sample.rects[key]))) return name;
        }
        return '';
    }
    function adaptTitle(page, showTitle) {
        if (page.pinned?.length) return page;
        const prior = templateName(page, !showTitle);
        if (!prior) return page;
        return { ...page, rects: template(page.grid, prior, showTitle).rects };
    }
    function changeGrid(page, grid, visible, showTitle) {
        if (!grids.includes(grid) || grid === page.grid) return page;
        const from = dimensions(page.grid);
        const to = dimensions(grid);
        const preset = templateName(page, showTitle);
        if (preset) return { ...page, grid, rects: template(grid, preset, showTitle).rects };
        const next = { ...page, grid, rects: {} };
        for (const key of Object.keys(page.rects)) {
            const old = page.rects[key];
            next.rects[key] = fit(key, box(
                old.x * to.cols / from.cols, old.y * to.rows / from.rows,
                old.w * to.cols / from.cols, old.h * to.rows / from.rows
            ), to.cols);
        }
        next.rects = arrange(next, visible);
        return next;
    }
    function delta(key, start, dx, dy, resize, cols, maxRow) {
        if (resize) return fit(key, { ...start, w: Math.min(cols - start.x, start.w + dx), h: start.h + dy }, cols);
        return fit(key, { ...start, x: start.x + dx, y: Math.min(maxRow, start.y + dy) }, cols);
    }
    // 在半格附近留出回差，抵消手指或触控板的细小抖动。跨多格时直接跟随指针。
    function snap(distance, pitch, previous = 0) {
        if (!Number.isFinite(distance) || !Number.isFinite(pitch) || pitch <= 0) return previous;
        const value = distance / pitch;
        if (Math.abs(value - previous) < .5 + Math.min(.1, 5 / pitch)) return previous;
        return Math.round(value) || 0;
    }

    // 仅携带一套布局。用字段白名单重建，导出时不遍历设置容器或组件私人存储。
    function pack(page, showTitle = false) {
        const layout = normalize(page, false, showTitle, false);
        return { format: 'lnp.home-desk', version: 1, layout };
    }
    // 跨设备迁移时保留组件和外观，按手机首屏重排。宽屏的并排坐标直接压缩会把搜索挤到图标下方。
    function toPhone(layout, showTitle) {
        const page = template('4x6', 'home', showTitle);
        const { rects } = page;
        const ordered = [...layout.extras].sort((a, b) => {
            const left = layout.rects[a], right = layout.rects[b];
            return left.y - right.y || left.x - right.x;
        });
        if (ordered.length) rects.grid.h = 3;
        let row = rects.grid.y + rects.grid.h;
        for (const key of ordered) {
            const height = ['calendar', 'tasks', 'notes'].includes(key) ? 3 : 2;
            rects[key] = box(0, row, 4, height);
            row += height;
        }
        return { ...layout, grid: page.grid, rects };
    }
    function unpack(input, mobile = false, showTitle = false) {
        const raw = input?.layout;
        if (input?.format !== 'lnp.home-desk' || input.version !== 1 || !grids.includes(raw?.grid) ||
            !Array.isArray(raw.extras) || !raw.rects || typeof raw.rects !== 'object' || Array.isArray(raw.rects)) return null;
        const required = [...builtins, ...raw.extras.filter(key => extras.includes(key))];
        if (!required.every(key => ['x', 'y', 'w', 'h'].every(k => Number.isInteger(raw.rects[key]?.[k])))) return null;
        let layout = normalize(raw, false, showTitle, false);
        layout.enabled = true;
        layout = adaptTitle(layout, showTitle);
        const keys = [...builtins.filter(k => k !== 'title' || showTitle), ...layout.extras];
        if (mobile && dimensions(layout.grid).cols > 5) layout = toPhone(layout, showTitle);
        layout.rects = arrange(layout, keys);
        return layout;
    }

    function parseTransfer(text, mobile = false, showTitle = false) {
        if (typeof text !== 'string' || !text.trim() || text.length > 131072) return null;
        try { return unpack(JSON.parse(text.trim()), mobile, showTitle); }
        catch { return null; }
    }

    function reviseSaved(page, index, newName, replace, mobile, showTitle) {
        const name = typeof newName === 'string' && newName.trim().slice(0, 20);
        if (!name || !Number.isInteger(index) || index < 0 || index > page.saved.length || index >= 4 ||
            page.saved.some((item, i) => i !== index && item.name === name)) return null;
        const saved = [...page.saved];
        const layout = replace || !saved[index] ? normalize(page, mobile, showTitle, false) : saved[index].layout;
        saved[index] = { name, layout };
        return { ...page, saved };
    }

    // 总览中只在有组件的边界处换行。导入带有大段空白的桌面也能轻松找到最下面的卡片。
    function overview(page, visible) {
        const keys = [...new Set(visible)].filter(k => builtins.includes(k) || page.extras.includes(k));
        const rects = arrange(page, keys);
        const levels = [...new Set(keys.flatMap(k => [rects[k].y, rects[k].y + rects[k].h]))].sort((a,b) => a - b);
        const used = levels.filter(y => keys.some(k => rects[k].y <= y && rects[k].y + rects[k].h > y));
        return keys.sort((a,b) => rects[a].y - rects[b].y || rects[a].x - rects[b].x).map(key => {
            const { x, y, w, h } = rects[key];
            const height = used.filter(row => row >= y && row < y + h).length;
            return { key, actual: rects[key], map: box(x, used.indexOf(y), w, height) };
        });
    }

    function matchSurfaces(page, from, keys) {
        const next = { ...page.looks };
        if (!Object.hasOwn(next, from)) return next;
        const { surface, round, strength } = next[from];
        for (const key of keys) {
            if (!Object.hasOwn(next, key)) continue;
            next[key] = { ...next[key], surface, round };
            if (strength) next[key].strength = strength;
            else delete next[key].strength;
        }
        return next;
    }

    function step(page, key, property, amount) {
        const { cols } = dimensions(page.grid);
        const rect = page.rects[key];
        if (page.pinned?.includes(key) || !['x', 'y', 'w', 'h'].includes(property) || ![-1, 1].includes(amount)) return rect;
        const x = property === 'x' || property === 'w';
        return delta(key, rect, x ? amount : 0, x ? 0 : amount, property === 'w' || property === 'h', cols, 127);
    }

    global.DeskLayout = { grids, builtins, extras, surfaces, dimensions, sizes, fit, intersects, arrange, compact, template, templateName, adaptTitle, normalize, changeGrid, delta, step, sameBox, snap, finishes, finishesStrength, matchSurfaces, reviseSaved, pack, unpack, overview, parseTransfer };
})(typeof window !== 'undefined' ? window : globalThis);
