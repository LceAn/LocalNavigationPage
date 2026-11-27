#!/usr/bin/env node
// scripts/host-network.mjs — 宿主机网络快照
//
// 容器实例里只有 Docker 网桥（172.x），看不到宿主机的局域网 / Tailscale 地址，
// 设置 → 服务 会把容器地址误当成"局域网"。这个脚本在宿主机运行，把真实对外地址
// 写入数据目录的 host-network.json，容器读取后展示；不会在容器里装任何东西。
//
// 用法：
//   node scripts/host-network.mjs            打印当前探测结果
//   node scripts/host-network.mjs --write    写入 <数据目录>/host-network.json
//
// npm run docker:up / docker:update 会自动带 --write。
import { networkInterfaces, hostname } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from './data-dir.mjs';
import { isVirtualAddress } from './net-rules.mjs';

// Tailscale 的 MagicDNS 全名：IP 直连被代理软件拦截时，域名是另一条路（反之亦然）。
// 找不到 tailscale CLI 就返回空串，不影响其他字段。
const TAILSCALE_BINARIES = [
    'tailscale',
    'C:/Program Files/Tailscale/tailscale.exe',
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    '/usr/local/bin/tailscale',
    '/usr/bin/tailscale'
];

export function collectTailscaleDnsName() {
    for (const bin of TAILSCALE_BINARIES) {
        try {
            const raw = execFileSync(bin, ['status', '--json'], {
                encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore']
            });
            const name = JSON.parse(raw)?.Self?.DNSName;
            if (typeof name === 'string' && name.trim()) return name.trim().replace(/\.$/, '');
        } catch { /* 换下一个路径 */ }
    }
    return '';
}

// 只收集对外可达的 IPv4：局域网（10/8、192.168/16、172.16–31/12）与 Tailscale（100.64/10）。
// 虚拟网卡（WSL / VirtualBox / Docker）一律排除，NAT 后的公网地址也不猜。
export function collectHostAddresses(ifaces) {
    const lan = [];
    const tunnel = [];
    for (const [iface, list] of Object.entries(ifaces || {})) {
        for (const addr of list || []) {
            if (addr.internal || addr.family !== 'IPv4') continue;
            const parts = addr.address.split('.').map(Number);
            if (parts.length !== 4 || parts.some(n => !Number.isInteger(n))) continue;
            if (parts[0] === 169 && parts[1] === 254) continue; // 链路本地
            if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) {
                tunnel.push({ address: addr.address, label: 'Tailscale', iface });
            } else if (/tailscale/i.test(iface)) {
                tunnel.push({ address: addr.address, label: 'Tailscale', iface });
            } else if (parts[0] === 10 || (parts[0] === 192 && parts[1] === 168) ||
                (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)) {
                if (isVirtualAddress(iface, addr.address)) continue;
                lan.push({ address: addr.address, label: '局域网', iface });
            }
        }
    }
    const dedup = list => {
        const seen = new Set();
        return list.filter(item => (seen.has(item.address) ? false : (seen.add(item.address), true)));
    };
    // 局域网在前、Tailscale 在后，与链接多地址的排序保持一致；每类最多 2 个
    return [...dedup(lan).slice(0, 2), ...dedup(tunnel).slice(0, 2)];
}

export function buildHostSnapshot(ifaces = networkInterfaces(), dnsName = '') {
    return {
        updatedAt: new Date().toISOString(),
        hostname: hostname(),
        // 宿主机平台与路径必须由快照带出去：容器里的 process.platform 是 linux、
        // 数据目录是 /data，对在宿主机运行的 AI 没有意义
        platform: process.platform,
        projectPath: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
        dataPath: '',
        dnsName,
        addresses: collectHostAddresses(ifaces)
    };
}

// 解析浏览器请求的 Host 头，得到「用户实际是从哪个地址进来的」。
// 回环、非法值返回 null；IPv6 字面量去掉方括号，端口缺省时用 fallbackPort。
export function parseHostHeader(raw, fallbackPort = 8080) {
    const value = String(raw || '').trim();
    const match = value.match(/^(\[[0-9a-f:]+\]|[^\s:]+)(?::(\d+))?$/i);
    if (!match) return null;
    const host = match[1].replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || host.length > 253) return null;
    if (host === 'localhost' || host === '::1' || host.startsWith('127.')) return null;
    return { host, port: match[2] ? Number(match[2]) : fallbackPort };
}

export function writeHostSnapshot(dataDir) {
    const doc = buildHostSnapshot(networkInterfaces(), collectTailscaleDnsName());
    doc.dataPath = dataDir;
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'host-network.json'), JSON.stringify(doc, null, 2) + '\n', 'utf8');
    return doc;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const dataDir = resolveDataDir(root);
    if (process.argv.includes('--write')) {
        const doc = writeHostSnapshot(dataDir);
        console.log(`✅ 已写入 ${join(dataDir, 'host-network.json')}`);
        doc.addresses.forEach(item => console.log(`   ${item.label.padEnd(9)} ${item.address}  ${item.iface}`));
        if (doc.dnsName) console.log(`   MagicDNS  ${doc.dnsName}`);
        if (!doc.addresses.length) console.log('   没有发现局域网 / Tailscale 地址');
    } else {
        const doc = buildHostSnapshot(networkInterfaces(), collectTailscaleDnsName());
        console.log(`主机 ${doc.hostname}`);
        doc.addresses.forEach(item => console.log(`   ${item.label.padEnd(9)} ${item.address}  ${item.iface}`));
        if (doc.dnsName) console.log(`   MagicDNS  ${doc.dnsName}`);
    }
}
