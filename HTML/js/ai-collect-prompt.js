/* ai-collect-prompt.js — 「AI 收集」提示词模板（纯函数，无 DOM 依赖）
 *
 * 用途：设置 → 数据 → 本机服务收集 → AI 收集。
 * 把生成的一整段提示词复制给任意能执行命令、能写文件的 AI（Claude Code / Codex /
 * Cursor / Cline…），由它扫描本机监听端口、识别服务、按项目格式合并进 links.json，
 * 省掉「扫描 → 勾选 → 导入」三步。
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
        '网络服务', '通信协作', '其他服务'
    ];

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

    /**
     * 生成可直接复制的收集提示词。
     * @param {object} [options]
     * @param {string[]} [options.categories] 当前 links.json 里已有的分类
     * @param {string} [options.selfPort] 导航页自身端口，提示 AI 跳过
     * @param {string} [options.version] 当前项目版本，仅用于标识
     * @returns {string}
     */
    function buildAiCollectPrompt(options) {
        const opt = options || {};
        const categories = normalizeCategories(opt.categories);
        const selfPort = String(opt.selfPort ?? '').trim();
        const version = String(opt.version ?? '').trim();

        const categoryLines = categories.length
            ? [
                '当前 links.json 里已有这些分类，**优先复用**，不要造近义词（已有「管理面板」就不要再建「控制台」）：',
                '  ' + categories.join('、')
            ].join('\n')
            : '当前 links.json 还没有自定义分类，按下方的参考分类归类。';

        const extraCategories = CATEGORY_FALLBACK.filter(name => !categories.includes(name));
        const referenceLine = extraCategories.length
            ? '参考分类（现有分类都不合适时才用）：' + extraCategories.join('、')
            : '参考分类：沿用上面已有的分类即可。';

        const selfPortLine = selfPort
            ? '当前导航页跑在端口 ' + selfPort + '，请跳过它（识别特征：根路径返回的 HTML 含 LocalNavigationPage，或页面标题与当前导航页一致）。'
            : '如果发现本项目自己的导航服务（根路径 HTML 含 LocalNavigationPage），请跳过，不要把自己收进列表。';

        return [
            '# 任务：收集本机正在运行的服务，合并进 LocalNavigationPage',
            '',
            '你是本机上的工程助手。请扫描这台电脑正在运行、且能用浏览器打开的服务，按本项目的数据格式**追加**到链接文件里。',
            '整个过程是只读盘点：不要启动、停止或重启任何服务。',
            '',
            '## 一、定位项目与目标文件',
            '',
            '- 项目根目录：包含 package.json（name 为 local-navigation-page）、HTML/ 和 scripts/serve.mjs 的文件夹，通常叫 LocalNavigationPage。',
            '- 如果当前工作区里找不到这个项目，先停下来问用户要路径，不要自己在别处新建 links.json。',
            '- 目标文件：HTML/data/links.json —— 导航页的唯一数据源，改完刷新页面就生效。',
            '- 如果导航服务是用 LNP_DATA_DIR 环境变量启动的，目标改为该目录下的 links.json；无法确认时用默认路径。',
            '- 绝对不要修改 HTML/data/links.json.default：那是公开示例文件，也不能把本机私有地址写进去。',
            '',
            '## 二、盘点监听端口（只读）',
            '',
            '按当前操作系统选择命令：',
            '',
            'Windows（Git Bash / PowerShell 均可）：',
            '  netstat -ano | findstr LISTENING',
            '  tasklist /FO CSV /NH          （用 PID 对进程名）',
            '  docker ps --format "{{.Names}}\\t{{.Ports}}"   （装了 Docker 才执行；也可试 wsl docker ps）',
            '',
            'macOS / Linux：',
            '  ss -tlnp                      （没有就用 netstat -an -p tcp 或 lsof -iTCP -sTCP:LISTEN -P -n）',
            '  ps -eo pid=,comm=',
            '  docker ps --format "{{.Names}}\\t{{.Ports}}"',
            '',
            '筛选规则：',
            '',
            '- 跳过系统端口：135、139、445、5040、5357、7680，以及 49152–65535 动态端口。',
            '- 跳过浏览器打不开的纯协议端口：22、1433、1521、3306、5432、6379、27017、1883、9092、5672、11211。',
            '- 只监听 127.0.0.1 / ::1 的服务照常收集，但只写本地地址。',
            '- ' + selfPortLine,
            '- 同一服务占多个端口时，只收主端口一条，其余端口在回报里提一句即可。',
            '',
            '## 三、确认是不是网页服务，并取页面标题',
            '',
            '对每个候选端口探测一次，超时 2 秒，避免卡住：',
            '',
            '  curl -sS -m 2 -o /dev/null -w "%{http_code} %{content_type}\\n" http://127.0.0.1:<端口>/',
            '  curl -sS -m 2 http://127.0.0.1:<端口>/ | head -c 4000',
            '',
            '- 返回 200/301/302/401/403，且 content_type 含 text/html → 视为网页服务。',
            '- 自签 HTTPS 加 -k，或先试 https://（443、8443、9443 优先 https）。',
            '- 连接失败、超时、返回 JSON 的纯 API → 跳过，除非它明确是管理界面。',
            '- 从响应中提取 <title> 作为识别线索，不要原样照抄成名称。',
            '',
            '## 四、命名与分类',
            '',
            '识别优先级：Docker 容器名 > 端口常识 > 页面标题 > 进程名 > 「服务 :端口」。',
            '',
            '- 名称用产品名：Jellyfin、Gitea、Uptime Kuma、Immich……不要写 node.exe、java.exe、python。',
            '- ' + categoryLines,
            '- ' + referenceLine,
            '- 实在无法归类才用「其他服务」，不要瞎猜。',
            '- tag：Docker 容器写 Docker；否则写进程名（去掉 .exe，最多 14 个字符）；都没有就留空字符串。',
            '- thumbnail 固定为空字符串 ""。',
            '',
            '## 五、生成地址（每条最多 3 个）',
            '',
            '- 第一项恒为 http://127.0.0.1:<端口>，label 为「本地」，priority 为 1。',
            '- 服务绑定 0.0.0.0 或局域网地址时，补一项局域网地址（ipconfig / ifconfig / ip addr 中取 10.*、192.168.*、172.16–31.*），label 为「局域网」。',
            '- 有 Tailscale（100.64.0.0/10）再补一项，label 为「Tailscale」。',
            '- 仅回环绑定的服务不要编造局域网地址。',
            '- HTTPS 端口用 https://。',
            '',
            '## 六、写入 links.json',
            '',
            '严格按下面步骤执行，任何一步失败就停下来说明原因：',
            '',
            '1. 完整读取目标文件，记住所有现有条目和最大 ID；文件不存在就先从 HTML/data/links.json.default 复制一份。',
            '2. 备份：把原文件复制为同目录 links.json.bak（覆盖旧备份）。',
            '3. 只追加：不修改、不删除、不重排、不改写任何现有条目，也不要新增 _meta 等顶层字段。',
            '4. ID 从「现有最大 ID + 1」开始逐条递增，必须是唯一正整数。',
            '5. 去重：新条目的任意地址（url 或 urls[].address）只要已出现在现有条目中，整条跳过。',
            '6. 每条记录只包含以下字段，顺序照此排列（示例里的 ID、名称、地址只是格式示意，不要照抄）。',
            '',
            '单地址：',
            '',
            '{',
            '    "ID": 12,',
            '    "name": "Uptime Kuma",',
            '    "url": "http://127.0.0.1:3001",',
            '    "category": "监控",',
            '    "tag": "Docker",',
            '    "thumbnail": ""',
            '}',
            '',
            '多地址：',
            '',
            '{',
            '    "ID": 13,',
            '    "name": "Immich",',
            '    "urls": [',
            '        { "address": "http://127.0.0.1:2283", "label": "本地", "priority": 1 },',
            '        { "address": "http://192.168.1.20:2283", "label": "局域网", "priority": 2 }',
            '    ],',
            '    "category": "媒体",',
            '    "tag": "Docker",',
            '    "thumbnail": ""',
            '}',
            '',
            '- url 与 urls 二选一，绝不同时出现。',
            '- 不要写 kind、remarks、enabled、copyValue 等可选字段。',
            '- JSON 用 4 空格缩进、UTF-8 编码、文件末尾保留一个换行。',
            '',
            '## 七、校验（必须执行）',
            '',
            '  node -e "const fs=require(\'fs\');JSON.parse(fs.readFileSync(\'HTML/data/links.json\',\'utf8\'));console.log(\'JSON OK\')"',
            '',
            '- 必须输出 JSON OK；项目有 npm run validate 就再跑一次（本地私有数据需要 LNP_ALLOW_PRIVATE_LINKS=1）。',
            '- 校验失败：从 links.json.bak 还原，修正后重写，不要留下半成品。',
            '',
            '## 八、回报格式',
            '',
            '先给一张表，只列本次**新增**的条目：',
            '',
            '| 名称 | 地址 | 分类 | 识别依据 |',
            '',
            '再单独说明跳过的端口和原因（重复 / 非 HTTP / 系统端口 / 导航页自身）。最后一句写「刷新导航页即可看到新条目」。',
            '',
            '## 硬性约束',
            '',
            '- 只读盘点：不要 docker stop/rm、不要改防火墙、不要安装依赖、不要 kill 进程。',
            '- 不要编造没有探测到的服务或地址；不确定就用「服务 :端口」+「其他服务」。',
            '- 不要输出大段原始 netstat / tasklist 结果，只给结论。',
            '- 不要执行 git 提交，不要动 HTML/data/links.json.default。',
            '',
            '—— 提示词结束（由 LocalNavigationPage' + (version ? ' v' + version : '') + ' 设置面板生成）'
        ].join('\n');
    }

    return { buildAiCollectPrompt, CATEGORY_FALLBACK };
});
