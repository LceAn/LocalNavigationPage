// scripts/skills-repo.mjs — Skills 仓库同步（零依赖）
//
// 目标：把 GitHub 上的 skills 仓库拉到导航服务器，托管在 /skills/<path>，
// 其他设备通过导航地址访问真实文件，而不是拿着各自机器上的本地路径干瞪眼。
//
// 实现要点：
//   - 用 GitHub tarball 接口下载（不依赖 git 命令、不需要仓库是公开的）
//   - 自己解析 tar.gz：项目零依赖，不引 npm 包
//   - 只认普通文件，拒绝绝对路径与 ..（解压前就过滤，避免路径穿越）
//   - 先写临时目录再整体替换，同步失败不会破坏上一次的可用副本
import { gunzipSync } from 'node:zlib';
import { mkdir, rm, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 4000;

function readString(block, start, length) {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8').trim();
}

function readOctal(block, start, length) {
  const slice = block.subarray(start, start + length);
  // base-256 编码（大文件）：首字节最高位为 1
  if (slice[0] & 0x80) {
    let value = 0;
    for (let i = 0; i < slice.length; i++) value = value * 256 + (i === 0 ? slice[i] & 0x7f : slice[i]);
    return value;
  }
  const text = slice.toString('latin1').replace(/[^0-7]/g, '').trim();
  return text ? parseInt(text, 8) : 0;
}

// 解析 .tar.gz → [{ path, data }]。只收普通文件；目录、符号链接、硬链接全部跳过。
export function extractTarGz(buffer) {
  const tar = gunzipSync(buffer);
  const files = [];
  let offset = 0;
  let total = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = readString(header, 0, 100);
    const size = readOctal(header, 124, 12);
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    const prefix = readString(header, 345, 155);
    const full = prefix ? prefix + '/' + name : name;
    offset += 512;
    if (type === '0') {
      total += size;
      if (total > MAX_BYTES) throw new Error('仓库解压后超过 64MB 限制');
      if (files.length >= MAX_FILES) throw new Error('仓库文件数超过 ' + MAX_FILES + ' 限制');
      files.push({ path: full, data: tar.subarray(offset, offset + size) });
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

// 允许的仓库写法：owner/repo、https://github.com/owner/repo(.git)、owner/repo/tree/branch
export function parseRepoSpec(input) {
  let value = String(input || '').trim();
  if (!value) return null;
  value = value
    .replace(/^git@github\.com:/i, '')
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/^github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  const tree = value.match(/^([\w.-]+)\/([\w.-]+)\/tree\/([\w./-]+)$/);
  if (tree) return { owner: tree[1], repo: tree[2], branch: tree[3] };
  const parts = value.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return null;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
  return { owner, repo, branch: '' };
}

// 过滤绝对路径与 ../，返回安全的相对路径；非法返回空串
export function safeRelativePath(name) {
  const normalized = String(name || '').replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return '';
  const parts = normalized.split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.some(part => part === '..')) return '';
  return parts.join('/');
}

// GitHub tarball 所有文件都在 `<owner>-<repo>-<sha>/` 下：所有条目共用同一顶层目录时剥掉。
// 只有确认顶层确实是个目录（存在它的子文件）才剥，避免把根目录的 SKILL.md 当目录名切掉。
export function stripRoot(files) {
  if (!files.length) return files;
  const root = files[0].path.split('/')[0];
  if (!root) return files;
  const hasChildren = files.some(file => file.path.startsWith(root + '/'));
  const allUnderRoot = files.every(file => file.path === root || file.path.startsWith(root + '/'));
  if (!hasChildren || !allUnderRoot) return files;
  return files
    .map(file => ({ ...file, path: file.path.slice(root.length + 1) }))
    .filter(file => file.path);
}

// SKILL.md 的 frontmatter：只取单行 key: value，够用且不引 YAML 解析器
export function parseSkillMeta(source) {
  const text = String(source || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (!match) return meta;
  for (const line of match[1].split('\n')) {
    const item = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (!item) continue;
    let value = item[2].trim();
    if (/^['"].*['"]$/.test(value)) value = value.slice(1, -1);
    if (value) meta[item[1].toLowerCase()] = value;
  }
  return meta;
}

// 每个含 SKILL.md 的目录算一个技能；dir 为相对仓库根目录的路径
export function scanSkills(files) {
  const skills = [];
  for (const file of files) {
    if (!/(^|\/)SKILL\.md$/.test(file.path)) continue;
    const dir = file.path.replace(/\/?SKILL\.md$/, '');
    const meta = parseSkillMeta(file.data.toString('utf8'));
    const fallbackName = dir ? dir.split('/').pop() : 'skill';
    skills.push({
      dir: dir || '.',
      name: meta.name || fallbackName,
      description: meta.description || '',
      version: meta.version || '',
      license: meta.license || '',
      fileCount: files.filter(item => (dir ? item.path.startsWith(dir + '/') : true)).length
    });
  }
  return skills.sort((a, b) => a.dir.localeCompare(b.dir));
}

/**
 * 下载并同步仓库到 <dataRoot>/skills-repo。
 * @returns {Promise<{repo: string, branch: string, fileCount: number, skills: Array}>}
 */
export async function syncSkillsRepo({ dataRoot, repo, branch, token, apiBase = 'https://api.github.com', fetchImpl = fetch }) {
  const spec = parseRepoSpec(repo);
  if (!spec) throw new Error('仓库格式应为 owner/repo 或 GitHub 地址');
  const ref = String(branch || spec.branch || 'main').trim() || 'main';
  const endpoint = `${String(apiBase).replace(/\/+$/, '')}/repos/${spec.owner}/${spec.repo}/tarball/${encodeURIComponent(ref)}`;
  const headers = { 'User-Agent': 'LocalNavigationPage', Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = 'Bearer ' + token;

  const response = await fetchImpl(endpoint, { headers, redirect: 'follow' });
  if (!response.ok) {
    throw new Error(response.status === 404
      ? '仓库或分支不存在；私有仓库请填写 Token'
      : response.status === 401 || response.status === 403
        ? 'Token 无效、过期或没有仓库权限'
        : 'GitHub 返回 ' + response.status);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const entries = stripRoot(extractTarGz(buffer));
  const files = [];
  for (const entry of entries) {
    const path = safeRelativePath(entry.path);
    if (!path) continue;
    files.push({ path, data: entry.data });
  }
  if (!files.length) throw new Error('仓库是空的，或没有可读取的文件');

  const destination = join(dataRoot, 'skills-repo');
  const temporary = join(dataRoot, '.skills-repo-' + Date.now());
  await rm(temporary, { recursive: true, force: true });
  for (const file of files) {
    const target = join(temporary, ...file.path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.data);
  }
  // 整体替换：同步失败时保留上一次的可用副本
  await rm(destination, { recursive: true, force: true });
  await rename(temporary, destination);

  return {
    repo: `${spec.owner}/${spec.repo}`,
    branch: ref,
    fileCount: files.length,
    skills: scanSkills(files)
  };
}
