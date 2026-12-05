// scripts/build-about-changelog.mjs — 从 docs/CHANGELOG.md 生成关于页的更新记录
//
// 每次发版跑一次：node scripts/build-about-changelog.mjs
// 输出 HTML/js/about-changelog.js（window.ABOUT_CHANGELOG），关于页直接渲染。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_RELEASES = 8;
const MAX_ITEMS = 8;

const source = readFileSync(join(root, 'docs/CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const blocks = source.split(/\n(?=## \[)/).filter(block => block.startsWith('## ['));
const stripEmoji = text => String(text || '').replace(/^[\s\p{Extended_Pictographic}\uFE0F\u200D]+/u, '').trim();
const stripMarkdown = text => String(text || '')
    .replace(/\*\*/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim();

const releases = blocks.slice(0, MAX_RELEASES).map(block => {
    const head = block.match(/^## \[([\d.]+)\] - (\d{4}-\d{2}-\d{2})/);
    const title = block.match(/^### (.+)$/m);
    const items = [...block.matchAll(/^- (.+)$/gm)]
        .map(match => stripMarkdown(match[1]))
        .filter(Boolean)
        .slice(0, MAX_ITEMS);
    return {
        version: head ? head[1] : '',
        date: head ? head[2] : '',
        title: title ? stripEmoji(title[1]) : '',
        items
    };
}).filter(release => release.version);

const output = `/* about-changelog.js — 关于页的更新记录（由 scripts/build-about-changelog.mjs 从 docs/CHANGELOG.md 生成，不要手改） */
window.ABOUT_CHANGELOG = ${JSON.stringify(releases, null, 4)};
`;

writeFileSync(join(root, 'HTML/js/about-changelog.js'), output, 'utf8');
console.log('about-changelog.js 已生成：' + releases.length + ' 个版本（最新 ' + (releases[0]?.version || '无') + '，' + releases.reduce((sum, r) => sum + r.items.length, 0) + ' 条）');
