// 把链接上的旧 device（主机名）整理成主机表，并回填 hostId。
// 默认只预览；加 --write 才写文件（先备份 links.json.bak）。
// 与服务端启动时的迁移、设置页的「从链接补建」是同一套规则。
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonText } from './config-store.mjs';
import { migrateHostRegistry } from './hosts.mjs';
import { resolveDataDir } from './data-dir.mjs';

const WRITE = process.argv.includes('--write');
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dataDir = resolveDataDir(root);
const file = join(dataDir, 'links.json');

if (!existsSync(file)) {
    console.error(`找不到 ${file}`);
    process.exit(1);
}

let doc;
try {
    doc = parseJsonText(readFileSync(file, 'utf8'));
} catch (error) {
    console.error(`${file} 不是合法 JSON：${error.message}。为避免覆盖数据，已中止`);
    process.exit(1);
}
if (!Array.isArray(doc.links)) {
    console.error(`${file} 缺少 links 数组，已中止`);
    process.exit(1);
}

const beforeHosts = Array.isArray(doc.settings?.hosts) ? doc.settings.hosts : [];
const beforeAssigned = doc.links.filter(link => link.hostId).length;
const { hosts, changed } = migrateHostRegistry(doc);

console.log(`数据文件：${file}`);
console.log(`链接 ${doc.links.length} 条 · 主机 ${beforeHosts.length} → ${hosts.length} 台 · 已归属 ${beforeAssigned} → ${doc.links.filter(link => link.hostId).length} 条`);
hosts.forEach(host => {
    const count = doc.links.filter(link => link.hostId === host.id).length;
    console.log(`  ${host.id}  ${host.name.padEnd(18)} ${host.hostname || '（无主机名）'}  ${count} 个服务`);
});

if (!changed) {
    console.log('\n没有需要整理的内容。');
    process.exit(0);
}
if (!WRITE) {
    console.log('\n预览模式，未写入。确认无误后执行：npm run hosts:migrate -- --write');
    process.exit(0);
}

copyFileSync(file, file + '.bak');
writeFileSync(file + '.tmp', JSON.stringify(doc, null, 4) + '\n', 'utf8');
renameSync(file + '.tmp', file);
console.log(`\n✅ 已写入，原文件备份为 ${file}.bak`);
