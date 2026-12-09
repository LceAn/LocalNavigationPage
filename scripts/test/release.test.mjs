// scripts/test/release.test.mjs — 发版脚本的纯函数：CHANGELOG 解析与正文生成
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChangelog, compareVersion, buildReleaseNotes, stripEmoji } from '../release.mjs';

const CHANGELOG = `# 更新日志 (CHANGELOG)

## [1.92.0] - 2026-12-09

### 🚀 一键发版

- 新增 release 脚本
- 支持 dry-run

## [1.91.0] - 2026-12-09

### 🧹 重复主机

- 自动合并同名主机

## [1.90.0] - 2026-12-07

### ⚡ 性能

- 探测缓存内存化
`;

test('parseChangelog：解析版本、日期、标题与正文', () => {
    const releases = parseChangelog(CHANGELOG);
    assert.equal(releases.length, 3);
    assert.equal(releases[0].version, '1.92.0');
    assert.equal(releases[0].date, '2026-12-09');
    assert.equal(releases[0].title, '🚀 一键发版');
    assert.ok(releases[0].body.includes('新增 release 脚本'));
    assert.ok(!releases[0].body.includes('###'));
});

test('compareVersion：按段比较，支持 1.86.1 这类补丁号', () => {
    assert.equal(compareVersion('1.92.0', '1.91.0'), 1);
    assert.equal(compareVersion('1.86.1', '1.86.0'), 1);
    assert.equal(compareVersion('1.90', '1.90.0'), 0);
    assert.equal(compareVersion('1.78.0', '1.91.0'), -1);
});

test('stripEmoji：去掉标题前的 emoji，保留中文', () => {
    assert.equal(stripEmoji('🚀 一键发版'), '一键发版');
    assert.equal(stripEmoji('⚡ 性能优化'), '性能优化');
    assert.equal(stripEmoji('纯文字标题'), '纯文字标题');
});

test('buildReleaseNotes：默认只取当前版本', () => {
    const notes = buildReleaseNotes(CHANGELOG, '1.91.0');
    assert.equal(notes.title, 'v1.91.0 · 重复主机');
    assert.ok(notes.body.includes('自动合并同名主机'));
    assert.ok(!notes.body.includes('探测缓存内存化'));
    assert.deepEqual(notes.versions, ['1.91.0']);
});

test('buildReleaseNotes：--since 汇总多版本，按版本倒序', () => {
    // since 本身已发布过，不重复进正文：1.89 之后是 1.90 / 1.91 / 1.92
    const notes = buildReleaseNotes(CHANGELOG, '1.92.0', '1.89.0');
    assert.ok(notes.body.startsWith('本版本汇总 **v1.89.0 → v1.92.0**（3 个版本）'));
    assert.deepEqual(notes.versions, ['1.92.0', '1.91.0', '1.90.0']);
    assert.ok(notes.body.indexOf('## 1.92.0') < notes.body.indexOf('## 1.91.0'));
});

test('buildReleaseNotes：版本不存在时返回空标题', () => {
    const notes = buildReleaseNotes(CHANGELOG, '9.9.9');
    assert.equal(notes.title, '');
    assert.equal(notes.body, '');
});
