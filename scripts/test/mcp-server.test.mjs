// scripts/test/mcp-server.test.mjs — MCP 服务器（stdio JSON-RPC）回归测试
// 覆盖：并发写操作不丢数据、导入按任意地址去重、非法输入不让进程崩溃、协议应答格式
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const packageVersion = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')).version;
const initial = {
    settings: { customCategories: ['监控'] },
    links: [
        { ID: 1, name: '多线路', urls: [{ address: 'http://192.168.1.5:3000', label: '局域网', priority: 1 }, { address: 'http://127.0.0.1:3000', label: '本地', priority: 2 }], category: '监控' },
        { ID: 2, name: '单地址', url: 'https://example.com', category: '其他' },
        { ID: 3, name: '无 ID 之后', url: 'https://example.org', category: '其他' }
    ]
};

const withTimeout = (promise, ms, label) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超过 ${ms}ms 未完成`)), ms))
]);

async function startMcp(t) {
    const directory = await mkdtemp(join(tmpdir(), 'lnp-mcp-'));
    const file = join(directory, 'links.json');
    await writeFile(file, JSON.stringify(initial, null, 4) + '\n');
    const child = spawn(process.execPath, ['scripts/mcp-server.mjs'], {
        env: { ...process.env, LNP_DATA_DIR: directory }, stdio: ['pipe', 'pipe', 'pipe']
    });
    let buffer = '';
    const replies = [];
    const waiters = [];
    child.stdout.on('data', chunk => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, index).trim();
            buffer = buffer.slice(index + 1);
            if (!line) continue;
            const waiter = waiters.shift();
            if (waiter) waiter.resolve(JSON.parse(line));
            else replies.push(JSON.parse(line));
        }
    });
    const nextReply = () => withTimeout(
        replies.length ? Promise.resolve(replies.shift()) : new Promise(resolve => waiters.push({ resolve })),
        8000, '等待应答'
    );
    const send = message => child.stdin.write((typeof message === 'string' ? message : JSON.stringify(message)) + '\n');
    const request = async message => { send(message); return nextReply(); };
    const call = (id, name, args) => request({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
    const data = (reply) => JSON.parse(reply.result.content[0].text);
    t.after(async () => {
        child.stdin.end();
        await withTimeout(new Promise(resolve => child.once('exit', resolve)), 3000, '进程退出').catch(() => child.kill());
        await rm(directory, { recursive: true, force: true });
    });
    return { child, file, send, request, call, data, nextReply };
}

test('MCP: initialize 的版本号跟随 package.json，tools/list 列出全部工具', async t => {
    const mcp = await startMcp(t);
    const init = await mcp.request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.result.protocolVersion, '2024-11-05');
    assert.equal(init.result.serverInfo.name, 'local-navigation-page');
    assert.equal(init.result.serverInfo.version, packageVersion); // 回归：旧实现硬编码 1.27.0
    const listed = await mcp.request({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.deepEqual(listed.result.tools.map(tool => tool.name).sort(),
        ['add_link', 'get_stats', 'import_links', 'list_links', 'remove_link', 'update_link']);
});

test('MCP: 通知不应答，未知方法 -32601，id 为 0 也要应答', async t => {
    const mcp = await startMcp(t);
    mcp.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    mcp.send({ jsonrpc: '2.0', id: 10, method: 'ping' });
    const pong = await mcp.nextReply(); // 下一回应答必须属于 ping：说明通知没有收到应答
    assert.equal(pong.id, 10);
    const unknown = await mcp.request({ jsonrpc: '2.0', id: 11, method: 'resources/list' });
    assert.equal(unknown.error.code, -32601);
    const zero = await mcp.request({ jsonrpc: '2.0', id: 0, method: 'ping' });
    assert.equal(zero.id, 0);
});

test('MCP: 非法 JSON、null、数组按协议应答，进程不崩溃', async t => {
    const mcp = await startMcp(t);
    const parseError = await mcp.request('{"jsonrpc": "2.0", "id": 20, ');
    assert.equal(parseError.error.code, -32700);
    // 回归：旧实现对 null 行在 try 之外解构，未捕获异常让进程以 exit 1 退出
    for (const [text, id] of [['null', 21], ['42', 22], ['[{"jsonrpc":"2.0","id":23,"method":"ping"}]', 23]]) {
        const invalid = await mcp.request(text);
        assert.equal(invalid.error.code, -32600, text);
        assert.equal(invalid.id, null);
    }
    const alive = await mcp.request({ jsonrpc: '2.0', id: 24, method: 'ping' });
    assert.equal(alive.id, 24);
    assert.equal(mcp.child.exitCode, null);
});

test('MCP: 同时到达的两个 add_link 都落盘，ID 不重复', async t => {
    const mcp = await startMcp(t);
    // 回归：旧实现并发执行，两次都读到同一份旧数据、算出同一个 ID，后写的盖掉先写的
    mcp.send('{"jsonrpc":"2.0","id":30,"method":"tools/call","params":{"name":"add_link","arguments":{"name":"甲","url":"http://127.0.0.1:4001","category":"测试"}}}\n' +
             '{"jsonrpc":"2.0","id":31,"method":"tools/call","params":{"name":"add_link","arguments":{"name":"乙","url":"http://127.0.0.1:4002","category":"测试"}}}\n');
    const first = await mcp.nextReply();
    const second = await mcp.nextReply();
    assert.deepEqual([first.id, second.id], [30, 31]);
    const createdA = JSON.parse(first.result.content[0].text).created;
    const createdB = JSON.parse(second.result.content[0].text).created;
    assert.equal(createdA.name, '甲');
    assert.equal(createdB.name, '乙');
    assert.notEqual(createdA.ID, createdB.ID);
    const doc = JSON.parse(await readFile(mcp.file, 'utf8'));
    assert.deepEqual(doc.links.map(link => link.name), [...initial.links.map(link => link.name), '甲', '乙']);
    assert.deepEqual(doc.settings, initial.settings, '写链接不能把 settings 弄丢');
    assert.equal(new Set(doc.links.map(link => link.ID)).size, doc.links.length, 'ID 必须唯一');
});

test('MCP: import_links 按任意地址去重，已有.urls 里的地址也算已存在', async t => {
    const mcp = await startMcp(t);
    const reply = await mcp.call(40, 'import_links', { links: [
        { name: '和局域网线路重复', url: 'http://192.168.1.5:3000' },
        { name: '和本地线路重复', url: 'http://127.0.0.1:3000' },
        { name: '真的新', url: 'https://example.net/new', category: '新分类' }
    ] });
    const result = mcp.data(reply);
    // 回归：旧实现只比对单 url 字段，两条都会被再导入一遍
    assert.equal(result.added, 1);
    assert.equal(result.duplicatesSkipped, 2);
    const doc = JSON.parse(await readFile(mcp.file, 'utf8'));
    assert.equal(doc.links.length, initial.links.length + 1);
    assert.equal(doc.links.at(-1).ID, 4, '新 ID 接着原最大值排');
});

test('MCP: 工具执行失败时返回错误对象，stdin 上的空行被忽略', async t => {
    const mcp = await startMcp(t);
    mcp.send('');
    mcp.send('   ');
    const failed = await mcp.call(50, 'add_link', { name: '缺地址' });
    assert.equal(failed.id, 50);
    assert.equal(failed.error.code, -32000);
    assert.match(failed.error.message, /url/);
    const missing = await mcp.call(51, 'remove_link', { id: 999 });
    assert.equal(missing.error.code, -32000);
    const stats = await mcp.call(52, 'get_stats', {});
    assert.equal(mcp.data(stats).total, initial.links.length);
});
