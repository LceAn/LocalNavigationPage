#!/usr/bin/env node
// scripts/backfill-metadata.mjs — 给现有链接补 description / hostId
//
// 只补空缺，不覆盖已有值：
//   - hostId：仅对「确实跑在这台机器上」的服务登记当前主机（有回环地址或命中本机网卡 IP），
//     路由器 / NAS / 公网站点不会被误标。主机记录写在 settings.hosts
//   - description：按服务名匹配内置说明，匹配不到就留空
//
// 用法：
//   npm run backfill            预览会改哪些条目（不写文件）
//   npm run backfill -- --write 备份后写回
//   npm run backfill -- --out <links.json>  指定其它文件
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from './data-dir.mjs';
import { ensureHost, normalizeHosts } from './hosts.mjs';
import { descriptionFor } from './scan-local.mjs';

export const SELF_HOSTS = new Set(
    Object.values(networkInterfaces()).flat()
        .filter(Boolean)
        .map(addr => String(addr.address || '').toLowerCase())
);

export function addressesOf(link) {
    const list = Array.isArray(link?.urls) ? link.urls.map(item => item?.address) : [link?.url];
    return list.map(value => String(value || '').trim()).filter(Boolean);
}

export function isLocalService(link, selfHosts = SELF_HOSTS) {
    return addressesOf(link).some(address => {
        try {
            const host = new URL(address).hostname.toLowerCase();
            return host === 'localhost' || host === '::1' || host.startsWith('127.') || selfHosts.has(host);
        } catch { return false; }
    });
}

function main() {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const args = process.argv.slice(2);
    const write = args.includes('--write');
    const outIndex = args.indexOf('--out');
    const target = outIndex !== -1 && args[outIndex + 1]
        ? resolve(args[outIndex + 1])
        : join(resolveDataDir(root), 'links.json');

    if (!existsSync(target)) {
        console.error('找不到 ' + target);
        process.exit(1);
    }

    const doc = JSON.parse(readFileSync(target, 'utf8'));
    if (!Array.isArray(doc.links)) {
        console.error(target + ' 里没有 links 数组');
        process.exit(1);
    }

    const device = hostname();
    const hosts = normalizeHosts(doc.settings?.hosts);
    const changes = [];
    for (const link of doc.links) {
        if (!link || typeof link !== 'object') continue;
        const patch = {};
        const assigned = link.hostId && hosts.some(host => host.id === link.hostId);
        if (!assigned && !String(link.device || '').trim() && isLocalService(link)) {
            const { host } = ensureHost(hosts, { name: device, hostname: device });
            patch.hostId = host.id;
            patch.removeDevice = true;
        }
        if (!String(link.description || '').trim()) {
            const description = descriptionFor(link.name);
            if (description) patch.description = description;
        }
        if (Object.keys(patch).length) changes.push({ link, patch });
    }

    console.log(`目标文件：${target}`);
    console.log(`共 ${doc.links.length} 条，需要补充 ${changes.length} 条`);
    for (const { link, patch } of changes.slice(0, 12)) {
        console.log(`  #${link.ID} ${link.name}  ${Object.entries(patch).filter(([k]) => k !== 'removeDevice').map(([k, v]) => k + '=' + v).join('  ')}`);
    }
    if (changes.length > 12) console.log(`  … 还有 ${changes.length - 12} 条`);

    if (!write) {
        console.log('\n预览模式：未写入。确认后执行 npm run backfill -- --write');
        return;
    }

    copyFileSync(target, target + '.bak');
    for (const { link, patch } of changes) {
        Object.assign(link, patch);
        if (patch.removeDevice) delete link.device;
    }
    if (hosts.length) doc.settings = { ...(doc.settings || {}), hosts };
    // 原子写：容器可能同时在读，避免读到半截 JSON
    const temporary = target + '.tmp';
    writeFileSync(temporary, JSON.stringify(doc, null, 4) + '\n', 'utf8');
    renameSync(temporary, target);
    console.log(`\n✅ 已写入，原文件备份为 ${target}.bak`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
