/* service-meta.js — 端口服务（kind: 'service'）的数据规则（纯函数，无 DOM 依赖）
 *
 * 为什么单独成模块：端口服务（MySQL / SSH / Redis…）没有网页地址，却要和网页入口
 * 共用 links.json、主机注册表、revision 同步与 /api/links/import。规则集中在这里，
 * 服务端 normalizeLink 与浏览器 normalizeLinks 用同一份，避免两套校验分叉。
 *
 * 安全边界（重要）：这个内部系统可能被局域网内任意设备打开，因此
 *   1) 不提供任何密码/密钥字段；2) normalize 只返回白名单字段，敏感字段一律丢弃；
 *   3) credentialRef 只允许外部密码管理器的安全 scheme，且只作为链接展示；
 *   4) 连接串模板里只有 <用户名> 占位符，永远不会包含密码。
 * 浏览器挂 window.ServiceMeta；Node 侧 module.exports（scripts/service-meta.mjs 转出）。
 */
(function (global, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (global) global.ServiceMeta = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    // 常见端口 → 展示名 / 服务标识 / 分类 / 图标 / 连接串模板。
    // 只用于「识别与展示」，不限制扫描范围（扫描读系统全部监听端口）。
    const SERVICE_PORT_DB = {
        21: { name: 'FTP', service: 'ftp', category: '文件共享', icon: 'ri-folder-transfer-line', command: 'ftp {host} {port}' },
        22: { name: 'SSH', service: 'ssh', category: '远程访问', icon: 'ri-terminal-box-line', command: 'ssh <用户名>@{host} -p {port}' },
        23: { name: 'Telnet', service: 'telnet', category: '远程访问', icon: 'ri-terminal-line', command: 'telnet {host} {port}' },
        25: { name: 'SMTP', service: 'smtp', category: '通信协作', icon: 'ri-mail-send-line', command: 'swaks --server {host}:{port}' },
        53: { name: 'DNS', service: 'dns', category: '网络服务', icon: 'ri-global-line', command: 'dig @{host} -p {port} example.com' },
        110: { name: 'POP3', service: 'pop3', category: '通信协作', icon: 'ri-mail-line', command: '{host}:{port}' },
        143: { name: 'IMAP', service: 'imap', category: '通信协作', icon: 'ri-mail-line', command: '{host}:{port}' },
        445: { name: 'SMB', service: 'smb', category: '文件共享', icon: 'ri-folder-shared-line', command: '\\\\{host}\\<共享名>' },
        1433: { name: 'SQL Server', service: 'mssql', category: '数据库', icon: 'ri-database-2-line', command: 'sqlcmd -S {host},{port} -U <用户名>' },
        1521: { name: 'Oracle DB', service: 'oracle', category: '数据库', icon: 'ri-database-2-line', command: 'sqlplus <用户名>@{host}:{port}' },
        1883: { name: 'MQTT', service: 'mqtt', category: '消息队列', icon: 'ri-radio-line', command: 'mosquitto_sub -h {host} -p {port} -t "#"' },
        2049: { name: 'NFS', service: 'nfs', category: '文件共享', icon: 'ri-folder-shared-line', command: 'showmount -e {host}' },
        2181: { name: 'ZooKeeper', service: 'zookeeper', category: '消息队列', icon: 'ri-node-tree', command: 'zkCli.sh -server {host}:{port}' },
        2375: { name: 'Docker API', service: 'docker', category: '开发工具', icon: 'ri-ship-line', command: 'docker -H tcp://{host}:{port} ps' },
        3306: { name: 'MySQL', service: 'mysql', category: '数据库', icon: 'ri-database-2-line', command: 'mysql -h {host} -P {port} -u <用户名> -p' },
        3389: { name: '远程桌面', service: 'rdp', category: '远程访问', icon: 'ri-remote-control-line', command: 'mstsc /v:{host}:{port}' },
        5432: { name: 'PostgreSQL', service: 'postgres', category: '数据库', icon: 'ri-database-2-line', command: 'psql -h {host} -p {port} -U <用户名> -d <数据库>' },
        5672: { name: 'RabbitMQ AMQP', service: 'amqp', category: '消息队列', icon: 'ri-radio-line', command: 'amqp://{host}:{port}' },
        5900: { name: 'VNC', service: 'vnc', category: '远程访问', icon: 'ri-remote-control-line', command: 'vncviewer {host}:{port}' },
        6379: { name: 'Redis', service: 'redis', category: '数据库', icon: 'ri-database-2-line', command: 'redis-cli -h {host} -p {port}' },
        9092: { name: 'Kafka', service: 'kafka', category: '消息队列', icon: 'ri-radio-line', command: 'kafka-console-consumer.sh --bootstrap-server {host}:{port} --topic <主题>' },
        11211: { name: 'Memcached', service: 'memcached', category: '数据库', icon: 'ri-database-2-line', command: 'telnet {host} {port}' },
        27017: { name: 'MongoDB', service: 'mongodb', category: '数据库', icon: 'ri-database-2-line', command: 'mongosh "mongodb://{host}:{port}"' }
    };

    // 任何形似凭据的字段都不得进入配置：白名单之外本来就不会保留，
    // 这里再给已有条目（AI 直写文件模式）做一次显式清洗。
    const SENSITIVE_FIELD_PATTERN = /^(password|passwd|pwd|secret|secrets|token|tokens|apikey|api_key|accesskey|secretkey|privatekey|private_key|credential|credentials|authorization|bearer|auth|sessionkey)$/i;
    const SAFE_REF_SCHEMES = /^(https?|onepassword|1password|op|bitwarden|keepassxc|ms-password-manager|vault):$/i;

    // 自定义 scheme 的 1Password 深链不是标准 URL，但 onepassword:// 这类可以被 URL 解析。
    function cleanCredentialRef(value) {
        const raw = String(value == null ? '' : value).trim().slice(0, 300);
        if (!raw) return '';
        try {
            const parsed = new URL(raw);
            return SAFE_REF_SCHEMES.test(parsed.protocol) ? raw : '';
        } catch { return ''; }
    }

    function clean(value, max) {
        return String(value == null ? '' : value).trim().replace(/\s+/g, ' ').slice(0, max);
    }

    function portOf(value) {
        const port = Number(value);
        return Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
    }

    function isServiceLink(link) {
        return Boolean(link) && link.kind === 'service' && portOf(link.port) !== null;
    }

    // 去重键：同一台主机上的同一协议端口只保留一条（网址类仍按地址去重）
    function serviceIdentity(link) {
        return [clean(link?.hostId || link?.device || '', 80), String(link?.protocol || 'tcp').toLowerCase(), portOf(link?.port) || ''].join('|');
    }

    function serviceIconFor(link) {
        const known = SERVICE_PORT_DB[portOf(link?.port)];
        if (known) return known.icon;
        const category = String(link?.category || '');
        if (/数据库/.test(category)) return 'ri-database-2-line';
        if (/远程|访问/.test(category)) return 'ri-terminal-box-line';
        if (/消息|队列/.test(category)) return 'ri-radio-line';
        if (/共享|文件/.test(category)) return 'ri-folder-shared-line';
        return 'ri-server-line';
    }

    function serviceMetaForPort(port) {
        const meta = SERVICE_PORT_DB[portOf(port)];
        return meta || { name: '', service: '', category: '其他服务', icon: 'ri-server-line', command: '{host}:{port}' };
    }

    // 连接串：只放占位符，绝不拼接任何凭据
    function serviceConnection(link, host) {
        const port = portOf(link?.port) || 0;
        const target = clean(host?.hostname || host?.name || link?.listen || '127.0.0.1', 120).replace(/^0\.0\.0\.0$/, '127.0.0.1');
        // 模板里只放占位符，绝不拼接任何凭据
        const command = (SERVICE_PORT_DB[port]?.command || (link?.service ? '{scheme}://{host}:{port}' : '{host}:{port}'))
            .replace(/\{scheme\}/g, clean(link?.service, 40) || 'tcp')
            .replace(/\{host\}/g, target)
            .replace(/\{port\}/g, String(port));
        return command;
    }

    function serviceSummary(link) {
        const port = portOf(link?.port);
        if (!port) return '';
        return `${String(link?.protocol || 'tcp').toUpperCase()} · ${port}`;
    }

    // 从任意输入构造一条端口服务记录；不合法返回 null。
    // 只返回白名单字段：任何 password / token / secret 之类的键都会被丢弃。
    function normalizeServiceLink(input) {
        if (!input || typeof input !== 'object') return null;
        const port = portOf(input.port);
        const name = clean(input.name, 80);
        if (!port || !name) return null;
        const known = SERVICE_PORT_DB[port];
        const protocol = ['tcp', 'udp'].includes(String(input.protocol || '').toLowerCase()) ? String(input.protocol).toLowerCase() : 'tcp';
        const base = {
            name,
            kind: 'service',
            port,
            protocol,
            service: clean(input.service || known?.service || input.name, 40),
            category: clean(input.category || known?.category || '其他服务', 40) || '其他服务',
            tag: clean(input.tag, 40),
            thumbnail: ''
        };
        const optional = {
            listen: clean(input.listen, 120),
            processName: clean(input.processName, 80),
            source: ['scan', 'ai', 'manual'].includes(String(input.source)) ? String(input.source) : 'manual',
            lastSeen: clean(input.lastSeen, 40),
            state: ['listen', 'online', 'offline', 'unknown'].includes(String(input.state)) ? String(input.state) : 'listen',
            credentialRef: cleanCredentialRef(input.credentialRef),
            credentialHint: clean(input.credentialHint, 120),
            description: clean(input.description, 120),
            device: clean(input.device, 80),
            hostId: clean(input.hostId, 40),
            enabled: input.enabled !== false
        };
        for (const [key, value] of Object.entries(optional)) {
            if (value !== '' && value !== undefined && value !== null) base[key] = value;
        }
        if (input.remarks !== undefined) base.remarks = String(input.remarks).slice(0, 500);
        return base;
    }

    // 清洗已有条目（浏览器加载 / AI 直写文件 / 第三方 PUT 都可能带入多余字段）
    function sanitizeServiceLink(link) {
        if (!isServiceLink(link)) return link;
        const cleaned = normalizeServiceLink(link);
        if (!cleaned) return null;
        const result = { ...link };
        for (const key of Object.keys(result)) {
            if (SENSITIVE_FIELD_PATTERN.test(key)) delete result[key];
        }
        return Object.assign(result, cleaned);
    }

    return {
        SERVICE_PORT_DB, SENSITIVE_FIELD_PATTERN, SAFE_REF_SCHEMES,
        isServiceLink, normalizeServiceLink, sanitizeServiceLink, serviceIdentity,
        serviceIconFor, serviceMetaForPort, serviceConnection, serviceSummary,
        cleanCredentialRef, portOf
    };
});
