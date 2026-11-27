#!/usr/bin/env node
// scripts/scan-local.mjs — 本地服务自动发现与导入（产品级）
//
// 三层识别：Docker 容器名 → 知名服务库(端口) → 进程/端口段兜底
//
// 用法：
//   npm run scan                    扫描并生成 <数据目录>/links-local.json（默认 HTML/data）
//   npm run scan -- --probe         HTTP 探测页面标题（更准确，稍慢；自动识别 https）
//   npm run scan -- --merge         合并进 <数据目录>/links.json（只增不改不删，任意地址重叠跳过；原文件损坏时中止）
//   npm run scan -- --host <ip>     手动指定唯一主机（单地址模式，默认自动多地址）
//   npm run scan -- --local-only    只生成 127.0.0.1 地址（关闭局域网/Tailscale 地址）
//   npm run scan -- --deep          深度探测 AI 模型接口与 MCP 端点（可叠加 --probe）
//   npm run scan -- --keep-system   保留系统与后台进程的端口（默认过滤）
//   npm run scan -- --out <path>    自定义输出路径；与 --merge 同用时表示合并目标
//   npm run scan -- --list          只打印表格，不写文件
//   npm run scan -- --json          纯 JSON 输出到 stdout（管道友好）
//   npm run scan -- --probe-concurrency N   探测并发数（默认 8）
//   npm run scan -- --probe-timeout ms      探测超时（默认 2500）
//   npm run scan -- --exclude 135,9000   排除指定端口
//   npm run scan -- --limit 30           只取前 N 个服务
//   npm run scan -- --no-color      关闭彩色输出
//
// 一个服务一条链接：同一个 Docker 容器、或同一个进程监听的多个端口会合并成一条，
// 网页端口进 urls（主端口的多线路地址在前），协议端口（BT / 数据库等）写进 remarks。
//
// 数据目录优先级：--out（配合 --merge）> LNP_DATA_DIR > 项目根 .env 的 LNP_DATA_PATH（Docker）> HTML/data。
//
// 零依赖；Windows(netstat+tasklist) / Linux(ss) / macOS(lsof)；WSL2 兼容。

import { execSync } from 'node:child_process';
import { writeFileSync, existsSync, readFileSync, renameSync, copyFileSync } from 'node:fs';
import { networkInterfaces, hostname } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonText } from './config-store.mjs';
import { readDataPathFromEnv, resolveDataDir } from './data-dir.mjs';
import { isVirtualAddress } from './net-rules.mjs';
import { ensureHost, normalizeHosts } from './hosts.mjs';
import { isServiceLink, normalizeServiceLink, serviceIdentity, serviceMetaForPort } from './service-meta.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// 探测自签 HTTPS 时放宽证书校验（仅本 CLI 进程；探测目标是拿标题，不是建立信任）
if (process.argv.includes('--probe')) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// ================= 参数 =================
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f) => { const i = args.indexOf(f); return i !== -1 ? args[i + 1] : undefined; };
const JSON_OUT = has('--json');
const DEEP = has('--deep');
const PROBE = has('--probe');
const MERGE = has('--merge');
const LIST_ONLY = has('--list');
const LOCAL_ONLY = has('--local-only');
const HOST_OVERRIDE = val('--host'); // 指定后回退单地址模式（脚本化兼容）
const NO_COLOR = has('--no-color') || process.env.NO_COLOR || !process.stdout.isTTY;
const EXCLUDE = (val('--exclude') || '').split(',').map(x => parseInt(x, 10)).filter(Number.isInteger);
const LIMIT = parseInt(val('--limit'), 10) || Infinity;
const PROBE_CONCURRENCY = Math.max(1, parseInt(val('--probe-concurrency'), 10) || 16);
const PROBE_TIMEOUT = Math.max(500, parseInt(val('--probe-timeout'), 10) || 2500);
const HOST = HOST_OVERRIDE || '127.0.0.1';
// 运行数据目录与 scripts/serve.mjs、scripts/mcp-server.mjs 保持一致：
// LNP_DATA_DIR 优先；其次项目根 .env 里的 LNP_DATA_PATH（本机 Docker 部署的数据目录，
// 让宿主机扫描能直接写进正在运行的容器）；都没有才用源码里的 HTML/data。
const DATA_DIR = resolveDataDir(root);
const OUT = val('--out') ? resolve(val('--out')) : join(DATA_DIR, 'links-local.json');
const LINKS_JSON = val('--out') ? OUT : join(DATA_DIR, 'links.json');

// ================= 输出 =================
const C = NO_COLOR ? { g: '', y: '', b: '', r: '', dim: '', x: '' } : {
    g: '\x1b[32m', y: '\x1b[33m', b: '\x1b[36m', r: '\x1b[31m', dim: '\x1b[2m', x: '\x1b[0m'
};
const log = (s = '') => { if (!JSON_OUT) console.log(s); };  // --json 模式静默

// ================= 服务知识库 =================
const KNOWN_PORTS = new Map([
    [8096, ['Jellyfin', '媒体']], [8920, ['Jellyfin', '媒体']], [32400, ['Plex', '媒体']],
    [4533, ['Navidrome', '媒体']], [13378, ['Audiobookshelf', '媒体']],
    [2342, ['PhotoPrism', '媒体']], [2283, ['Immich', '媒体']],
    [9091, ['Transmission', '下载']], [6789, ['NZBGet', '下载']], [8112, ['Deluge', '下载']],
    [6881, ['qBittorrent', '下载']],
    [9090, ['Prometheus', '监控']], [9093, ['Alertmanager', '监控']], [19999, ['Netdata', '监控']],
    [10051, ['Zabbix', '监控']],
    [9000, ['Portainer / MinIO', '管理面板']], [9001, ['Portainer / MinIO', '管理面板']],
    [9002, ['MinIO Console', '管理面板']],
    [9443, ['Portainer', '管理面板']], [10000, ['Webmin', '管理面板']],
    [81, ['Nginx Proxy Manager', '管理面板']],
    [8123, ['Home Assistant', '智能家居']], [1880, ['Node-RED', '自动化']],
    [6052, ['ESPHome', '自动化']], [5678, ['n8n', '自动化']],
    [3002, ['Dev Server', '开发工具']], [3003, ['Dev Server', '开发工具']],
    [3004, ['Dev Server', '开发工具']], [3005, ['Dev Server', '开发工具']],
    [4200, ['Angular', '开发工具']], [5173, ['Vite', '开发工具']],
    [5230, ['Memos', '开发工具']], [4321, ['Astro', '文档知识']],
    [11434, ['Ollama', 'AI 工具']], [1234, ['LM Studio', 'AI 工具']],
    [5006, ['One API', 'AI 工具']],
    [8384, ['Syncthing', '文件同步']], [22000, ['Syncthing', '文件同步']],
    [3306, ['MySQL', '数据库']], [5432, ['PostgreSQL', '数据库']],
    [6379, ['Redis', '数据库']], [27017, ['MongoDB', '数据库']],
    [9042, ['Cassandra', '数据库']], [8529, ['ArangoDB', '数据库']],
    [9200, ['Elasticsearch', '数据库']], [8086, ['InfluxDB', '数据库']],
    [5672, ['AMQP', '消息队列']], [15672, ['RabbitMQ 管理', '消息队列']],
    [1883, ['MQTT', '消息队列']], [9092, ['Kafka', '消息队列']],
    [8222, ['Vaultwarden', '密码管理']],
    [22, ['SSH', '远程访问']], [3389, ['远程桌面', '远程访问']],
    [5900, ['VNC', '远程访问']],
    [9080, ['DownloadSDK', '下载工具']], [9081, ['Thunder', '下载工具']],
    // 自托管主流服务补充
    [3300, ['Grafana', '监控']],
    [8083, ['Cloudreve', '文件共享']], [5244, ['AList', '文件共享']],
    [5240, ['AList', '文件共享']], [5212, ['Cloudreve', '文件共享']],
    [8089, ['Calibre-Web', '阅读器']], [9783, ['Stirling PDF', '文档知识']],
    [8484, ['Stirling PDF', '文档知识']], [8086, ['InfluxDB / Adminer', '数据库']],
    [8010, ['CyberChef', '开发工具']], [18080, ['Nginx UI', '管理面板']],
    [9002, ['MinIO Console', '管理面板']], [9003, ['MinIO Console', '管理面板']],
    [6006, ['TensorBoard', '开发工具']], [8888, ['Jupyter', '开发工具']],
    [8889, ['Jupyter', '开发工具']], [8087, ['Fider', 'Web 服务']],
    [14004, ['Outline', '文档知识']], [9899, ['Alist HTTPS', '文件共享']],
    [3001, ['Gitea / Uptime Kuma', '监控']], [4000, ['爬虫服务', '开发工具']],
]);

const CONTAINER_CATEGORY_RULES = [
    [/jellyfin|emby|plex|navidrome|audiobook|immich|photoprism|finamp|photo/i, '媒体'],
    [/uptime|prometheus|grafana|netdata|glances|zabbix|gatus|speedtest/i, '监控'],
    [/mysql|mariadb|postgres|mongo|redis|clickhouse|influx|elastic/i, '数据库'],
    [/n8n|node-?red|automation|workflow|home.?assistant|zigbee|esphome/i, '自动化'],
    [/portainer|cockpit|webmin|dozzle/i, '管理面板'],
    [/nginx|npm|traefik|caddy|proxy|haproxy|misp/i, '管理面板'],
    [/gitea|gitlab|gogs|git/i, '版本控制'],
    [/qbittorrent|transmission|aria2|sab|nzb|deluge|download|thunder/i, '下载'],
    [/vault|bitwarden|password/i, '密码管理'],
    [/wiki|bookstack|outline|paperless|doc/i, '文档知识'],
    [/dify|openai|oneapi|ollama|webui|chatgpt|llm|ai[-_]|one-api/i, 'AI 工具'],
    [/nextcloud|seafile|filebrowser|webdav|dufs|minio/i, '文件共享'],
    [/freshrss|miniflux|rss|ttrss/i, '阅读器'],
    [/matrix|mattermost|rocket|chat/i, '通信协作'],
    [/firefly|invoice|finance/i, '财务'],
    [/syncthing/i, '文件同步'],
    [/auth|sso|keycloak|ldap/i, '认证'],
    [/cyberchef|it-?tools|navigator|light/i, '开发工具'],
];

const TITLE_RULES = [
    [/^jellyfin$/i, 'Jellyfin', '媒体'],
    [/^emby$/i, 'Emby', '媒体'],
    [/plex/i, 'Plex', '媒体'],
    [/portainer/i, 'Portainer', '管理面板'],
    [/home assistant/i, 'Home Assistant', '智能家居'],
    [/uptime kuma/i, 'Uptime Kuma', '监控'],
    [/grafana/i, 'Grafana', '监控'],
    [/prometheus/i, 'Prometheus', '监控'],
    [/gitea/i, 'Gitea', '版本控制'],
    [/gitlab/i, 'GitLab', '版本控制'],
    [/n8n/i, 'n8n', '自动化'],
    [/node-?red/i, 'Node-RED', '自动化'],
    [/dify/i, 'Dify', 'AI 工具'],
    [/open ?webui/i, 'Open WebUI', 'AI 工具'],
    [/one ?api/i, 'One API', 'AI 工具'],
    [/nextcloud/i, 'Nextcloud', '文件共享'],
    [/syncthing/i, 'Syncthing', '文件同步'],
    [/minio( console)?/i, 'MinIO Console', '文件共享'],
    [/vaultwarden|bitwarden/i, 'Vaultwarden', '密码管理'],
    [/paperless/i, 'Paperless', '文档知识'],
    [/pi-?hole/i, 'Pi-hole', '网络服务'],
    [/adguard/i, 'AdGuard Home', '网络服务'],
    [/nginx proxy manager/i, 'Nginx Proxy Manager', '管理面板'],
    [/immich/i, 'Immich', '媒体'],
    [/photoprism/i, 'PhotoPrism', '媒体'],
    [/navidrome/i, 'Navidrome', '媒体'],
    [/freshrss/i, 'FreshRSS', '阅读器'],
    [/miniflux/i, 'Miniflux', '阅读器'],
    [/firefly/i, 'Firefly III', '财务'],
    [/cockpit/i, 'Cockpit', '管理面板'],
    [/cyberchef/i, 'CyberChef', '开发工具'],
    [/it-?tools/i, 'IT Tools', '开发工具'],
];

// 常见自托管服务的一句话说明：扫描时自动写进卡片，避免"点进去才知道是什么"
const SERVICE_DESCRIPTIONS = [
    [/路由器|router/i, '局域网路由器的管理后台'],
    [/\bnas\b|群晖|synology|qnap/i, '网络附加存储的文件与管理入口'],
    [/jellyfin/i, '开源媒体服务器，管理和播放影视库'],
    [/emby/i, 'Emby 媒体服务器，多端播放影视'],
    [/plex/i, 'Plex 媒体服务器，整理与串流影音'],
    [/navidrome/i, '自托管音乐流媒体，支持 Subsonic 客户端'],
    [/immich/i, '自托管照片与视频备份，替代云端相册'],
    [/photoprism/i, '基于 AI 的照片管理与检索'],
    [/audiobookshelf/i, '有声书与播客服务器'],
    [/gitea/i, '轻量自托管 Git 服务，托管代码仓库'],
    [/gitlab/i, '代码托管与 CI/CD 一体化平台'],
    [/portainer/i, 'Docker 容器与镜像的图形化管理'],
    [/nginx proxy manager/i, '反向代理与 SSL 证书管理面板'],
    [/homepage/i, '自托管服务的聚合首页与仪表盘'],
    [/uptime kuma/i, '服务可用性监控与告警'],
    [/goofish/i, '服务状态监控面板'],
    [/grafana/i, '指标可视化与监控仪表盘'],
    [/prometheus/i, '指标采集、存储与告警'],
    [/netdata/i, '主机性能实时监控'],
    [/port-light/i, '端口与网络诊断工具集'],
    [/it[ -]?tools/i, '常用开发与运维小工具集合'],
    [/cyberchef/i, '数据编解码、加密与格式转换工具'],
    [/att&ck|attack navigator/i, 'ATT&CK 战术矩阵浏览与标注'],
    [/misp/i, '开源威胁情报共享平台'],
    [/禅道|zentao/i, '项目管理与缺陷跟踪'],
    [/opencode/i, '终端里的 AI 编程助手'],
    [/adguard/i, 'DNS 广告拦截与内网 DNS 管理'],
    [/stirling pdf/i, '本地 PDF 合并、转换与处理'],
    [/filebrowser/i, '网页版文件管理器'],
    [/alist/i, '多存储聚合的文件列表与网盘挂载'],
    [/cloudreve/i, '自托管网盘与文件分享'],
    [/vaultwarden|bitwarden/i, '自托管密码管理器，兼容 Bitwarden 客户端'],
    [/n8n/i, '可视化自动化工作流编排'],
    [/node-?red/i, '基于流程图的自动化编排'],
    [/home assistant/i, '智能家居设备控制与自动化中枢'],
    [/ollama/i, '本地大模型运行环境'],
    [/open ?webui/i, '本地大模型的网页聊天界面'],
    [/one ?api/i, '多模型 API 聚合与密钥管理'],
    [/dify/i, 'LLM 应用编排与知识库平台'],
    [/minio/i, '兼容 S3 的对象存储服务'],
    [/rabbitmq/i, '消息队列管理与监控面板'],
    [/adminer/i, '轻量数据库管理工具'],
    [/phpmyadmin/i, 'MySQL 网页管理工具'],
    [/mysql|mariadb|postgres|redis|mongo/i, '数据库服务'],
    [/memos/i, '轻量自托管笔记与碎片记录'],
    [/outline|bookstack|wiki/i, '团队知识库与文档协作'],
    [/freshrss|miniflux/i, '自托管 RSS 阅读器'],
    [/syncthing/i, '点对点文件同步'],
    [/q?bittorrent|transmission|deluge/i, 'BT 下载与做种管理'],
    [/speedtest/i, '局域网带宽测速'],
    [/dozzle/i, 'Docker 容器实时日志查看'],
    [/cockpit/i, 'Linux 主机网页管理面板'],
    [/webmin/i, 'Linux 系统管理面板'],
    [/jenkins/i, '持续集成与构建流水线'],
    [/jupyter/i, '交互式 Notebook 开发环境'],
    [/tensorboard/i, '模型训练可视化']
];

function descriptionFor(name) {
    const text = String(name || '');
    for (const [re, desc] of SERVICE_DESCRIPTIONS) {
        if (re.test(text)) return desc;
    }
    return '';
}

// ================= 工具 =================
function sh(cmd, timeoutMs = 8000) {
    try {
        return execSync(cmd, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: timeoutMs, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { return ''; }
}

const SYSTEM_PORTS = new Set([135, 139, 445, 5040, 5357, 7680]);
function isSystemPort(p) {
    return SYSTEM_PORTS.has(p) || (p >= 49152 && p <= 65535);
}

function friendlyContainerName(raw) {
    let n = raw.replace(/[-_][0-9a-f]{6,}$/i, '').replace(/[-_](1|2|3)$/, '');
    n = n.replace(/[_-]+/g, ' ').trim();
    if (/[A-Z]/.test(n)) return n;
    return n.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function titleRule(title) {
    for (const [re, name, cat] of TITLE_RULES) {
        if (re.test(title)) return { name, category: cat };
    }
    return null;
}

// ================= 收集器 =================

// 解析 Windows `netstat -ano`：TCP  本地地址  外部地址  LISTENING  PID
function parseWindowsNetstat(output) {
    const found = [];
    for (const line of String(output || '').split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts[0] !== 'TCP' || parts[3] !== 'LISTENING') continue;
        const local = parts[1] || '';
        const c = local.lastIndexOf(':');
        if (c === -1) continue;
        const port = parseInt(local.slice(c + 1), 10);
        if (!port || isSystemPort(port)) continue;
        found.push({ port, pid: parseInt(parts[4], 10) || 0, addr: local.slice(0, c) });
    }
    return found;
}

// 解析 *nix 下的监听端口输出，逐行识别四种格式：
//   ss -tlnp                        LISTEN  Recv-Q Send-Q Local地址:端口 …  users:(("proc",pid=123,fd=4))
//   lsof -nP -iTCP -sTCP:LISTEN     命令 PID 用户 … TCP 地址:端口 (LISTEN)
//   BSD netstat -anv（macOS）        tcp4  0  0  地址.端口  *.*  LISTEN  …  PID …
//   Linux netstat -anp               tcp  0  0  地址:端口  0.0.0.0:*  LISTEN  PID/程序名
function parseUnixPortLines(output) {
    const found = [];
    for (const line of String(output || '').split(/\r?\n/)) {
        const ss = line.match(/LISTEN\s+\d+\s+\d+\s+(\[?[^\s\]]+\]?):(\d+)\s/i);
        if (ss) {
            const pid = line.match(/pid=(\d+)/);
            const port = parseInt(ss[2], 10);
            if (port && !isSystemPort(port)) found.push({ port, pid: pid ? parseInt(pid[1], 10) : 0, addr: ss[1] });
            continue;
        }
        const lsof = line.match(/^\S+\s+(\d+)\s+\S+\s+.*TCP\s+(\S+):(\d+)\s+\(LISTEN\)/);
        if (lsof) {
            const port = parseInt(lsof[3], 10);
            if (port && !isSystemPort(port)) found.push({ port, pid: parseInt(lsof[1], 10), addr: lsof[2] });
            continue;
        }
        const bsd = line.match(/^tcp[46]\s+\d+\s+\d+\s+(?:\[([^\]]+)\]|(\S+?))\.(\d+)\s+\S+\s+LISTEN\b(?:\s+\d+\s+\d+\s+(\d+))?/);
        if (bsd) {
            const port = parseInt(bsd[3], 10);
            if (port && !isSystemPort(port)) found.push({ port, pid: parseInt(bsd[4], 10) || 0, addr: bsd[1] ? `[${bsd[1]}]` : bsd[2] });
            continue;
        }
        const linux = line.match(/^tcp\d?\s+\d+\s+\d+\s+(\S+):(\d+)\s+\S+\s+LISTEN(?:\s+(\d+))?/);
        if (linux) {
            const port = parseInt(linux[2], 10);
            if (port && !isSystemPort(port)) found.push({ port, pid: parseInt(linux[3], 10) || 0, addr: linux[1] });
        }
    }
    return found;
}

function collectPorts(run = sh) {
    const ports = new Map();
    const add = (port, pid, addr) => {
        if (!ports.has(port)) ports.set(port, { port, pid: pid || 0, addrs: new Set() });
        ports.get(port).addrs.add(addr);
    };
    if (process.platform === 'win32') {
        for (const item of parseWindowsNetstat(run('netstat -ano', 10000))) add(item.port, item.pid, item.addr);
        return ports;
    }
    // 逐个尝试，第一种解析出端口的命令生效。不能只看退出码：macOS 没有 ss，
    // 而 netstat 能成功执行，输出格式却和 Linux 不同，直接信任它会一个端口都采不到。
    for (const command of ['ss -tlnp', 'lsof -nP -iTCP -sTCP:LISTEN', 'netstat -anv -p tcp', 'netstat -an -p tcp']) {
        const found = parseUnixPortLines(run(command, 10000));
        if (!found.length) continue;
        for (const item of found) add(item.port, item.pid, item.addr);
        break;
    }
    return ports;
}

// ---- 进程表批量解析（一次系统调用拿到全部 pid→名称，替代逐 pid 查询） ----

// 解析 `tasklist /FO CSV /NH` 输出：`"nginx.exe","1234","Console",...` → Map(pid → name)
// CSV 引号内的逗号（进程名本身含逗号）需要逐字符状态机处理，不能简单 split(',')
function parseProcessTable(output) {
    const map = new Map();
    for (const line of String(output || '').split('\n')) {
        if (!line.includes('"')) continue;
        const cols = [];
        let cur = '', inQ = false;
        for (const ch of line) {
            if (ch === '"') { inQ = !inQ; continue; }
            if (ch === ',' && !inQ) { cols.push(cur); cur = ''; continue; }
            cur += ch;
        }
        cols.push(cur);
        const name = (cols[0] || '').trim();
        const pid = parseInt(cols[1], 10);
        if (name && Number.isInteger(pid) && pid > 0) map.set(pid, name);
    }
    return map;
}

// 一次性进程表：Windows 用 tasklist CSV，*nix 用 ps；失败回退空表（进程名仅用于兜底识别）
function buildProcessMap(run = sh) {
    if (process.platform === 'win32') {
        return parseProcessTable(run('tasklist /FO CSV /NH', 10000));
    }
    const out = run('ps -eo pid=,comm=', 10000);
    const map = new Map();
    for (const line of out.split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/);
        if (m) map.set(parseInt(m[1], 10), m[2].trim());
    }
    return map;
}

// ---- 网络地址分析：多地址生成（本地 / 局域网 / Tailscale） ----

const LOOPBACK_BINDINGS = new Set(['127.0.0.1', '[::1]']);
// 绑定地址全部是回环 → 服务只在本机可访问，不该生成局域网地址
function isLoopbackOnlyBinding(addrs) {
    const list = [...(addrs || [])].filter(Boolean);
    return list.length > 0 && list.every(a => LOOPBACK_BINDINGS.has(a));
}

function ipv4Class(ip, ifaceName = '') {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    if (parts[0] === 169 && parts[1] === 254) return 'link-local';       // 未连接/自动分配
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return 'cgnat'; // Tailscale 段
    if (/tailscale/i.test(ifaceName)) return 'cgnat';                    // 接口名兜底
    if (parts[0] === 10 || parts[0] === 192 && parts[1] === 168 ||
        parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return 'lan';
    return null;                                                          // 公网/虚拟网等不自动生成
}

// 虚拟网卡特征（WSL / Hyper-V / VMware / VirtualBox / 容器）与 VirtualBox 默认网段，
// 统一由 net-rules.mjs 提供；宿主机网络快照用同一套规则，避免两处判断不一致。

// 从 os.networkInterfaces() 结果挑选可生成的地址：局域网优先于 Tailscale，合计最多 2 个。
// 虚拟网卡（WSL 等）默认排除；若机器只有虚拟网卡则保留一个，避免空手而归。
function pickLanAddresses(ifaces) {
    const lan = [], virtual = [], ts = [];
    for (const [ifaceName, addrs] of Object.entries(ifaces || {})) {
        for (const a of addrs || []) {
            if (a.internal || a.family !== 'IPv4') continue;
            const kind = ipv4Class(a.address, ifaceName);
            if (kind === 'lan') {
                const isVirtual = isVirtualAddress(ifaceName, a.address);
                (isVirtual ? virtual : lan).push({ address: a.address, label: '局域网' });
            } else if (kind === 'cgnat') {
                ts.push({ address: a.address, label: 'Tailscale' });
            }
        }
    }
    const dedup = list => {
        const seen = new Set();
        return list.filter(x => (seen.has(x.address) ? false : (seen.add(x.address), true)));
    };
    const realLan = dedup(lan);
    const lanPick = realLan.length ? realLan : dedup(virtual).slice(0, 1);
    return [...lanPick.slice(0, 2), ...dedup(ts).slice(0, 1)].slice(0, 2);
}

// 容器实例的网卡是 Docker 网桥（172.x），拿它生成地址会把容器 IP 写进链接。
// 宿主机执行过 host-network.mjs 后，优先用数据目录里的真实地址快照。
function readHostSnapshot(dataDir = DATA_DIR) {
    try {
        const doc = JSON.parse(readFileSync(join(dataDir, 'host-network.json'), 'utf8'));
        if (!Array.isArray(doc.addresses)) return [];
        return doc.addresses
            .filter(item => item && typeof item.address === 'string' && item.address)
            .map(item => ({ address: item.address, label: item.label === 'Tailscale' ? 'Tailscale' : '局域网' }));
    } catch { return []; }
}

function resolveLanAddresses() {
    const snapshot = readHostSnapshot();
    if (snapshot.length) return snapshot.slice(0, 3);
    return pickLanAddresses(networkInterfaces());
}

// 构建多地址 urls：本地恒为 priority 1；--host 覆盖时退化为单地址；loopback-only 不加局域网
function buildServiceUrls({ port, scheme = 'http', addrs = new Set(), lanAddresses = [], hostOverride = null, loopbackOnly = false }) {
    // 443/8443/9443 是常见 HTTPS 管理端口，8920 是 Jellyfin 的 HTTPS 端口
    const schemeFor = p => (scheme === 'https' || p === 443 || p === 8443 || p === 9443 || p === 8920 ? 'https' : 'http');
    if (hostOverride) {
        return [{ address: `${schemeFor(port)}://${hostOverride}:${port}`, label: '默认', priority: 1 }];
    }
    const urls = [{ address: `${schemeFor(port)}://127.0.0.1:${port}`, label: '本地', priority: 1 }];
    if (loopbackOnly) return urls;
    for (const lan of lanAddresses) {
        urls.push({ address: `${schemeFor(port)}://${lan.address}:${port}`, label: lan.label, priority: urls.length + 1 });
    }
    return urls;
}

// 展开一个链接条目的全部地址（单 url 字段 + urls 数组），用于 --merge 任意地址去重
function linkAddresses(link) {
    const out = [];
    if (link?.url) out.push(link.url);
    for (const u of link?.urls || []) {
        if (u?.address) out.push(u.address);
    }
    return out;
}

// 解析 `docker ps --format "{{.Names}}"` 与 `--format "{{.Ports}}"` 两次调用的输出。
// 两列必须按行对齐：没有发布任何端口的容器在 Ports 列是空行，对整段输出做 trim 会把这个空行吃掉，
// 之后的容器全部错位，所以这里只去掉末尾换行产生的那一个空元素。对不上就返回 null，调用方换下一种方式。
function parseDockerPs(namesOutput, portsOutput) {
    const lines = text => {
        const list = String(text || '').split(/\r?\n/);
        if (list[list.length - 1] === '') list.pop();
        return list;
    };
    const nameLines = lines(namesOutput);
    const portLines = lines(portsOutput);
    if (!nameLines.length || nameLines.length !== portLines.length) return null;

    const map = new Map(); // hostPort → { name, host, containerPort }
    for (let i = 0; i < nameLines.length; i++) {
        const name = nameLines[i].trim();
        if (!name) continue;
        // 已发布端口：[ip:]hostPort[-end]->containerPort[-end]/proto（未发布、udp 跳过）
        for (const m of portLines[i].matchAll(/([0-9.]+|\[::\]):(\d+)(?:-(\d+))?->(\d+)(?:-(\d+))?\/tcp\b/g)) {
            const start = parseInt(m[2], 10);
            const end = m[3] ? parseInt(m[3], 10) : start;
            if (end - start > 64) continue;
            const containerStart = parseInt(m[4], 10);
            for (let p = start; p <= end; p++) {
                if (!map.has(p)) map.set(p, { name, host: m[1] || '0.0.0.0', containerPort: containerStart + (p - start) });
            }
        }
    }
    return map;
}

function getDockerMap(run = sh) {
    // 多重回退:PATH 中的 docker → WSL 内 docker。
    // Names/Ports 分两次调用，规避格式串被 shell 转发时引号吞噬。
    for (const cmd of ['docker', 'wsl docker']) {
        const map = parseDockerPs(
            run(cmd + ' ps --format "{{.Names}}"', 20000),
            run(cmd + ' ps --format "{{.Ports}}"', 20000)
        );
        if (map && map.size) return map;
    }
    return new Map();
}

async function probeHttp(port, timeoutMs = PROBE_TIMEOUT, target = '127.0.0.1') {
    // TLS 嫌疑端口先 https；其余先 http，连接失败再试 https（覆盖任意端口上的自签 TLS 服务）
    const tlsSuspect = port === 443 || port === 8443 || port === 9443;
    const schemes = tlsSuspect ? ['https', 'http'] : ['http', 'https'];
    for (const [attempt, scheme] of schemes.entries()) {
        // 超时必须覆盖到响应体读取：SSE / 长连接服务永远不发完整 body，
        // res.text() 会无限等待——先关 timer 再读 body 是旧版卡死 60s 的根因。
        // 第二次尝试（协议回退）减半超时：本地 TLS 握手 <100ms，1.2s 已足够慷慨
        const attemptTimeout = attempt === 0 ? timeoutMs : Math.min(timeoutMs, 1500);
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), attemptTimeout);
        try {
            const res = await fetch(scheme + '://' + target + ':' + port + '/', {
                signal: ctrl.signal,
                redirect: 'follow'
                // 仅探测用途：自签证书也接受（进程启动时已放宽本 CLI 的 TLS 校验）
            });
            const server = res.headers.get('server') || '';
            // 只读前 20KB（拿 <title> 足够），够了立即断开，不等长响应结束
            const reader = res.body?.getReader();
            let received = 0; const chunks = [];
            while (reader && received < 20000) {
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
                received += value.length;
            }
            reader?.cancel().catch(() => {});
            clearTimeout(timer);
            const html = Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
            const title = html.match(/<title[^>]*>([^<]{1,100})<\/title>/i)?.[1]?.trim() || '';
            return { title, server, scheme };
        } catch {
            clearTimeout(timer);
            /* 下一个 scheme */
        }
    }
    return null;
}

// 探测目标按实际绑定选择：仅 [::1] 绑定的服务探测 127.0.0.1 必失败
function probeTargetFor(addrs) {
    const list = [...(addrs || [])];
    if (list.includes('[::1]')) return '[::1]';
    return '127.0.0.1';
}

// ================= 识别管线 =================
// 3000–3999 / 8000–8999 是开发服务器与自托管 Web 服务的常用段
function portRangeCategory(port) {
    if (port >= 3000 && port < 4000) return '开发工具';
    if (port >= 8000 && port < 9000) return 'Web 服务';
    return '';
}

function identify(svc, dockerMap, probeInfo) {
    // ① Docker 容器名（最高置信度）
    const container = dockerMap.get(svc.port);
    if (container) {
        const friendly = friendlyContainerName(container.name);
        const cat = CONTAINER_CATEGORY_RULES.find(([re]) => re.test(container.name))?.[1];
        return {
            name: friendly,
            category: cat || 'Docker 服务',
            source: 'docker',
            containerName: container.name,
            localOnly: container.host === '127.0.0.1'
        };
    }
    // ② 知名端口库。库名本身是二选一（Gitea / Uptime Kuma）时，页面标题能把它定下来
    const known = KNOWN_PORTS.get(svc.port);
    if (known) {
        const titleHit = known[0].includes(' / ') && probeInfo?.title ? titleRule(probeInfo.title) : null;
        if (titleHit) return { name: titleHit.name, category: titleHit.category, source: 'http-title' };
        return { name: known[0], category: known[1], source: 'port-db' };
    }
    // ③ HTTP 标题
    if (probeInfo && probeInfo.title) {
        const rule = titleRule(probeInfo.title);
        if (rule) return { name: rule.name, category: rule.category, source: 'http-title' };
    }
    const range = portRangeCategory(svc.port);
    // ④ 进程名：命中分类规则就用它。Windows 上几乎每个端口都有进程名，
    //    所以没命中时必须继续看 ⑤ 的端口段，不能在这里直接归入「其他服务」
    if (svc.processName) {
        const clean = svc.processName.replace(/\.(exe|dll)$/i, '');
        const cat = CONTAINER_CATEGORY_RULES.find(([re]) => re.test(clean))?.[1];
        const label = clean.charAt(0).toUpperCase() + clean.slice(1);
        if (cat) return { name: label, category: cat, source: 'process' };
        if (range) return { name: `${label} :${svc.port}`, category: range, source: 'range' };
        return { name: `${label} :${svc.port}`, category: '其他服务', source: 'process' };
    }
    // ⑤ 端口段兜底
    if (range) return { name: `服务 :${svc.port}`, category: range, source: 'range' };
    return { name: `服务 :${svc.port}`, category: '其他服务', source: 'unknown' };
}

// 非浏览器可打开的端口：基础集 + 从知识库推导纯协议类（数据库/消息队列/远程访问）。
// 注意「文件同步」「下载」类不整类排除——8384/9091 等是 Web UI；协议类中也有例外
// （15672 RabbitMQ 管理面板、9200/8086 是 HTTP API），统一走例外白名单。
const NON_HTTP_CATEGORIES = new Set(['数据库', '消息队列', '远程访问']);
const NON_HTTP_EXCEPTIONS = new Set([15672, 9200, 8086]);
const NON_HTTP_PORTS = (() => {
    // 基础集：SSH / DNS / VNC(次) / BitTorrent(DHT) / Syncthing 数据口 / Transmission BT
    const base = new Set([22, 53, 5901, 6881, 22000, 51413]);
    for (const [port, [, category]] of KNOWN_PORTS) {
        if (NON_HTTP_CATEGORIES.has(category) && !NON_HTTP_EXCEPTIONS.has(port)) base.add(port);
    }
    return base;
})();

function serviceIdentityOf(link) {
    return serviceIdentity(link);
}

// 一个非 HTTP 监听端口 → 一条端口服务记录（MySQL / SSH / Redis…）。
// 以前这些端口只被写进网页服务的 remarks，现在单独成条目，能在「端口服务」视图里看到。
function isPortServiceEntry(entry) {
    return NON_HTTP_PORTS.has(entry.port) || Boolean(serviceMetaForPort(entry.port).service);
}
function toPortService(entry, dockerMap, scannedAt) {
    const id = identify(entry, dockerMap, entry.probe);
    const known = serviceMetaForPort(entry.port);
    return normalizeServiceLink({
        name: known.name || id.name,
        port: entry.port,
        protocol: 'tcp',
        service: known.service || String(id.name).toLowerCase(),
        category: known.service ? known.category : id.category,
        listen: [...entry.addrs][0] || '0.0.0.0',
        processName: entry.processName || '',
        tag: entry.container ? 'Docker' : '',
        source: 'scan',
        state: 'listen',
        lastSeen: scannedAt,
        device: hostname(),
        remarks: entry.container ? `Docker 容器 ${entry.container.name}` : ''
    });
}

// ================= 扫描核心（CLI 与导航服务器 /api/scan 共用） =================

// 深度探测的先后顺序：AI 工具 → 常见 Web 类别 → 其余，同类按端口升序
function deepRank(svc) {
    if (svc.category === 'AI 工具') return 0;
    return ['开发工具', '管理面板', 'Web 服务'].includes(svc.category) ? 1 : 2;
}

// options: { probe, deep, deepLimit, probeConcurrency, probeTimeout, exclude, limit, localOnly, hostOverride, keepSystem, onProgress, shell }
// 返回 { lanAddresses, services, dedupCount }；services 一个服务一条（同容器 / 同进程的多端口已合并），已应用 exclude/limit
async function scanLocalServices(options = {}) {
    const probe = options.probe === true;
    const deep = options.deep === true;
    const run = options.shell || sh;
    const probeConcurrency = Math.max(1, options.probeConcurrency || 16);
    const probeTimeout = Math.max(500, options.probeTimeout || 2500);
    const exclude = new Set((options.exclude || []).filter(Number.isInteger));
    const limit = Number.isFinite(options.limit) && options.limit > 0 ? Math.floor(options.limit) : Infinity;
    const hostOverride = options.hostOverride || null;

    const dockerMap = getDockerMap(run);
    const processMap = buildProcessMap(run);
    const lanAddresses = (!hostOverride && !options.localOnly) ? resolveLanAddresses() : [];

    // 逐端口登记。系统服务过滤放在识别之前，并且不碰 Docker 端口：
    // Docker 发布的端口在宿主机上归属代理进程，按进程名过滤会把它们一起误伤。
    const entries = [];
    for (const p of collectPorts(run).values()) {
        if (exclude.has(p.port)) continue;
        const container = dockerMap.get(p.port) || null;
        const processName = container ? '' : (processMap.get(p.pid) || '');
        if (!container && !options.keepSystem && isSystemService(p.port, processName)) continue;
        entries.push({ port: p.port, pid: p.pid, addrs: p.addrs, probe: null, container, processName });
    }

    if (probe) {
        // 容器名已经是最可信的来源，Docker 端口不必再探测
        const candidates = entries.filter(e => !e.container && !NON_HTTP_PORTS.has(e.port));
        for (let i = 0; i < candidates.length; i += probeConcurrency) {
            const batch = candidates.slice(i, i + probeConcurrency);
            const results = await Promise.all(batch.map(e => probeHttp(e.port, probeTimeout, probeTargetFor(e.addrs))));
            results.forEach((info, j) => { if (info) batch[j].probe = info; });
            options.onProgress?.(Math.min(i + probeConcurrency, candidates.length), candidates.length);
        }
    }

    const services = entries.map(e => {
        const id = identify(e, dockerMap, e.probe);
        return {
            ...e,
            name: id.name,
            category: id.category,
            source: id.source,
            containerName: e.container ? e.container.name : '',
            containerPort: e.container ? e.container.containerPort : 0,
            tag: id.source === 'docker' ? 'Docker' : (e.processName ? e.processName.replace(/\.(exe|dll)$/i, '').slice(0, 14) : ''),
            urls: buildServiceUrls({
                port: e.port,
                scheme: e.probe?.scheme,
                lanAddresses,
                hostOverride,
                loopbackOnly: Boolean(id.localOnly) || isLoopbackOnlyBinding(e.addrs)
            }),
            ai: null,
            mcp: null
        };
    });

    // 深度探测（AI 模型 / MCP）。不能只挑「AI 工具」等几个类别：Windows 上几乎每个端口
    // 都带进程名，本地起的 vLLM / MCP 服务在被识别之前会先落进「其他服务」，按类别筛就永远探不到。
    if (deep) {
        const candidates = services
            .filter(svc => !NON_HTTP_PORTS.has(svc.port))
            .sort((a, b) => deepRank(a) - deepRank(b) || a.port - b.port)
            .slice(0, Math.max(1, options.deepLimit || 40));
        const timeoutMs = Math.min(probeTimeout, 1500);
        for (let i = 0; i < candidates.length; i += 8) {
            await Promise.all(candidates.slice(i, i + 8).map(async svc => {
                const [ai, mcp] = await Promise.all([probeAiModels(svc.port, timeoutMs), probeMcp(svc.port, timeoutMs)]);
                if (ai) svc.ai = ai;
                if (mcp) svc.mcp = mcp;
            }));
        }
    }

    const grouped = groupServices(services);
    const finalList = Number.isFinite(limit) ? grouped.slice(0, limit) : grouped;
    finalList.sort((a, b) => a.category.localeCompare(b.category, 'zh-CN') || a.port - b.port);
    // 非 HTTP 端口也产出为可导入的端口服务；不参与网页服务的分组与 limit。
    const scannedAt = new Date().toISOString();
    const portServices = entries.filter(isPortServiceEntry).map(entry => toPortService(entry, dockerMap, scannedAt));
    return { lanAddresses, services: finalList, portServices, dedupCount: grouped.filter(g => g.ports.length > 1).length };
}

// ================= 合并（--merge） =================

function readLinksDocument(path) {
    if (!existsSync(path)) return { links: [] };
    let doc;
    try { doc = parseJsonText(readFileSync(path, 'utf8')); }
    catch (error) { throw new Error(`${path} 不是合法的 JSON（${error.message}）。为避免覆盖现有数据，已中止合并；请先修复或移走该文件`); }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc) || (doc.links !== undefined && !Array.isArray(doc.links))) {
        throw new Error(`${path} 的结构不是 { links: [...] }。为避免覆盖现有数据，已中止合并`);
    }
    return doc;
}

// 地址比较前先规范化：末尾斜杠、主机名大小写不影响「是不是同一个地址」
function normalizeAddress(address) {
    return String(address || '').trim().replace(/\/+$/, '').toLowerCase();
}

// 把扫描结果并入现有数据：只增不改不删，任意地址重叠即整条跳过。
// 纯函数（不碰文件），便于单测；返回 { doc, added }。
function mergeLinks(existing, incoming) {
    const current = Array.isArray(existing?.links) ? existing.links : [];
    const seen = new Set(current.flatMap(link => linkAddresses(link).map(normalizeAddress)));
    // 端口服务没有 URL，按「主机 + 协议 + 端口」去重
    const seenServices = new Set(current.filter(isServiceLink).map(serviceIdentity));
    const hosts = normalizeHosts(existing?.settings?.hosts);
    let nextId = current.reduce((max, link) => Math.max(max, link.ID || 0), 0) + 1;
    const links = [...current];
    let added = 0;
    for (const link of incoming) {
        const addresses = linkAddresses(link).map(normalizeAddress);
        if (addresses.some(address => seen.has(address))) continue;
        // 扫描结果带的是 device（主机名）。在这里就登记成主机，避免链接只认一个会变的字符串。
        const device = String(link.device || '').trim();
        const { host } = device ? ensureHost(hosts, { name: device, hostname: device }) : { host: null };
        const stored = { ...link, ID: nextId++ };
        delete stored.device;
        if (host) stored.hostId = host.id;
        if (isServiceLink(stored)) {
            const key = serviceIdentity(stored);
            if (seenServices.has(key)) { nextId -= 1; continue; }
            seenServices.add(key);
        }
        links.push(stored);
        addresses.forEach(address => seen.add(address));
        added += 1;
    }
    const doc = { ...existing, links };
    if (hosts.length) doc.settings = { ...(existing?.settings || {}), hosts };
    return { doc, added };
}

// 先写临时文件再改名：写到一半失败也不会留下残缺的数据文件
function writeFileAtomic(path, text) {
    writeFileSync(path + '.tmp', text);
    renameSync(path + '.tmp', path);
}

// ================= 主流程 =================
async function main() {
    log(`${C.b}🔍 本地服务自动发现${C.x}`);
    const modeParts = [PROBE ? '扫描+探测' : '扫描'];
    if (DEEP) modeParts.push('深度探测');
    if (MERGE) modeParts.push('合并');
    if (HOST_OVERRIDE) modeParts.push(`单主机 ${HOST_OVERRIDE}`);
    else if (LOCAL_ONLY) modeParts.push('仅本机地址');
    else modeParts.push('多地址');
    log(`${C.dim}   模式: ${modeParts.join(' + ')}${C.x}\n`);

    const scanStart = Date.now();
    const { lanAddresses, services: finalList, portServices } = await scanLocalServices({
        probe: PROBE,
        deep: DEEP,
        keepSystem: has('--keep-system'),
        probeConcurrency: PROBE_CONCURRENCY,
        probeTimeout: PROBE_TIMEOUT,
        exclude: EXCLUDE,
        limit: LIMIT,
        localOnly: LOCAL_ONLY,
        hostOverride: HOST_OVERRIDE,
        // --json 时 stdout 只能是 JSON，探测进度一律不打印
        onProgress: JSON_OUT ? undefined : (done, total) => { process.stdout.write('\r    已探测 ' + done + ' / ' + total); }
    });
    if (PROBE && !JSON_OUT) process.stdout.write('\n');
    log(`${C.dim}  · 扫描完成，耗时 ${((Date.now() - scanStart) / 1000).toFixed(1)}s${C.x}`);
    if (lanAddresses.length) {
        log(`${C.dim}  · 网卡地址 ${lanAddresses.map(a => `${a.label} ${a.address}`).join('，')}${C.x}`);
    }

    finalList.sort((a, b) => a.category.localeCompare(b.category, 'zh-CN') || a.port - b.port);
    const byCategory = {};
    finalList.forEach(l => (byCategory[l.category] ||= []).push(l));

    log(`${C.b}识别结果：${C.x}`);
    let lastCat = '';
    for (const svc of finalList) {
        if (svc.category !== lastCat) {
            log(`${C.g}  ▸ ${svc.category}${C.x}`);
            lastCat = svc.category;
        }
        const src = { docker: `${C.g}docker${C.x}`, 'port-db': `${C.b}已知${C.x}`, 'http-title': `${C.y}探测${C.x}`, process: `${C.dim}进程${C.x}`, range: `${C.dim}推断${C.x}`, unknown: `${C.dim}未知${C.x}` }[svc.source];
        const labels = [...new Set(svc.urls.map(u => u.label))].join('·');
        const onlyLocal = !HOST_OVERRIDE && svc.urls.length === 1 && svc.urls[0].address.includes('127.0.0.1');
        const flag = onlyLocal ? ` ${C.r}仅本机${C.x}` : '';
        const schemeBadge = svc.urls[0].address.startsWith('https://') ? `${C.b}[https]${C.x}` : '';
        const extra = svc.ports.length > 1 ? ` ${C.dim}(${svc.ports.length} 个端口合并)${C.x}` : '';
        log(`    ${String(svc.port).padEnd(6)} ${svc.name.padEnd(28)} ${schemeBadge}${src}${extra} ${C.dim}${labels}${C.x}${flag}`);
    }

    // 深度探测的结果写进备注：导航页悬停磁贴即可看到模型清单 / MCP 路径
    const device = hostname();
    const webLinks = finalList.map((svc, i) => ({
        ID: i + 1,
        name: svc.name,
        // 探到 /api/tags、/v1/models 或 /mcp 的入口按真实类型入库，不再一律当网站
        kind: svc.ai ? 'ai' : svc.mcp ? 'mcp' : 'site',
        urls: svc.urls,
        category: svc.category,
        tag: svc.tag,
        thumbnail: '',
        device,
        ...(descriptionFor(svc.name) ? { description: descriptionFor(svc.name) } : {}),
        ...(svc.remarks ? { remarks: svc.remarks } : {})
    }));
    const links = [...webLinks, ...portServices.map((svc, i) => ({ ...svc, ID: webLinks.length + i + 1 }))];

    const scannedAt = new Date().toISOString();
    const host = HOST_OVERRIDE || '127.0.0.1';

    // --list 表示不写任何文件（包括 --merge 的目标）；--json 的 stdout 输出不受它影响
    let merge = null;
    if (!LIST_ONLY) {
        if (MERGE) {
            // 先读原文件，读不懂就中止：绝不用扫描结果去覆盖一份解析失败的 links.json
            const existing = readLinksDocument(LINKS_JSON);
            const result = mergeLinks(existing, links);
            if (existsSync(LINKS_JSON)) copyFileSync(LINKS_JSON, LINKS_JSON + '.bak'); // 合并前留一份备份
            writeFileAtomic(LINKS_JSON, JSON.stringify(result.doc, null, 4) + '\n');
            merge = { target: LINKS_JSON, added: result.added, kept: result.doc.links.length - result.added };
        } else {
            writeFileAtomic(OUT, JSON.stringify({
                _meta: { scannedAt, host, lanAddresses, total: links.length, tool: 'scan-local.mjs' },
                links
            }, null, 4) + '\n');
        }
    }

    if (JSON_OUT) {
        // 管道友好：纯 JSON 到 stdout,无表格无颜色
        console.log(JSON.stringify({ scannedAt, host, lanAddresses, links, portServices, ...(merge ? { merge } : {}) }, null, 2));
        return;
    }
    if (LIST_ONLY) {
        log(`\n${C.y}--list 模式：未写入任何文件${C.x}`);
        return;
    }
    if (merge) {
        log(`\n${C.g}✅ 已合并进 ${C.x}${LINKS_JSON}`);
        log(`${C.g}   新增 ${merge.added} 个、保留原有 ${merge.kept} 个（只增不改不删，地址重叠跳过）${C.x}`);
    } else {
        log(`\n${C.g}✅ 已生成 ${C.x}${OUT}`);
        log(`${C.dim}   导入：设置 → 数据 → 导入完整配置（选择此文件）${C.x}`);
        log(`${C.dim}   或加 --merge 直接合并进 links.json${C.x}`);
    }

    if (existsSync(LINKS_JSON) && !MERGE) {
        try {
            const existing = readLinksDocument(LINKS_JSON);
            const urls = new Set((existing.links || []).flatMap(l => linkAddresses(l).map(normalizeAddress)));
            const fresh = links.filter(l => !linkAddresses(l).some(a => urls.has(normalizeAddress(a))));
            if (fresh.length) {
                log(`\n${C.y}💡 相比当前 links.json 有 ${fresh.length} 个新服务：${C.x}`);
                fresh.slice(0, 8).forEach(f => log(`   + ${linkAddresses(f)[0] || (f.kind === 'service' ? `${f.protocol}:${f.port}` : '')}  ${C.dim}${f.name}${C.x}`));
                if (fresh.length > 8) log(`   … 还有 ${fresh.length - 8} 个`);
            }
        } catch { /* 当前数据文件读不了就不提示，不影响生成结果 */ }
    }

    log('');
}

// ================= 服务合并（一个服务一条链接） =================

// 这些进程同时代理很多互不相干的服务（Windows 上的 Docker / WSL 端口转发、系统服务宿主），
// 同一个 PID 下的端口不能合并成一个服务
const MULTI_TENANT_PROCESSES = new Set([
    'wslrelay', 'com.docker.backend', 'docker', 'docker-proxy', 'docker-proxy-current',
    'svchost', 'system', 'init', 'kernel'
]);

// 调试 / 附属端口：和主服务同进程，但不是给人打开的网页入口
const AUXILIARY_PORTS = new Set([5005, 8009, 9229, 5858, 9222, 35729]);

function groupKeyOf(svc) {
    if (svc.containerName) return 'container:' + svc.containerName;
    const name = String(svc.processName || '').replace(/\.(exe|dll)$/i, '').toLowerCase();
    if (svc.pid && !MULTI_TENANT_PROCESSES.has(name)) return 'pid:' + svc.pid;
    return '';
}

// 主端口 = 最像网页入口的那个。分值越小越优先，同分取小端口：
// 探测有应答 ＞ 知名端口 ＞ 本身（或映射到的容器端口）是 80/8080 ＞ HTTPS 常见端口 ＞ 纯协议端口。
// Docker 端口要看容器侧：Gitea 这类容器会把 SSH 也发布出来（2222→22），不能因为端口小就当成网页入口。
function isProtocolPort(m) {
    return NON_HTTP_PORTS.has(m.port) || NON_HTTP_PORTS.has(m.containerPort);
}

function pickPrimaryPort(members) {
    const score = m => {
        let s = 0;
        if (m.probe) s -= 8;
        if (KNOWN_PORTS.has(m.port) && !NON_HTTP_PORTS.has(m.port)) s -= 4;
        if (m.port === 80 || m.port === 8080 || m.containerPort === 80 || m.containerPort === 8080) s -= 2;
        if (isProtocolPort(m)) s += 4;
        if (AUXILIARY_PORTS.has(m.port)) s += 1;
        if (m.port === 443 || m.port === 8443 || m.port === 9443) s += 1;
        return s;
    };
    return [...members].sort((a, b) => score(a) - score(b) || a.port - b.port)[0];
}

// 一组端口（同一容器或同一进程）→ 一条服务记录。
// urls：主端口的多线路地址在前，其余网页端口接在后面；
// 协议端口（BT / 数据库 / SSH / 调试端口）进不了浏览器，写进 remarks 而不是占用智能选路的线路位。
function toService(members) {
    members.sort((a, b) => a.port - b.port);
    const base = members.length === 1 ? members[0] : pickPrimaryPort(members);
    const urls = [...base.urls];
    const host = base.urls[0].address.replace(/^https?:\/\//, '').replace(/:\d+$/, '');
    const protocolPorts = [];
    for (const m of members) {
        if (m === base) continue;
        if (isProtocolPort(m) || AUXILIARY_PORTS.has(m.port)) { protocolPorts.push(m.port); continue; }
        const scheme = m.probe?.scheme || buildServiceUrls({ port: m.port })[0].address.split('://')[0];
        urls.push({ address: `${scheme}://${host}:${m.port}`, label: `端口 ${m.port}`, priority: urls.length + 1 });
    }
    const ai = members.find(m => m.ai)?.ai || null;
    const mcp = members.find(m => m.mcp)?.mcp || null;
    const remarks = [
        ai && ai.models.length
            ? `AI 模型（${ai.type === 'ollama' ? 'Ollama' : 'OpenAI 兼容'}）：${ai.models.slice(0, 4).join('、')}${ai.models.length > 4 ? ` 等 ${ai.models.length} 个` : ''}`
            : '',
        mcp ? `MCP 端点：${mcp.path}` : '',
        protocolPorts.length ? `其他端口：${protocolPorts.join('、')}` : ''
    ].filter(Boolean).join('；');
    const tag = [...new Set([base.tag, ai ? 'AI' : '', mcp ? 'MCP' : ''].filter(Boolean))].join(',');
    return {
        port: base.port,
        ports: members.map(m => m.port),
        name: base.name,
        category: ai ? 'AI 工具' : base.category,
        source: base.source,
        tag,
        urls,
        containerName: base.containerName,
        processName: base.processName,
        pid: base.pid,
        ai,
        mcp,
        remarks
    };
}

// 没有分组键的服务也要走同一个出口（只是组里只有它自己）：分组只做合并，不能把服务弄丢
function groupServices(identified) {
    const buckets = new Map();
    const result = [];
    for (const svc of identified) {
        const key = groupKeyOf(svc);
        if (!key) { result.push([svc]); continue; }
        if (!buckets.has(key)) { buckets.set(key, []); result.push(buckets.get(key)); }
        buckets.get(key).push(svc);
    }
    return result.map(toService);
}

// ================= AI 模型探测 =================
// 定时器覆盖到响应体读完为止：只发响应头然后不再往下发的服务，不能把整个扫描拖到 fetch 默认的 5 分钟超时
async function fetchJson(url, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) { res.body?.cancel().catch(() => {}); return null; }
        return await res.json();
    } catch { return null; }
    finally { clearTimeout(timer); }
}

async function probeAiModels(port, timeoutMs = 2500) {
    const ollama = await fetchJson('http://127.0.0.1:' + port + '/api/tags', timeoutMs);
    if (Array.isArray(ollama?.models)) {
        const models = ollama.models.map(m => m.name || m.id).filter(Boolean);
        if (models.length) return { type: 'ollama', models };
    }
    const openai = await fetchJson('http://127.0.0.1:' + port + '/v1/models', timeoutMs);
    if (Array.isArray(openai?.data)) {
        const models = openai.data.map(m => m.id).filter(Boolean);
        if (models.length) return { type: 'openai-compatible', models };
    }
    return null;
}

// ================= MCP 端点探测 =================
async function probeMcp(port, timeoutMs = 1500) {
    for (const p of ['/mcp', '/sse', '/api/mcp']) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetch('http://127.0.0.1:' + port + p, {
                signal: ctrl.signal, headers: { Accept: 'application/json, text/event-stream' }
            });
            clearTimeout(timer);
            const hit = (res.status === 200 || res.status === 405) &&
                /json|event-stream/.test(res.headers.get('content-type') || '');
            // SSE 端点的响应体不会结束，判定完立即断开
            res.body?.cancel().catch(() => {});
            if (hit) return { path: p, status: res.status };
        } catch { clearTimeout(timer); }
    }
    return null;
}

// ================= 系统服务过滤 =================
// 特定的「进程 + 端口」组合
const SYSTEM_PROCESS_PORTS = new Set([
    'svchost:53', 'svchost:5353', 'svchost:5355',
    'systemd-resolved:53', 'dnsmasq:53', 'cupsd:631',
]);
// 系统组件与后台常驻进程：它们监听的端口不是给人用浏览器打开的。
// 按进程名整名匹配（去掉 .exe、不分大小写）；确实需要保留时用 --keep-system。
const SYSTEM_PROCESS_NAMES = new Set([
    // Windows 系统组件
    'svchost', 'lsass', 'services', 'wininit', 'winlogon', 'csrss', 'smss', 'spoolsv', 'searchindexer',
    'searchhost', 'wmiprvse', 'dwm', 'fontdrvhost', 'sihost', 'taskhostw', 'audiodg', 'runtimebroker',
    'system', 'registry', 'memcompression', 'sgrmbroker', 'wudfhost', 'msmpeng', 'nissrv',
    'securityhealthservice', 'smartscreen', 'dllhost', 'backgroundtaskhost', 'wslservice', 'vmmem', 'vmmemwsl',
    // 后台常驻 / 更新器（含远程桌面客户端的本地服务端口）
    'onedrive', 'onedrive.sync.service', 'todesk', 'sunloginclient', 'anydesk', 'teamviewer', 'tailscaled',
    'wpscloudsvr', 'wpscenter', 'wpscloudlaunch', 'msedgewebview2', 'microsoftedgeupdate', 'googleupdate',
    // Linux 系统守护进程
    'systemd-resolved', 'dnsmasq', 'cupsd', 'cups-browsed', 'avahi-daemon', 'dbus-daemon', 'wpa_supplicant',
    'networkmanager', 'chronyd', 'snapd', 'containerd', 'containerd-shim', 'dockerd', 'accounts-daemon',
    'udisksd', 'polkitd', 'modemmanager', 'bluetoothd', 'rtkit-daemon', 'upowerd',
    // macOS 系统守护进程（tasklist / ps 里常被截成 16 字符）
    'launchd', 'rapportd', 'controlcenter', 'controlce', 'sharingd', 'identityservicesd', 'remindd', 'smbd'
]);

function isSystemService(port, processName) {
    const name = String(processName || '').replace(/\.(exe|dll)$/i, '').toLowerCase();
    if (name && (SYSTEM_PROCESS_NAMES.has(name) || SYSTEM_PROCESS_PORTS.has(name + ':' + port))) return true;
    return isSystemPort(port);
}

export {
    scanLocalServices, identify, portRangeCategory, isSystemPort, isSystemService, friendlyContainerName, titleRule,
    KNOWN_PORTS, parseProcessTable, pickLanAddresses, isLoopbackOnlyBinding, buildServiceUrls, linkAddresses,
    probeTargetFor, NON_HTTP_PORTS, buildProcessMap, collectPorts, getDockerMap, groupServices, groupKeyOf,
    pickPrimaryPort, probeAiModels, probeMcp, parseDockerPs, parseUnixPortLines, parseWindowsNetstat,
    readLinksDocument, mergeLinks, normalizeAddress, deepRank, MULTI_TENANT_PROCESSES, AUXILIARY_PORTS,
    SYSTEM_PROCESS_NAMES, readDataPathFromEnv, readHostSnapshot, descriptionFor,
    isPortServiceEntry, toPortService
};

// 仅直接运行时执行（便于测试 import 纯函数）。放在文件末尾：main() 同步跑到第一个 await 之前，
// 不能引用本文件里声明在它后面的常量。
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch(e => { console.error(`${C.r}扫描失败: ${e.message}${C.x}`); process.exit(1); });
