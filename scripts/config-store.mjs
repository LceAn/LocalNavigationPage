import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ensureHost, normalizeHosts } from './hosts.mjs';
import { isServiceLink, sanitizeServiceLink, SENSITIVE_FIELD_PATTERN } from './service-meta.mjs';

const MAX_HOSTS = 200;

export function configRevision(doc) {
  return createHash('sha256').update(JSON.stringify(doc)).digest('hex');
}

// Windows 上很多工具保存的 UTF-8 带 BOM（PowerShell 5.1 的 Out-File、旧版记事本等），
// 而 JSON.parse 遇到开头的 U+FEFF 会直接报错。所有读取本项目 JSON 文件的地方都经过这里。
export function parseJsonText(text) {
  return JSON.parse(String(text).replace(/^\uFEFF/, ''));
}

export async function readJsonFile(path) {
  return parseJsonText(await readFile(path, 'utf8'));
}

export async function readConfigFile(path) {
  const doc = await readJsonFile(path);
  if (!Array.isArray(doc.links)) throw new Error('links 必须是数组');
  return doc;
}

export async function writeConfigFile(path, doc) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(doc, null, 4) + '\n', 'utf8');
  await rename(temporary, path);
}

export function validateSharedConfig(body, current) {
  if (!body || !Array.isArray(body.links)) throw new Error('links 必须是数组');
  const ids = new Set();
  for (const link of body.links) {
    if (!link || !Number.isInteger(link.ID) || link.ID < 1 || ids.has(link.ID) || !String(link.name || '').trim()) {
      throw new Error('链接需要名称与唯一正整数 ID');
    }
    ids.add(link.ID);
    const urls = Array.isArray(link.urls) ? link.urls.map(item => item?.address) : link.url ? [link.url] : [];
    // 模型只存服务引用。服务可能来自外部目录或暂时已移除，允许保留引用并在设置里重新关联。
    const serviceId = link.serviceId;
    const inherited = link.kind === 'ai' && typeof link.model === 'string' && link.model.trim()
      && ((Number.isSafeInteger(serviceId) && serviceId > 0) || (typeof serviceId === 'string' && serviceId.trim()))
      && String(serviceId).trim() !== String(link.ID);
    const resource = inherited || (['mcp', 'skill'].includes(link.kind) && String(link.copyValue || '').trim())
      // 端口服务（MySQL / SSH …）没有网页地址，端口就是它的标识
      || (link.kind === 'service' && Number.isInteger(link.port) && link.port > 0 && link.port <= 65535);
    if ((!urls.length && !resource) || urls.some(address => {
      try { return !['http:', 'https:', 'mailto:', 'tel:', 'ftp:', 'file:'].includes(new URL(address).protocol); }
      catch { return true; }
    })) throw new Error('链接地址无效');
  }
  const source = body.settings || {};
  const settings = {};
  for (const key of ['customCategories', 'customCategoryOrder', 'hiddenCatalogKeys']) {
    if (source[key] !== undefined && (!Array.isArray(source[key]) || source[key].some(item => typeof item !== 'string'))) throw new Error(key + ' 必须是字符串数组');
    settings[key] = source[key] || [];
  }
  for (const key of ['customCategoryIcons', 'customTileOrder']) {
    if (source[key] !== undefined && (!source[key] || typeof source[key] !== 'object' || Array.isArray(source[key]))) throw new Error(key + ' 必须是对象');
    settings[key] = source[key] || {};
  }
  // 主机注册表：客户端没带时保留服务器上的，避免第三方 PUT 只写 links 时把主机名改回来
  const rawHosts = source.hosts !== undefined ? source.hosts : current?.settings?.hosts;
  if (rawHosts !== undefined && !Array.isArray(rawHosts)) throw new Error('hosts 必须是数组');
  const hosts = normalizeHosts(rawHosts).slice(0, MAX_HOSTS);
  const hostIds = new Set(hosts.map(host => host.id));
  // 链接只认 hostId：带了有效 ID 就清掉旧 device；只有 device 的按主机名补建主机；
  // 指向不存在主机的 hostId 一律丢掉，避免出现看不见的孤儿引用。
  const normalizedLinks = body.links.map(raw => {
    const link = { ...raw };
    // 所有类型的入口都不允许落盘凭据：AI 收集或第三方写入若带 password / token / secret，一律丢掉
    for (const key of Object.keys(link)) {
      if (SENSITIVE_FIELD_PATTERN.test(key)) delete link[key];
    }
    // 端口服务：统一走白名单，保留合法字段
    if (isServiceLink(link)) {
      const cleaned = sanitizeServiceLink(link);
      if (!cleaned) throw new Error('端口服务字段无效');
      for (const key of Object.keys(link)) delete link[key];
      Object.assign(link, cleaned);
    }
    if (typeof link.hostId === 'string' && hostIds.has(link.hostId)) {
      delete link.device;
      return link;
    }
    delete link.hostId;
    const device = typeof link.device === 'string' ? link.device.trim().slice(0, 80) : '';
    if (!device) {
      delete link.device;
      return link;
    }
    if (hosts.length >= MAX_HOSTS) {
      delete link.device;
      return link;
    }
    const { host } = ensureHost(hosts, { name: device, hostname: device });
    hostIds.add(host.id);
    link.hostId = host.id;
    delete link.device;
    return link;
  });
  settings.hosts = hosts;
  if (source.networkEnvironments !== undefined) {
    if (!Array.isArray(source.networkEnvironments)) throw new Error('networkEnvironments 必须是数组');
    const environmentIds = new Set();
    settings.networkEnvironments = source.networkEnvironments.map(profile => {
      if (!profile || typeof profile.id !== 'string' || !profile.id.trim() || profile.id === 'auto' || environmentIds.has(profile.id) || typeof profile.name !== 'string' || !profile.name.trim() || !['auto', 'local', 'tunnel', 'remote'].includes(profile.route)) throw new Error('网络环境需要唯一标识、名称与有效线路');
      environmentIds.add(profile.id);
      const probeUrl = String(profile.probeUrl || '').trim();
      if (probeUrl) {
        let parsed;
        try { parsed = new URL(probeUrl); } catch { throw new Error('网络检测地址格式无效'); }
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('网络检测地址只支持 HTTP 或 HTTPS');
      }
      return { id: profile.id, name: profile.name.trim(), route: profile.route, probeUrl };
    });
  }
  return { links: normalizedLinks, settings };
}
