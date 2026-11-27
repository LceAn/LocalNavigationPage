// scripts/test/scan-pipeline.test.mjs — 扫描主流程回归测试
// 覆盖：Docker 服务不再丢失、按容器 / 进程合并多端口、主端口选择、协议端口进备注、
//       系统进程过滤、--merge 不覆盖损坏数据、深度探测的结果与超时、各平台端口解析
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
    scanLocalServices, identify, isSystemService, groupServices, pickPrimaryPort, parseDockerPs,
    parseUnixPortLines, parseWindowsNetstat, readLinksDocument, mergeLinks, pickLanAddresses,
    probeAiModels
} from '../scan-local.mjs';

// groupServices 的输入：一个已识别的端口
function member(port, extra = {}) {
    return {
        port,
        pid: extra.pid ?? 0,
        addrs: new Set(['0.0.0.0']),
        probe: extra.probe || null,
        processName: extra.processName || '',
        containerName: extra.containerName || '',
        containerPort: extra.containerPort || 0,
        name: extra.name || `服务 :${port}`,
        category: extra.category || 'Web 服务',
        source: extra.source || 'unknown',
        tag: extra.tag || '',
        urls: [{ address: `http://127.0.0.1:${port}`, label: '本地', priority: 1 }],
        ai: extra.ai || null,
        mcp: extra.mcp || null
    };
}

// ---------- 服务合并 ----------
test('groupServices: 没有分组键的服务原样保留，分组只合并不丢服务', () => {
    const result = groupServices([member(8080), member(3001, { containerName: 'kuma', source: 'docker' })]);
    assert.deepEqual(result.map(s => s.port).sort((a, b) => a - b), [3001, 8080]);
    assert.deepEqual(result[0].ports, [8080]);
});

test('groupServices: 同一容器的多个端口合成一条，主端口选网页入口，SSH 端口进备注', () => {
    const [gitea] = groupServices([
        member(2222, { containerName: 'gitea', containerPort: 22, name: 'Gitea', source: 'docker', tag: 'Docker' }),
        member(3000, { containerName: 'gitea', containerPort: 3000, name: 'Gitea', source: 'docker', tag: 'Docker' })
    ]);
    assert.equal(gitea.port, 3000);
    assert.deepEqual(gitea.ports, [2222, 3000]);
    assert.deepEqual(gitea.urls.map(url => url.address), ['http://127.0.0.1:3000']);
    assert.equal(gitea.remarks, '其他端口：2222');
    assert.equal(gitea.containerName, 'gitea');
});

test('groupServices: 其余网页端口接在主端口线路后面，https 端口按端口判定协议', () => {
    const [dify] = groupServices([
        member(8443, { containerName: 'dify_nginx', containerPort: 443, name: 'Dify Nginx', source: 'docker', tag: 'Docker' }),
        member(5001, { containerName: 'dify_nginx', containerPort: 80, name: 'Dify Nginx', source: 'docker', tag: 'Docker' })
    ]);
    assert.equal(dify.port, 5001);
    assert.deepEqual(dify.urls, [
        { address: 'http://127.0.0.1:5001', label: '本地', priority: 1 },
        { address: 'https://127.0.0.1:8443', label: '端口 8443', priority: 2 }
    ]);
    assert.equal(dify.remarks, '');
});

test('groupServices: 同一进程的多个端口合并；代理类进程下的端口不合并', () => {
    const result = groupServices([
        member(12334, { pid: 100, processName: 'XTerminal.exe', name: 'XTerminal :12334', source: 'process' }),
        member(12335, { pid: 100, processName: 'XTerminal.exe', name: 'XTerminal :12335', source: 'process' }),
        member(7000, { pid: 200, processName: 'wslrelay.exe' }),
        member(7001, { pid: 200, processName: 'wslrelay.exe' })
    ]);
    assert.deepEqual(result.map(s => s.port), [12334, 7000, 7001]);
    assert.deepEqual(result[0].ports, [12334, 12335]);
    assert.deepEqual(result[0].urls.map(url => url.address), ['http://127.0.0.1:12334', 'http://127.0.0.1:12335']);
});

test('groupServices: 深度探测结果并入分类、标签与备注', () => {
    const [svc] = groupServices([member(11434, {
        name: 'Ollama', category: 'AI 工具', tag: 'node',
        ai: { type: 'ollama', models: ['a', 'b', 'c', 'd', 'e', 'f'] }, mcp: { path: '/mcp' }
    })]);
    assert.equal(svc.category, 'AI 工具');
    assert.equal(svc.tag, 'node,AI,MCP');
    assert.equal(svc.remarks, 'AI 模型（Ollama）：a、b、c、d 等 6 个；MCP 端点：/mcp');
});

test('pickPrimaryPort: 知名网页端口优先于协议端口，调试端口不抢主端口', () => {
    assert.equal(pickPrimaryPort([member(6881), member(8081)]).port, 8081);
    assert.equal(pickPrimaryPort([member(5005), member(8088)]).port, 8088);
    assert.equal(pickPrimaryPort([member(9443), member(9000)]).port, 9000);
    // 探测有应答的端口最优先，哪怕它更大
    assert.equal(pickPrimaryPort([member(8088), member(9999, { probe: { title: 'x' } })]).port, 9999);
});

// ---------- Docker / 端口输出解析 ----------
test('parseDockerPs: 没有发布端口的容器不会让后面的行错位；udp 不算；行列数对不上返回 null', () => {
    const map = parseDockerPs(
        'gitea\nlonely\nkuma\n',
        '0.0.0.0:3000->3000/tcp, 0.0.0.0:53->53/udp\n\n0.0.0.0:3001->3001/tcp\n'
    );
    assert.deepEqual([...map.keys()].sort(), [3000, 3001]);
    assert.equal(map.get(3000).name, 'gitea');
    assert.equal(map.get(3001).name, 'kuma'); // 旧实现在这里会整体返回空
    assert.deepEqual(map.get(3000), { name: 'gitea', host: '0.0.0.0', containerPort: 3000 });

    const trailing = parseDockerPs('web\nquiet\n', '0.0.0.0:80->80/tcp\n\n');
    assert.deepEqual([...trailing.keys()], [80]);
    assert.equal(trailing.get(80).containerPort, 80);

    assert.equal(parseDockerPs('a\nb\n', '0.0.0.0:1->1/tcp\n'), null, '行列数对不上不能猜');
    assert.equal(parseDockerPs('', ''), null);

    const ssh = parseDockerPs('gitea\n', '0.0.0.0:2222->22/tcp\n');
    assert.equal(ssh.get(2222).containerPort, 22);
    assert.equal(parseDockerPs('c\n', '127.0.0.1:8080-8081->90-91/tcp\n').get(8081).containerPort, 91);
});

test('parseUnixPortLines: ss / lsof / BSD netstat / Linux netstat 四种格式都能采到端口', () => {
    assert.deepEqual(
        parseUnixPortLines([
            'LISTEN 0      4096         0.0.0.0:3000       0.0.0.0:*    users:(("docker-proxy",pid=4100,fd=4))',
            'LISTEN 0      128                [::]:8080              [::]:*    users:(("node",pid=512,fd=20))'
        ].join('\n')),
        [{ port: 3000, pid: 4100, addr: '0.0.0.0' }, { port: 8080, pid: 512, addr: '[::]' }]
    );
    assert.deepEqual(
        parseUnixPortLines('node      1234   me    6u  IPv4 0xabc      0t0  TCP 127.0.0.1:8080 (LISTEN)'),
        [{ port: 8080, pid: 1234, addr: '127.0.0.1' }]
    );
    assert.deepEqual(
        parseUnixPortLines([
            'tcp4       0      0  127.0.0.1.8811         *.*                    LISTEN      131072 131072   4242      0',
            'tcp6       0      0  *.43280               *.*                    LISTEN      131072 131072    777      0'
        ].join('\n')),
        [{ port: 8811, pid: 4242, addr: '127.0.0.1' }, { port: 43280, pid: 777, addr: '*' }]
    );
    assert.deepEqual(
        parseUnixPortLines('tcp        0      0 0.0.0.0:8080            0.0.0.0:*               LISTEN      1234/python'),
        [{ port: 8080, pid: 1234, addr: '0.0.0.0' }]
    );
    // 系统端口与动态端口段不采
    assert.deepEqual(parseUnixPortLines('LISTEN 0 128 0.0.0.0:135 0.0.0.0:* users:(("svchost",pid=1,fd=1))\nLISTEN 0 128 127.0.0.1:52000 0.0.0.0:*'), []);
});

test('parseWindowsNetstat: IPv4 / IPv6 / 回环绑定都采，系统端口与非监听状态忽略', () => {
    assert.deepEqual(
        parseWindowsNetstat([
            '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       1234',
            '  TCP    [::]:8080              [::]:0                 LISTENING       1234',
            '  TCP    127.0.0.1:5433         0.0.0.0:0              LISTENING       4321',
            '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1',
            '  TCP    192.168.2.10:50999     1.2.3.4:443            ESTABLISHED     1'
        ].join('\r\n')),
        [{ port: 8080, pid: 1234, addr: '0.0.0.0' }, { port: 8080, pid: 1234, addr: '[::]' }, { port: 5433, pid: 4321, addr: '127.0.0.1' }]
    );
});

// ---------- 识别与过滤 ----------
test('identify: 进程名没命中分类时继续看端口段，而不是直接归入「其他服务」', () => {
    // Windows 上几乎每个端口都有进程名；旧实现在这里返回「其他服务」，深度探测就再也轮不到它
    assert.deepEqual(identify({ port: 8899, processName: 'node.exe' }, new Map(), null), { name: 'Node :8899', category: 'Web 服务', source: 'range' });
    assert.deepEqual(identify({ port: 8899, processName: '' }, new Map(), null), { name: '服务 :8899', category: 'Web 服务', source: 'range' });
    assert.equal(identify({ port: 12345, processName: 'nginx.exe' }, new Map(), null).category, '管理面板');
});

test('identify: 端口库名本身是二选一时，用页面标题定下来', () => {
    assert.deepEqual(identify({ port: 3001, processName: '' }, new Map(), { title: 'Grafana' }), { name: 'Grafana', category: '监控', source: 'http-title' });
    assert.equal(identify({ port: 3001, processName: '' }, new Map(), null).name, 'Gitea / Uptime Kuma');
    // 库名明确时不让标题覆盖
    assert.equal(identify({ port: 8096, processName: '' }, new Map(), { title: 'Grafana' }).name, 'Jellyfin');
});

test('isSystemService: 系统组件与后台常驻进程按进程名过滤，普通服务进程保留', () => {
    for (const name of ['svchost.exe', 'OneDrive.Sync.Service.exe', 'ToDesk.exe', 'tailscaled', 'wpscloudsvr.exe', 'systemd-resolved']) {
        assert.equal(isSystemService(2225, name), true, name);
    }
    for (const [port, name] of [[8080, 'node.exe'], [8080, ''], [3000, 'python'], [9091, 'transmission']]) {
        assert.equal(isSystemService(port, name), false, name);
    }
    // 动态端口段（49152–65535）整体不扫
    assert.equal(isSystemService(51413, 'transmission'), true);
});

test('pickLanAddresses: VirtualBox 虚拟网段的地址不占局域网名额', () => {
    const ifaces = {
        '以太网': [{ family: 'IPv4', address: '192.168.56.1', internal: false }],
        'WLAN': [{ family: 'IPv4', address: '10.0.0.142', internal: false }],
        'Tailscale': [{ family: 'IPv4', address: '100.119.168.108', internal: false }]
    };
    assert.deepEqual(pickLanAddresses(ifaces).map(a => a.address), ['10.0.0.142', '100.119.168.108']);
});

// ---------- 扫描主流程（注入假的系统命令输出） ----------
function fakeShell(world) {
    const win32 = process.platform === 'win32';
    return command => {
        if (command.startsWith('netstat')) return win32 ? world.netstat : '';
        if (command.startsWith('tasklist')) return world.tasklist;
        if (command.startsWith('ss ')) return world.ss;
        if (command.startsWith('ps ')) return world.ps;
        if (command.startsWith('docker ps')) return command.includes('Names') ? world.dockerNames : world.dockerPorts;
        return '';
    };
}

function makeWorld(extra = []) {
    // [端口, PID]
    const listeners = [[3000, 4100], [2222, 4100], [8081, 4100], [6881, 4100], [9001, 4100], [9002, 4100], [5433, 4300], [2225, 500], [9000, 4400], ...extra];
    return {
        netstat: listeners.map(([port, pid]) => `  TCP    0.0.0.0:${String(port).padEnd(14)}0.0.0.0:0              LISTENING       ${pid}`).join('\r\n'),
        ss: listeners.map(([port, pid]) => `LISTEN 0      4096         0.0.0.0:${port}       0.0.0.0:*    users:(("proxy",pid=${pid},fd=4))`).join('\n'),
        tasklist: '"com.docker.backend.exe","4100","Services","0"\n"postgres.exe","4300","Services","0"\n"svchost.exe","500","Services","0"\n"wslrelay.exe","4400","Services","0"\n"python.exe","4500","Services","0"\n',
        ps: '4100 com.docker.backend\n4300 postgres\n500 svchost\n4400 wslrelay\n4500 python\n',
        dockerNames: 'gitea\nqbittorrent\nminio\n',
        dockerPorts: '0.0.0.0:2222->22/tcp, 0.0.0.0:3000->3000/tcp\n0.0.0.0:8081->8080/tcp, 0.0.0.0:6881->6881/tcp\n0.0.0.0:9001->9001/tcp, 0.0.0.0:9002->9002/tcp\n'
    };
}

test('scanLocalServices: Docker 服务出现在结果里，多端口合并，系统进程被过滤', async () => {
    const { services, dedupCount } = await scanLocalServices({ shell: fakeShell(makeWorld()), localOnly: true });
    const byName = Object.fromEntries(services.map(s => [s.name, s]));

    // 回归：旧实现的 groupServices 拿不到容器名，返回空数组，所有 Docker 服务被整体丢弃
    assert.ok(byName.Gitea, 'Docker 服务必须出现在结果里');
    assert.equal(byName.Gitea.port, 3000);
    assert.equal(byName.Gitea.source, 'docker');
    assert.equal(byName.Gitea.tag, 'Docker');
    assert.equal(byName.Gitea.remarks, '其他端口：2222');
    assert.ok(byName.Qbittorrent && byName.Qbittorrent.port === 8081);
    assert.equal(byName.Qbittorrent.remarks, '其他端口：6881');
    assert.ok(byName.Minio, 'minio 容器');
    assert.equal(byName.Postgres.port, 5433);
    assert.ok(!services.some(s => s.port === 2225), 'svchost 的端口应被过滤');
    assert.equal(dedupCount, 3, 'gitea / qbittorrent / minio 各合并了一次');

    // 系统进程过滤不能波及 Docker 端口（宿主机上它们归属 com.docker.backend）
    assert.ok(services.filter(s => s.source === 'docker').length >= 3);

    // 结果按分类、端口排序，可直接输出
    assert.deepEqual(services.map(s => `${s.category}:${s.port}`), [...services].sort((a, b) =>
        a.category.localeCompare(b.category, 'zh-CN') || a.port - b.port).map(s => `${s.category}:${s.port}`));
});

test('scanLocalServices: keepSystem 保留系统进程；exclude / limit 生效', async () => {
    const base = { shell: fakeShell(makeWorld()), localOnly: true };
    const kept = await scanLocalServices({ ...base, keepSystem: true });
    assert.ok(kept.services.some(s => s.port === 2225));

    const excluded = await scanLocalServices({ ...base, exclude: [3000, 2222, 5433] });
    assert.ok(!excluded.services.some(s => s.ports.includes(3000) || s.ports.includes(5433)));

    const limited = await scanLocalServices({ ...base, limit: 2 });
    assert.equal(limited.services.length, 2);
    // limit 缺省、0、负数、NaN 都表示不限制
    for (const limit of [undefined, 0, -1, NaN]) {
        assert.ok((await scanLocalServices({ ...base, limit })).services.length > 2, `limit=${limit}`);
    }
});

// 低位随机端口：49152 以上会被 isSystemPort 按设计当成动态端口过滤
async function listenOnLowPort(handler) {
    for (let attempt = 0; attempt < 12; attempt++) {
        const candidate = 21000 + Math.floor(Math.random() * 8000);
        const server = createServer(handler);
        const ok = await new Promise(resolve => {
            server.once('error', () => resolve(false));
            server.listen(candidate, '127.0.0.1', () => resolve(true));
        });
        if (ok) return server;
    }
    throw new Error('未能分配测试端口');
}

test('scanLocalServices --deep: 本地起的 OpenAI 兼容服务能被探到，结果进标签与备注', async () => {
    const server = await listenOnLowPort((req, res) => {
        if (req.url === '/v1/models') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ data: [{ id: 'qwen2.5:7b' }, { id: 'llama3.1:8b' }] }));
            return;
        }
        res.writeHead(404);
        res.end();
    });
    try {
        const port = server.address().port;
        const { services } = await scanLocalServices({ shell: fakeShell(makeWorld([[port, 4500]])), deep: true, localOnly: true });
        const ai = services.find(s => s.ports.includes(port));
        // 回归：旧实现只探测「AI 工具 / 管理面板 / Web 服务 / 开发工具」四类，而这个端口带进程名
        // （python.exe）又不在知识库里，识别结果是「其他服务」，本地起的 vLLM 之类永远探不到
        assert.ok(ai, '该端口应出现在结果里');
        assert.equal(ai.ai?.type, 'openai-compatible');
        assert.equal(ai.category, 'AI 工具');
        assert.ok(ai.tag.includes('AI'));
        assert.match(ai.remarks, /qwen2\.5:7b/);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('probeAiModels: 只发响应头就卡住的服务不能把探测拖到分钟级', async () => {
    const sockets = new Set();
    const server = createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{'); // 响应体永不结束
    });
    server.on('connection', socket => sockets.add(socket));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const started = Date.now();
        const result = await Promise.race([
            probeAiModels(server.address().port, 300),
            new Promise((_, reject) => setTimeout(() => reject(new Error('探测卡住超过 3 秒')), 3000))
        ]);
        assert.equal(result, null);
        assert.ok(Date.now() - started < 2500, '应在超时时间附近返回');
    } finally {
        sockets.forEach(socket => socket.destroy());
        await new Promise(resolve => server.close(resolve));
    }
});

// ---------- --merge ----------
test('mergeLinks: 只增不改不删，保留 settings，ID 接着最大值排，地址按规范化后比较', () => {
    const existing = { settings: { customCategories: ['AI'] }, links: [{ ID: 7, name: 'A', url: 'http://Host:3000/' }] };
    const { doc, added } = mergeLinks(existing, [
        { name: '重复', url: 'http://host:3000' },
        { name: '多线路重复', urls: [{ address: 'http://host:3000/' }, { address: 'http://10.0.0.5:3000' }] },
        { name: '新', urls: [{ address: 'http://127.0.0.1:4000' }] }
    ]);
    assert.equal(added, 1);
    assert.deepEqual(doc.settings, { customCategories: ['AI'] });
    assert.deepEqual(doc.links.map(link => [link.ID, link.name]), [[7, 'A'], [8, '新']]);
    assert.deepEqual(mergeLinks({}, [{ name: '第一条', url: 'https://example.com' }]).doc.links[0], { ID: 1, name: '第一条', url: 'https://example.com' });
    assert.equal(mergeLinks({ links: [] }, []).added, 0);
});

test('readLinksDocument: 带 BOM 的文件可读；损坏或结构不对的文件报错，而不是当成空数据', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lnp-read-'));
    try {
        await writeFile(join(directory, 'bom.json'), '\uFEFF{"links":[]}');
        assert.deepEqual(readLinksDocument(join(directory, 'bom.json')), { links: [] });
        assert.deepEqual(readLinksDocument(join(directory, 'missing.json')), { links: [] });
        await writeFile(join(directory, 'broken.json'), '{"links":[{"ID":1,"name":"a"');
        assert.throws(() => readLinksDocument(join(directory, 'broken.json')), /已中止合并/);
        await writeFile(join(directory, 'array.json'), '[]');
        assert.throws(() => readLinksDocument(join(directory, 'array.json')), /已中止合并/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('CLI --merge: 目标文件损坏时中止且一字不动；可用时只追加并留备份', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lnp-merge-'));
    const target = join(directory, 'links.json');
    const run = () => spawnSync(process.execPath, ['scripts/scan-local.mjs', '--merge', '--json', '--out', target], { encoding: 'utf8', timeout: 90000 });
    try {
        const truncated = '{"links":[{"ID":1,"name":"x","url":"http://127.0.0.1:1"}],"settings":{"customCategories":["保留"]';
        await writeFile(target, truncated);
        const aborted = run();
        assert.notEqual(aborted.status, 0, '损坏的文件必须让合并失败');
        assert.match(aborted.stderr, /已中止合并/);
        // 回归：旧实现把解析失败当成「空数据」，用扫描结果把原文件整个覆盖掉，还打印「只增不改不删」
        assert.equal(await readFile(target, 'utf8'), truncated);

        const valid = JSON.stringify({ settings: { customCategories: ['保留'] }, links: [{ ID: 5, name: '原有', url: 'https://example.com/' }] }, null, 4) + '\n';
        await writeFile(target, valid);
        const merged = run();
        assert.equal(merged.status, 0, merged.stderr);
        const doc = JSON.parse(await readFile(target, 'utf8'));
        assert.deepEqual(doc.settings.customCategories, ['保留']);
        // 扫描结果按主机名登记成主机，设置里的其他内容不受影响
        assert.equal(doc.settings.hosts.length, 1);
        assert.equal(doc.settings.hosts[0].hostname, doc.settings.hosts[0].name);
        assert.ok(doc.links.slice(1).every(link => link.hostId === doc.settings.hosts[0].id), '新链接都归属这台主机');
        assert.equal(doc.links[0].name, '原有');
        assert.ok(doc.links.length >= 2, '扫描到的服务应追加进去');
        assert.ok(doc.links.slice(1).every(link => link.ID > 5), '新 ID 接着原最大值排');
        assert.equal(await readFile(target + '.bak', 'utf8'), valid, '合并前的备份');
        const printed = JSON.parse(merged.stdout);
        assert.equal(printed.merge.target, target);
        assert.equal(printed.merge.added, doc.links.length - 1);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('CLI --probe --json: stdout 只有 JSON，探测进度不能混进来', () => {
    const result = spawnSync(process.execPath, [
        'scripts/scan-local.mjs', '--probe', '--json', '--list', '--probe-timeout', '500', '--probe-concurrency', '64'
    ], { encoding: 'utf8', timeout: 120000 });
    assert.equal(result.status, 0, result.stderr);
    const printed = JSON.parse(result.stdout); // 回归：旧实现在 JSON 前面输出「已探测 N / M」
    assert.ok(Array.isArray(printed.links));
    assert.ok(Array.isArray(printed.lanAddresses) || typeof printed.lanAddresses === 'object');
});
