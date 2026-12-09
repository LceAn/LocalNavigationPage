#!/usr/bin/env node
/* scripts/release.mjs — 一键发版：校验 → 打 tag → 推送 → 建 GitHub Release
 *
 * 用法：
 *   npm run release                 # 跑测试与 validate，打当前版本 tag，推送并建 Release
 *   npm run release -- --dry-run    # 只打印将执行的动作，不推送、不建 Release
 *   npm run release -- --skip-tests # 跳过 npm test（validate 仍跑）
 *   npm run release -- --since v1.77.0  # 正文汇总该版本之后的所有小节（跨多版发布用）
 *
 * 前置条件：工作区干净、在 main 上、package.json 版本已同步（validate 会兜底）。
 * Release token 优先读 GH_TOKEN / GITHUB_TOKEN，否则从 git credential fill 取。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- 纯函数（供测试） ----------
export function parseChangelog(text) {
    const normalized = String(text || '').replace(/\r\n/g, '\n');
    const releases = [];
    for (const block of normalized.split(/\n(?=## \[)/)) {
        const head = block.match(/^## \[([\d.]+)\] - (\d{4}-\d{2}-\d{2})/);
        if (!head) continue;
        const title = block.match(/^### (.+)$/m);
        const body = block
            .slice(head[0].length)
            .replace(/^### .+$/m, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        releases.push({
            version: head[1],
            date: head[2],
            title: title ? title[1] : '',
            body
        });
    }
    return releases;
}

export function compareVersion(left, right) {
    const a = String(left).split('.').map(Number);
    const b = String(right).split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        const diff = (a[i] || 0) - (b[i] || 0);
        if (diff) return diff > 0 ? 1 : -1;
    }
    return 0;
}

export function stripEmoji(text) {
    let out = '';
    for (const ch of String(text || '')) {
        const code = ch.codePointAt(0);
        if ((code >= 0x1f000 && code <= 0x1faff) || (code >= 0x2600 && code <= 0x27bf) || (code >= 0x2b00 && code <= 0x2bff)) continue;
        if (ch === '\uFE0F' || ch === '\u200D' || ch === '\u20E3') continue;
        out += ch;
    }
    return out.trim();
}

// since 为空时只输出当前版本；否则输出 since 之后（不含）到当前版本的累积正文
export function buildReleaseNotes(changelogText, version, sinceVersion = '') {
    const releases = parseChangelog(changelogText);
    const current = releases.find(item => item.version === version);
    if (!current) return { title: '', body: '', versions: [] };
    const picked = sinceVersion
        ? releases.filter(item => compareVersion(item.version, sinceVersion) > 0 && compareVersion(item.version, version) <= 0)
        : [current];
    const ordered = picked.sort((a, b) => compareVersion(b.version, a.version));
    const header = sinceVersion && ordered.length > 1
        ? `本版本汇总 **v${sinceVersion} → v${version}**（${ordered.length} 个版本）。\n\n`
        : '';
    const body = header + ordered
        .map(item => `## ${item.version} · ${stripEmoji(item.title)}\n\n${item.body}`)
        .join('\n\n');
    return {
        title: `v${version} · ${stripEmoji(current.title)}`,
        body: body.trim() + '\n',
        versions: ordered.map(item => item.version)
    };
}

// ---------- 发版流程 ----------
function run(command, args, options = {}) {
    return execFileSync(command, args, { cwd: root, encoding: 'utf8', ...options });
}

function git(args, options = {}) {
    const output = run('git', args, options);
    // stdio: 'inherit' 时 execFileSync 返回 null，不能直接 .trim()
    return typeof output === 'string' ? output.trim() : '';
}

function readGitHubToken() {
    if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
    if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
    try {
        const filled = execFileSync('git', ['credential', 'fill'], {
            cwd: root,
            input: 'protocol=https\nhost=github.com\n\n',
            encoding: 'utf8'
        });
        return (filled.match(/^password=(.+)$/m) || [])[1]?.trim() || '';
    } catch {
        return '';
    }
}

async function createRelease({ token, tag, name, body }) {
    const response = await fetch('https://api.github.com/repos/LceAn/LocalNavigationPage/releases', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ tag_name: tag, name, body, draft: false, prerelease: false })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const hint = response.status === 401 || response.status === 403
            ? '（token 无效或缺少 Releases 权限，可设置 GH_TOKEN 环境变量）'
            : '';
        throw new Error(`GitHub Release 创建失败 ${response.status}${hint}：${data.message || ''}`);
    }
    return data;
}

async function main() {
    const args = new Set(process.argv.slice(2));
    const dryRun = args.has('--dry-run');
    const skipTests = args.has('--skip-tests');
    const sinceIndex = process.argv.indexOf('--since');
    const since = sinceIndex > -1 ? String(process.argv[sinceIndex + 1] || '').replace(/^v/, '') : '';

    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const version = pkg.version;
    const tag = `v${version}`;
    console.log(`[release] 版本 ${version}，tag ${tag}${dryRun ? '（dry-run）' : ''}`);

    // 1. 工作区与分支
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branch !== 'main') throw new Error(`当前分支是 ${branch}，请在 main 上发版`);
    const dirty = git(['status', '--porcelain']);
    if (dirty) throw new Error('工作区有未提交的改动，请先提交：\n' + dirty);

    // 2. 已存在则直接退出，避免半途状态
    const localTags = git(['tag', '--list', tag]);
    if (localTags) throw new Error(`本地已有 ${tag}；如需重发，先 git tag -d ${tag}`);

    // 3. 校验（validate 会核对版本号、资源引用与测试数）
    if (!skipTests) {
        console.log('[release] 运行测试…');
        run('npm', ['test'], { stdio: 'inherit', shell: true });
    }
    console.log('[release] 运行 validate…');
    run('npm', ['run', 'validate'], { stdio: 'inherit', shell: true });

    // 4. 正文
    const changelog = readFileSync(join(root, 'docs/CHANGELOG.md'), 'utf8');
    const notes = buildReleaseNotes(changelog, version, since);
    if (!notes.title) throw new Error(`docs/CHANGELOG.md 里找不到 ${version} 小节`);

    if (dryRun) {
        console.log('[release] 将创建 tag', tag);
        console.log('[release] Release 标题：', notes.title);
        console.log('[release] 正文版本：', notes.versions.join(', '));
        console.log('[release] 正文预览（前 400 字）：\n' + notes.body.slice(0, 400));
        return;
    }

    // 5. 打 tag 并推送
    git(['tag', tag]);
    const pushes = [
        ['push', 'origin', 'HEAD'],
        ['push', 'origin', tag]
    ];
    for (const pushArgs of pushes) {
        let lastError;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            try {
                git(['-c', 'http.version=HTTP/1.1', ...pushArgs], { stdio: 'inherit' });
                lastError = null;
                break;
            } catch (error) {
                lastError = error;
                console.warn(`[release] push 失败（第 ${attempt} 次），3 秒后重试…`);
                await new Promise(resolve => setTimeout(resolve, 3000));
            }
        }
        if (lastError) throw lastError;
    }

    // 6. 建 Release
    const token = readGitHubToken();
    if (!token) throw new Error('找不到 GitHub token：设置 GH_TOKEN，或确保 git 凭据里有 github.com');
    const release = await createRelease({ token, tag, name: notes.title, body: notes.body });
    console.log(`[release] 完成：${release.html_url}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
    main().catch(error => {
        console.error('[release] 失败：' + (error && error.message ? error.message : error));
        process.exit(1);
    });
}
