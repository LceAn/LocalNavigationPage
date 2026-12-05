// scripts/test/skills-repo.test.mjs — GitHub Skills 仓库同步
// 覆盖：仓库写法解析、路径安全、tar.gz 解析、SKILL.md 扫描、同步落盘与失败保护。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { mkdtemp, readFile, stat, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    parseRepoSpec, safeRelativePath, stripRoot, extractTarGz, scanSkills, syncSkillsRepo
} from '../skills-repo.mjs';

// 构造一个最小合法 tar 条目（ustar，普通文件）
function tarEntry(name, content) {
    const data = Buffer.from(content, 'utf8');
    const header = Buffer.alloc(512, 0);
    header.write(name, 0, 100, 'utf8');
    header.write('0000644\0', 100, 8);
    header.write('0000000\0', 108, 8);
    header.write('0000000\0', 116, 8);
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12);
    header.write('00000000000\0', 136, 12);
    header.write('        ', 148, 8);
    header.write('0', 156, 1);
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    const padding = Buffer.alloc((512 - (data.length % 512)) % 512);
    return Buffer.concat([header, data, padding]);
}

function makeTarGz(entries) {
    const tar = Buffer.concat([...entries.map(([name, content]) => tarEntry(name, content)), Buffer.alloc(1024)]);
    return gzipSync(tar);
}

test('parseRepoSpec：owner/repo、GitHub 地址、tree/branch 都能识别', () => {
    assert.deepEqual(parseRepoSpec('owner/repo'), { owner: 'owner', repo: 'repo', branch: '' });
    assert.deepEqual(parseRepoSpec('https://github.com/owner/repo.git'), { owner: 'owner', repo: 'repo', branch: '' });
    assert.deepEqual(parseRepoSpec('git@github.com:owner/repo.git'), { owner: 'owner', repo: 'repo', branch: '' });
    assert.deepEqual(parseRepoSpec('owner/repo/tree/dev'), { owner: 'owner', repo: 'repo', branch: 'dev' });
    assert.equal(parseRepoSpec('just-one-part'), null);
    assert.equal(parseRepoSpec(''), null);
    assert.equal(parseRepoSpec('owner/../repo'), null);
});

test('safeRelativePath：绝对路径与 ../ 一律拒绝', () => {
    assert.equal(safeRelativePath('skills/demo/SKILL.md'), 'skills/demo/SKILL.md');
    assert.equal(safeRelativePath('./a/./b.md'), 'a/b.md');
    assert.equal(safeRelativePath('../secret'), '');
    assert.equal(safeRelativePath('a/../../b'), '');
    assert.equal(safeRelativePath('/etc/passwd'), '');
    assert.equal(safeRelativePath('C:/Windows/win.ini'), '');
    assert.equal(safeRelativePath(''), '');
});

test('stripRoot：剥掉 GitHub tarball 的顶层目录，根目录单文件不误剥', () => {
    const nested = stripRoot([
        { path: 'owner-repo-sha/skills/a/SKILL.md', data: Buffer.from('') },
        { path: 'owner-repo-sha/README.md', data: Buffer.from('') }
    ]);
    assert.deepEqual(Array.from(nested, file => file.path), ['skills/a/SKILL.md', 'README.md']);
    const flat = stripRoot([{ path: 'SKILL.md', data: Buffer.from('') }]);
    assert.equal(flat[0].path, 'SKILL.md');
});

test('extractTarGz：解出文件内容，目录条目跳过', () => {
    const gz = makeTarGz([
        ['pkg/skills/demo/SKILL.md', '# Demo'],
        ['pkg/skills/demo/run.sh', 'echo hi']
    ]);
    const files = extractTarGz(gz);
    assert.equal(files.length, 2);
    assert.equal(files[0].path, 'pkg/skills/demo/SKILL.md');
    assert.equal(files[0].data.toString('utf8'), '# Demo');
    assert.equal(files[1].data.toString('utf8'), 'echo hi');
});

test('scanSkills：每个 SKILL.md 一个技能，frontmatter 优先于目录名', () => {
    const files = [
        { path: 'skills/deploy/SKILL.md', data: Buffer.from('---\nname: 一键部署\ndescription: 部署到服务器\nversion: 1.2.0\n---\n# 用法') },
        { path: 'skills/deploy/run.sh', data: Buffer.from('echo') },
        { path: 'skills/review/SKILL.md', data: Buffer.from('# 代码审查') },
        { path: 'README.md', data: Buffer.from('# repo') }
    ];
    const skills = scanSkills(files);
    assert.equal(skills.length, 2);
    assert.equal(skills[0].dir, 'skills/deploy');
    assert.equal(skills[0].name, '一键部署');
    assert.equal(skills[0].description, '部署到服务器');
    assert.equal(skills[0].version, '1.2.0');
    assert.equal(skills[0].fileCount, 2);
    assert.equal(skills[1].name, 'review');
    assert.equal(skills[1].description, '');
});

test('syncSkillsRepo：下载解压到 skills-repo，并返回技能列表', async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'lnp-skills-'));
    const gz = makeTarGz([
        ['owner-repo-abc/skills/demo/SKILL.md', '---\nname: Demo\n---\n# Demo'],
        ['owner-repo-abc/README.md', '# Repo']
    ]);
    let requested = '';
    const result = await syncSkillsRepo({
        dataRoot, repo: 'owner/repo', branch: 'main',
        fetchImpl: async (url, options) => {
            requested = url;
            assert.equal(options.headers.Authorization, undefined);
            return { ok: true, arrayBuffer: async () => gz };
        }
    });
    assert.match(requested, /^https:\/\/api\.github\.com\/repos\/owner\/repo\/tarball\/main$/);
    assert.equal(result.fileCount, 2);
    assert.equal(result.skills.length, 1);
    assert.equal(result.skills[0].name, 'Demo');
    const saved = await readFile(join(dataRoot, 'skills-repo', 'skills', 'demo', 'SKILL.md'), 'utf8');
    assert.match(saved, /name: Demo/);
    await rm(dataRoot, { recursive: true, force: true });
});

test('syncSkillsRepo：私有仓库带 Token，失败时保留上一份副本', async () => {
    const dataRoot = await mkdtemp(join(tmpdir(), 'lnp-skills-'));
    await mkdir(join(dataRoot, 'skills-repo', 'old'), { recursive: true });
    await writeFile(join(dataRoot, 'skills-repo', 'old', 'SKILL.md'), 'old');
    await assert.rejects(
        syncSkillsRepo({
            dataRoot, repo: 'owner/private', branch: 'main', token: 'tok',
            fetchImpl: async (url, options) => {
                assert.equal(options.headers.Authorization, 'Bearer tok');
                return { ok: false, status: 404 };
            }
        }),
        /仓库或分支不存在/
    );
    // 同步失败不能破坏上一次的可用副本
    const still = await stat(join(dataRoot, 'skills-repo', 'old', 'SKILL.md'));
    assert.equal(still.isFile(), true);
    await rm(dataRoot, { recursive: true, force: true });
});
