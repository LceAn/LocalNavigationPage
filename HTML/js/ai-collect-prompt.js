/* ai-collect-prompt.js — 「AI 收集」提示词模板（纯函数，无 DOM 依赖）
 *
 * 用途：设置 → 数据 → 本机服务收集 → AI 收集。
 * 提示词由当前实际环境生成：部署方式、宿主机平台、项目路径、数据文件、对外地址、
 * 导航页自身端口、已有分类全部是变量，AI 不需要自己找路径或判断 Docker / 源码。
 *
 * 收集四类入口：网页服务(site) / 端口服务(service) / AI(ai) / MCP(mcp) 与 Skills(skill)。
 * 安全：提示词明确禁止收集或写入任何密码 / 密钥 / 令牌；凭证只保存外部密码管理器引用。
 *
 * 说明：正文刻意不使用反引号（行内代码改用「」），这样整段可以安全地放进模板字符串，
 * 不必逐处转义；命令里的反斜杠按 JS 字符串规则双写（\\t）。
 * 浏览器挂 window.AiCollectPrompt；Node 侧 module.exports 供单元测试直接 require。
 */
(function (global, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (global) global.AiCollectPrompt = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    // 分类兜底：与 scripts/scan-local.mjs 的知识库分类保持同一套命名
    const CATEGORY_FALLBACK = [
        '媒体', '监控', '管理面板', '开发工具', 'AI 工具', '文件共享', '下载',
        '自动化', '智能家居', '文档知识', '阅读器', '密码管理', '版本控制',
        '网络服务', '通信协作', '数据库', '消息队列', '远程访问', '其他服务'
    ];

    const PLATFORM_NAME = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

    function normalizeCategories(list) {
        const seen = new Set();
        const result = [];
        for (const raw of Array.isArray(list) ? list : []) {
            const name = String(raw ?? '').trim();
            if (!name || seen.has(name)) continue;
            seen.add(name);
            result.push(name);
        }
        return result;
    }

    function normalizeAddresses(list) {
        return (Array.isArray(list) ? list : [])
            .filter(item => item && typeof item.address === 'string' && item.address)
            .map(item => ({
                address: item.address,
                label: item.label === 'Tailscale' ? 'Tailscale' : '局域网'
            }))
            .slice(0, 4);
    }

    // 只给当前宿主机平台的命令；平台未知时退回三平台并列（旧行为）
    function buildPortCommands(platform) {
        const windows = [
            'Windows（Git Bash / PowerShell 均可）：',
            '  netstat -ano | findstr LISTENING',
            '  tasklist /FO CSV /NH          （用 PID 对进程名）',
            '  docker ps --format "{{.Names}}\\t{{.Ports}}"   （装了 Docker 才执行；也可试 wsl docker ps）'
        ].join('\n');
        const linux = [
            'Linux：',
            '  ss -tlnp                      （没有就用 netstat -an -p tcp）',
            '  ps -eo pid=,comm=',
            '  docker ps --format "{{.Names}}\\t{{.Ports}}"'
        ].join('\n');
        const mac = [
            'macOS：',
            '  lsof -iTCP -sTCP:LISTEN -P -n',
            '  ps -eo pid=,comm=',
            '  docker ps --format "{{.Names}}\\t{{.Ports}}"'
        ].join('\n');
        if (platform === 'win32') return windows;
        if (platform === 'linux') return linux;
        if (platform === 'darwin') return mac;
        return [windows, '', linux, '', mac].join('\n');
    }

    // Skills 与 MCP 配置是文件，不是监听端口，单独给一组只读发现命令
    function buildSkillCommands(platform) {
        const windows = [
            '  where /R "%USERPROFILE%\\.claude" SKILL.md 2>nul',
            '  where /R "%USERPROFILE%\\.workbuddy" SKILL.md 2>nul',
            '  dir /s /b "%APPDATA%\\*mcp*.json" 2>nul'
        ].join('\n');
        const unix = [
            '  find ~/.claude ~/.workbuddy ~/.config -name SKILL.md -maxdepth 6 2>/dev/null | head -40',
            '  find ~/.claude ~/.workbuddy ~/.config -iname "*mcp*.json" -maxdepth 5 2>/dev/null | head -20'
        ].join('\n');
        if (platform === 'win32') return windows;
        if (platform === 'linux' || platform === 'darwin') return unix;
        return [windows, unix].join('\n');
    }

    /**
     * 生成可直接复制的收集提示词。
     * @param {object} [options]
     * @param {string[]} [options.categories] 当前导航页已有分类
     * @param {string} [options.selfPort] 导航页自身端口，提示 AI 跳过
     * @param {string} [options.version] 当前项目版本，仅用于标识
     * @param {string} [options.platform] 宿主机平台：win32 / darwin / linux
     * @param {string} [options.deployment] docker / source，缺省按 targetFile 推断
     * @param {string} [options.projectPath] 宿主机上的项目绝对路径
     * @param {string} [options.targetFile] 宿主机上的 links.json 绝对路径
     * @param {Array<{address:string,label:string}>} [options.addresses] 宿主机对外地址
     * @param {number} [options.linkCount] 当前导航页链接数量
     * @param {string} [options.hostname] 宿主机名
     * @returns {string}
     */
    function buildAiCollectPrompt(options) {
        const opt = options || {};
        const categories = normalizeCategories(opt.categories);
        const addresses = normalizeAddresses(opt.addresses);
        const selfPort = String(opt.selfPort ?? '').trim();
        const version = String(opt.version ?? '').trim();
        const platform = PLATFORM_NAME[opt.platform] ? opt.platform : '';
        const platformName = platform ? PLATFORM_NAME[platform] : '';
        const projectPath = String(opt.projectPath ?? '').trim();
        const targetFile = String(opt.targetFile ?? '').trim();
        const hostname = String(opt.hostname ?? '').trim();
        const linkCount = Number.isFinite(opt.linkCount) ? opt.linkCount : null;
        const deployment = opt.deployment === 'docker' ? 'docker' : (opt.deployment === 'source' ? 'source' : (targetFile ? '' : ''));
        const apiBaseInput = (() => {
            const list = [];
            if (Array.isArray(opt.apiBases)) list.push(...opt.apiBases);
            if (opt.apiBase) list.push(opt.apiBase);
            const seen = new Set();
            return list
                .map(url => String(url || '').trim().replace(/\/+$/, ''))
                .filter(url => (url && !seen.has(url) ? (seen.add(url), true) : false))
                .slice(0, 4);
        })();
        const apiToken = String(opt.apiToken ?? '').trim();
        const apiBase = apiBaseInput[0] || '';
        // 有 API 地址与令牌时默认走 API：AI 不需要文件权限，也能在别的电脑上回传
        const useApi = opt.mode !== 'file' && Boolean(apiBase && apiToken);

        const categoryLines = categories.length
            ? [
                '当前导航页里已有这些分类，**优先复用**，不要造近义词（已有「管理面板」就不要再建「控制台」）：',
                '  ' + categories.join('、')
            ].join('\n')
            : '当前导航页还没有自定义分类，按下方的参考分类归类。';

        const extraCategories = CATEGORY_FALLBACK.filter(name => !categories.includes(name));
        const referenceLine = extraCategories.length
            ? '参考分类（现有分类都不合适时才用）：' + extraCategories.join('、')
            : '参考分类：沿用上面已有的分类即可。';

        // 环境块：能确定的全部写死，AI 不用再问、不用再找。
        // 措辞刻意区分「导航页所在机器」与「你运行命令的机器」——前者只用于写入和判断是否同一台，
        // 绝不能写成「宿主机」，否则 AI 会去连接导航服务器扫描。
        const environmentLines = ['## 一、导航页给的信息（用于判断，不是扫描目标）', ''];
        environmentLines.push(platformName
            ? '- 导航页所在机器：' + platformName + (hostname ? '（' + hostname + '）' : '') + '。这只是告诉你导航页跑在哪，不是让你连过去。'
            : '- 导航页所在机器：平台未探测到。按你本机的实际平台执行命令，不要猜。');
        if (projectPath && !useApi) environmentLines.push('- 导航页项目目录（只有你确认与导航页是同一台机器时才参考）：' + projectPath);
        if (useApi) {
            environmentLines.push('- 结果写入地址（**只用于最后一步 POST**，不要用它扫描、探测或登录）' + (deployment === 'docker'
                ? '；部署方式：Docker 实例'
                : '；部署方式：源码实例'));
            apiBaseInput.forEach((url, index) => environmentLines.push('  ' + (index + 1) + '. ' + url));
            environmentLines.push('- 写入方式：HTTP API 远端写入，不需要访问服务器上的任何文件');
            environmentLines.push('- 鉴权令牌：' + apiToken);
            if (linkCount !== null) environmentLines.push('- 导航页当前 ' + linkCount + ' 条链接。');
        } else if (targetFile) {
            environmentLines.push('- 部署方式：' + (
                deployment === 'docker'
                    ? 'Docker 容器（数据目录挂载在宿主机，导航页在 ' + (selfPort || '默认端口') + '）'
                    : '源码直接运行'
            ));
            environmentLines.push('- 目标文件：' + targetFile +
                (linkCount === null ? '' : '（导航页当前 ' + linkCount + ' 条链接）'));
            if (deployment === 'docker') {
                environmentLines.push('- 注意：目标文件在项目目录之外，这是 Docker 实例的正常数据目录，不要改写到 HTML/data。');
            } else {
                environmentLines.push('- 不要写 HTML/data/links.json.default（公开示例），也不要新建别的 links.json。');
            }
        } else {
            environmentLines.push('- 目标文件：按下面的优先级自行确定一次，确认后不要再找。');
        }
        if (addresses.length) {
            environmentLines.push('- 导航页所在机器的对外地址（只有你与它同一台时才直接用；否则用你本机查到的地址）：' +
                addresses.map(item => item.label + ' ' + item.address).join('、'));
        }
        environmentLines.push('- device 字段填**你运行命令的这台机器**的主机名（执行 hostname 获取）。只有确认与导航页是同一台时，才用上面的「' + (hostname || '导航页主机名') + '」。');
        if (selfPort) environmentLines.push('- 导航页自身端口：' + selfPort + '，如果你就在这台机器上，跳过它，不要把导航页收进列表。');
        environmentLines.push('');

        const apiWriteSection = [
            '## 六、通过 API 写入（不要碰任何本地文件）',
            '',
            '只调用下面这一个端点写入；不要用它做端口扫描，也不要 GET 其它接口来「确认服务」。',
            '',
            '端点：POST ' + apiBase + '/api/links/import',
            '鉴权：Authorization: Bearer ' + apiToken,
            '',
            '把本次新增的服务写成 payload.json（UTF-8），四类入口可以混在同一个 links 数组里：',
            '',
            '{',
            '    "links": [',
            '        { "name": "Uptime Kuma", "kind": "site", "url": "http://127.0.0.1:3001",',
            '          "category": "监控", "tag": "Docker", "description": "服务可用性监控与告警",',
            '          "device": "' + (hostname || '当前主机名') + '", "thumbnail": "" },',
            '        { "name": "MySQL", "kind": "service", "port": 3306, "protocol": "tcp",',
            '          "service": "mysql", "listen": "0.0.0.0", "category": "数据库",',
            '          "description": "主数据库", "device": "' + (hostname || '当前主机名') + '" },',
            '        { "name": "Ollama", "kind": "ai", "url": "http://127.0.0.1:11434",',
            '          "category": "AI 工具", "description": "本地大模型运行时",',
            '          "device": "' + (hostname || '当前主机名') + '", "thumbnail": "" },',
            '        { "name": "文件系统 MCP", "kind": "mcp", "url": "http://127.0.0.1:8090/mcp",',
            '          "category": "开发工具", "description": "本地文件读写 MCP 服务",',
            '          "device": "' + (hostname || '当前主机名') + '", "thumbnail": "" },',
            '        { "name": "代码审查技能", "kind": "skill", "copyValue": "/绝对路径/SKILL.md",',
            '          "category": "开发工具", "description": "代码审查技能说明",',
            '          "device": "' + (hostname || '当前主机名') + '" }',
            '    ]',
            '}',
            '',
            '字段规则：',
            '- site / ai / mcp 用 url 或 urls（多地址时 urls: [{address,label,priority}]，与 url 二选一）。',
            '- service 必须有整数 port（1–65535），可带 protocol(tcp/udp)、service(如 mysql/ssh/redis)、listen(绑定地址)、processName、category、description。',
            '- skill 用 copyValue 存 SKILL.md 的绝对路径，不需要 url。',
            '- 每条都要写 kind 与 device；不要写 ID（服务端自动分配），不要写 enabled。',
            '- **绝不收集、绝不写入任何密码 / 密钥 / 令牌 / API Key**：不要出现 password、secret、token、apiKey 等字段。',
            '  如需记录凭证位置，只写 credentialRef（1Password / Bitwarden 深链，如 onepassword://…）与 credentialHint（非敏感提示，如「账号 root」）。',
            '- 不确定的条目不要放进去，宁可少收也不要编造。',
            '',
            '执行导入：',
            '',
            '  curl -sS -X POST "' + apiBase + '/api/links/import" -H "Authorization: Bearer ' + apiToken + '" -H "Content-Type: application/json" --data-binary @payload.json',
            '',
            '- 如果第一个地址连不上，换环境块里列出的其他地址，不要因为一个地址不通就放弃写入。',
            '- 返回 {"added":N,"skippedDuplicates":M,"invalid":[...]}：',
            '- added 是真正写入的条数；网页类按地址去重、端口服务按「主机 + 协议 + 端口」去重；',
            '- invalid 里的条目字段不合法，修正后只重发这些；重复执行不会产生重复条目。'
        ].join('\n');

        const targetSection = useApi ? apiWriteSection : targetFile
            ? [
                '## 六、写入目标文件',
                '',
                '1. 直接写 ' + targetFile + '，这是唯一写入位置。',
                '2. 完整读取它，记住所有现有条目和最大 ID；文件不存在就先从 HTML/data/links.json.default 复制一份。',
                '3. 备份：把原文件复制为同目录 links.json.bak（覆盖旧备份）。',
                '4. 只追加：不修改、不删除、不重排、不改写任何现有条目，也不要新增 _meta 等顶层字段。',
                '5. ID 从「现有最大 ID + 1」开始逐条递增，必须是唯一正整数。',
                '6. 去重：网页类新条目的任意地址（url 或 urls[].address）只要已出现在现有条目中，整条跳过；端口服务按 device + protocol + port 去重。',
                '7. 四类入口字段（顺序照此排列，示例只是格式示意，不要照抄）：',
                '',
                '网页服务：',
                '{ "ID": 12, "name": "Uptime Kuma", "kind": "site", "url": "http://127.0.0.1:3001", "category": "监控", "tag": "Docker", "description": "服务可用性监控与告警", "device": "' + (hostname || '当前主机名') + '", "thumbnail": "" }',
                '',
                '端口服务（没有网页地址，端口就是标识）：',
                '{ "ID": 13, "name": "MySQL", "kind": "service", "port": 3306, "protocol": "tcp", "service": "mysql", "listen": "0.0.0.0", "category": "数据库", "description": "主数据库", "device": "' + (hostname || '当前主机名') + '" }',
                '',
                'AI / MCP / Skills：把 kind 换成 ai / mcp / skill；skill 用 copyValue 存 SKILL.md 绝对路径，其余用 url 或 urls。',
                '',
                '- url 与 urls 二选一，绝不同时出现；端口服务不写 url。',
                '- **绝不写入任何密码 / 密钥 / 令牌 / API Key**；凭证只写 credentialRef（密码管理器深链）与 credentialHint（非敏感提示）。',
                '- 不要写 enabled；JSON 用 4 空格缩进、UTF-8 编码、文件末尾保留一个换行。'
            ].join('\n')
            : [
                '## 六、写入目标文件',
                '',
                '目标文件按优先级确定一次，之后不要再换：',
                '',
                '1. 项目根目录 .env 里若有 LNP_DATA_PATH=<目录>（本机 Docker 实例的数据目录），写 <目录>/links.json；',
                '2. 否则若导航服务用 LNP_DATA_DIR 启动，写 $LNP_DATA_DIR/links.json；',
                '3. 都没有才是 HTML/data/links.json。',
                '',
                '写入规则：先读原文件并备份 links.json.bak；只追加，不改不删不重排，不加 _meta；',
                'ID 从现有最大值 +1 递增；网页类按任意地址去重、端口服务按 device + protocol + port 去重；',
                'url 与 urls 二选一；四类入口都要写 kind 与 device，不写 enabled；',
                '**绝不写入任何密码 / 密钥 / 令牌 / API Key**；4 空格缩进、UTF-8、末尾换行。'
            ].join('\n');

        const addressSection = addresses.length
            ? [
                '## 五、生成地址（网页 / AI / MCP 类，每条最多 3 个）',
                '',
                '- 第一项恒为 http://127.0.0.1:<端口>，label 为「本地」，priority 为 1。',
                '- 下面是导航页主机**已筛选**的地址（虚拟网卡与容器网桥已排除，局域网在前）：',
                ...addresses.map((item, index) => '  ' + (index + 1) + '. ' + item.label + '：http://' + item.address + ':<端口>，label「' + item.label + '」'),
                '- 追加规则：**最多再加 2 条**（保证每条链接不超过 3 个地址）——先取第一条局域网，需要时再补 Tailscale；**不要为每个网卡各写一条线路**。',
                '- 只有确认与导航页是同一台机器时才用上面的地址；如果你在另一台机器，改用你本机**一条**主用局域网地址（默认路由所在网卡）+ Tailscale，不要把 ipconfig / ifconfig 的所有网卡都列上。',
                '- **0.0.0.0 / :: / [::] 只是监听地址，不是可访问地址，绝不能写进 url**；监听 0.0.0.0 的服务，url 写 127.0.0.1（本地）+ 本机局域网 IP，listen 字段才写绑定地址。',
                '- 仅回环绑定的服务只保留本地地址，不要编造局域网地址。',
                '- HTTPS 端口用 https://；同一服务多端口只收主端口一条。',
                '- 端口服务（service）与 Skills 不写地址：前者靠 port + device 标识，后者靠 copyValue。'
            ].join('\n')
            : [
                '## 五、生成地址（网页 / AI / MCP 类，每条最多 3 个）',
                '',
                '- 第一项恒为 http://127.0.0.1:<端口>，label 为「本地」，priority 为 1。',
                '- 服务绑定 0.0.0.0 或局域网地址时，用 ipconfig / ifconfig / ip addr 查局域网地址（10.*、192.168.*、172.16–31.*），label 为「局域网」。',
                '- 多网卡（有线 / Wi-Fi / Docker / WSL / VMware / Hyper-V）只取**一条**主用局域网地址（默认路由所在网卡），不要把每块网卡都写成一条线路，也不要写 172.x 里明显是虚拟网桥的地址。',
                '- 有 Tailscale（100.64.0.0/10）再补一项，label 为「Tailscale」；同一服务最多 3 条地址（本地 + 局域网 + Tailscale）。',
                '- **0.0.0.0 / :: / [::] 只是监听地址，不是可访问地址，绝不能写进 url**；监听 0.0.0.0 的服务，url 写 127.0.0.1（本地）+ 本机局域网 IP，listen 字段才写绑定地址。',
                '- 仅回环绑定的服务不要编造局域网地址。',
                '- HTTPS 端口用 https://；同一服务多端口只收主端口一条。',
                '- 端口服务（service）与 Skills 不写地址：前者靠 port + device 标识，后者靠 copyValue。'
            ].join('\n');

        const verifyPath = targetFile || 'HTML/data/links.json';
        const verifySection = useApi
            ? [
                '## 七、确认结果',
                '',
                '- HTTP 200 且 added > 0 → 成功；',
                '- 401 → 令牌不对，停下来向用户确认，不要换其他令牌重试；',
                '- 400 → 看返回的 invalid，修正这些条目后只重发它们；',
                '- added=0 且 skippedDuplicates>0 → 全部已存在，不需要重试；',
                '- 不要为了"确认"再重复导入一次。'
            ]
            : [
                '## 七、校验（必须执行）',
                '',
                '  node -e "const fs=require(\'fs\');JSON.parse(fs.readFileSync(\'' + verifyPath + '\',\'utf8\'));console.log(\'JSON OK\')"',
                '',
                '- 必须输出 JSON OK；项目有 npm run validate 就再跑一次（本地私有数据需要 LNP_ALLOW_PRIVATE_LINKS=1）。',
                '- 校验失败：从 links.json.bak 还原，修正后重写，不要留下半成品。'
            ];

        return [
            '# 任务：盘点「你当前运行所在的这台电脑」上的服务，写入 LocalNavigationPage',
            '',
            '## 零、先读：边界（读错这一段会做错整件事）',
            '',
            '1. **盘点对象是你执行命令的这台机器**（下称「本机」），不是导航页服务器，也不是任何远程主机。',
            '2. 文中的导航页地址**只用于最后一步 POST 写入结果**：不要对它做端口扫描、curl 探测、登录、目录枚举；不要 SSH / RDP / WinRM 过去；不要读写那台机器上的文件——除非你就运行在它上面。',
            '3. 动手前先执行一次 hostname，对比环境块里的导航页主机名：相同 → 你就是那台机器，环境块里的路径可直接参考；不同 → 环境块的平台 / 路径 / 主机名都不适用于你，按本机实际情况来，device 填本机主机名。',
            '4. 全程只读：不要启动、停止、重启任何服务，也不要读取任何密码文件的内容。',
            '',
            ...environmentLines,
            '## 二、盘点本机监听端口与本地配置（只读）',
            '',
            '先确认本机平台，只执行对应平台的命令（环境块给的平台若与本机不符，以本机为准；Linux 用 ss，macOS 用 lsof）：',
            '',
            buildPortCommands(platform),
            '',
            '另外找一下本机 Skills 与 MCP 配置（只读文件路径，不要打印文件内容；路径不存在就跳过，不要全盘搜索）：',
            '',
            buildSkillCommands(platform),
            '',
            '筛选规则：',
            '',
            '- 跳过系统端口：135、139、445、5040、5357、7680，以及 49152–65535 动态端口。',
            '- **纯协议端口不要跳过**：22(SSH)、3306(MySQL)、5432(PostgreSQL)、6379(Redis)、27017(MongoDB)、1883(MQTT)、9092(Kafka) 等要作为「端口服务」收集。',
            '- 只监听 127.0.0.1 / ::1 的服务照常收集，但只写本地地址。',
            '- 同一服务占多个端口时，网页服务只收主端口一条；协议端口各自单独成一条端口服务。',
            '',
            '## 三、判定服务类型',
            '',
            '对每个候选端口探测一次，超时 2 秒，避免卡住：',
            '',
            '  curl -sS -m 2 -o /dev/null -w "%{http_code} %{content_type}\\n" http://127.0.0.1:<端口>/',
            '  curl -sS -m 2 http://127.0.0.1:<端口>/ | head -c 4000',
            '',
            '- 返回 200/301/302/401/403 且 content_type 含 text/html → kind "site"；从响应提取 <title> 作为识别线索。',
            '- 探测 http://127.0.0.1:<端口>/api/tags 或 /v1/models 返回模型列表 → kind "ai"。',
            '- 探测 /mcp、/sse、/api/mcp 返回 JSON / event-stream → kind "mcp"。',
            '- 非 HTTP 的纯协议端口（连接被拒、返回非 HTML、或按端口常识可知）→ kind "service"，用端口与进程名判断服务类型。',
            '- 自签 HTTPS 加 -k，或先试 https://（443、8443、9443 优先 https）。',
            '- 发现的 SKILL.md → kind "skill"，copyValue 写它的绝对路径。',
            '',
            '## 四、命名与分类',
            '',
            '识别优先级：Docker 容器名 > 端口常识 > 页面标题 > 进程名 > 「服务 :端口」。',
            '',
            '- 名称用产品名：Jellyfin、Gitea、Uptime Kuma、MySQL、Redis……不要写 node.exe、java.exe、python。',
            '- ' + categoryLines,
            '- ' + referenceLine,
            '- 端口服务优先用「数据库 / 消息队列 / 远程访问 / 文件共享」等分类；实在无法归类才用「其他服务」。',
            '- tag：Docker 容器写 Docker；否则写进程名（去掉 .exe，最多 14 个字符）；都没有就留空字符串。',
            '- description：一句话说明用途（40 字以内）；不确定就按服务名写通用描述，不要编造功能。',
            '- device：填**本机** hostname 的输出，不要留空，也不要用容器名。服务端会按它登记主机；只有确认与导航页是同一台时才用环境块里的主机名。',
            '- thumbnail 固定为空字符串 ""。',
            '',
            addressSection,
            '',
            targetSection,
            '',
            ...verifySection,
            '',
            '## 八、回报格式',
            '',
            '先给一张表，只列本次**新增**的条目：',
            '',
            '| 名称 | 类型 | 地址 / 端口 | 分类 | 识别依据 |',
            '',
            '再单独说明跳过的端口和原因（重复 / 系统端口 / 导航页自身）。最后一句写「刷新导航页即可看到新条目」。',
            '',
            '## 硬性约束',
            '',
            '- 只读盘点：不要 docker stop/rm、不要改防火墙、不要安装依赖、不要 kill 进程。',
            '- **不要收集或写入任何密码、密钥、令牌、API Key、连接串里的凭据**；也不要读取密码管理器数据库内容。',
            '  凭证位置只记录为 1Password / Bitwarden 深链（credentialRef）与非敏感提示（credentialHint）。',
            '- 不要编造没有探测到的服务或地址；不确定就用「服务 :端口」+「其他服务」。',
            '- 不要输出大段原始 netstat / tasklist 结果，只给结论。',
            '- 不要执行 git 提交，不要动 HTML/data/links.json.default。',
            '- **不要连接导航服务器做扫描、登录或远程操作**：盘点只在你运行命令的这台机器上进行；导航页地址只用于写入结果。',
            '- 目标文件无法写入时，停下来向用户申请该路径的写权限，不要改写到别的位置。',
            '',
            '—— 提示词结束（由 LocalNavigationPage' + (version ? ' v' + version : '') + ' 设置面板生成）'
        ].join('\n');
    }

    return { buildAiCollectPrompt, CATEGORY_FALLBACK };
});
