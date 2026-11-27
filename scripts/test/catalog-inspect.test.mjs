// scripts/test/catalog-inspect.test.mjs — 目录条目探测与参数打码的回归测试
// 覆盖：inspect 不能错配到无关链接、AI 探测的超时覆盖响应体、
//       不以 - 开头的键值凭据 / Authorization 头 / fragment 令牌都要打码
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { maskArg, maskArgs, parseMcpConfig } from '../scan-catalog.mjs';
import { createCatalogService } from '../catalog-service.mjs';

async function fixture(t, links, options = {}) {
    const dataRoot = await mkdtemp(join(tmpdir(), 'lnp-inspect-'));
    await writeFile(join(dataRoot, 'links.json'), JSON.stringify({ links }));
    await writeFile(join(dataRoot, 'catalog.json'), JSON.stringify({ mcpServers: [], skills: [] }));
    t.after(() => rm(dataRoot, { recursive: true, force: true }));
    return createCatalogService({ dataRoot, defaultCatalogPath: join(dataRoot, 'catalog.json'), timeoutMs: 500, ...options });
}

// ---------- inspect ----------
test('inspect: linkId 指向不存在的条目时返回 not_found，不能错配到别的链接', async t => {
    const service = await fixture(t, [
        { ID: 1, name: '普通网页', url: 'https://example.com' },
        { ID: 2, name: 'AI 入口', kind: 'ai', url: 'http://127.0.0.1:9' }
    ]);
    // 回归：旧实现用 undefined 去匹配 catalogKey，命中第一条没有 catalogKey 的链接
    await assert.rejects(service.inspect({ linkId: 999 }), error => error.code === 'not_found');
    await assert.rejects(service.inspect({}), error => error.code === 'not_found');
    // 普通网页链接不是资源条目：这是它应有的错误，而不是别的链接的信息
    await assert.rejects(service.inspect({ linkId: 1 }), error => error.code === 'invalid_resource');
    await assert.rejects(service.inspect({ catalogKey: 'mcp:not-registered' }), error => error.code === 'not_found');
});

test('inspectAi: 只发响应头就卡住的 AI 服务在超时内返回，不会挂到分钟级', async t => {
    const sockets = new Set();
    const server = createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{'); // 响应体永不结束
    });
    server.on('connection', socket => sockets.add(socket));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        sockets.forEach(socket => socket.destroy());
        return new Promise(resolve => server.close(resolve));
    });
    const service = await fixture(t, [{
        ID: 3, name: '卡住的服务', kind: 'ai', urls: [{ address: `http://127.0.0.1:${server.address().port}`, label: '本地', priority: 1 }]
    }], { timeoutMs: 400 });

    const started = Date.now();
    const result = await Promise.race([
        service.inspect({ linkId: 3 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('探测卡住超过 4 秒')), 4000))
    ]);
    assert.equal(result.status.state, 'unavailable');
    assert.match(result.status.message, /探测超时/);
    assert.ok(Date.now() - started < 3000);
});

// ---------- 打码 ----------
test('maskArg: 键值凭据、Authorization 头、fragment 里的令牌都要打码', () => {
    const github = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    // 回归：旧实现这三类都不打码，会原样写进 catalog.json 并经 /api/catalog 对外提供
    assert.equal(maskArg('Authorization: Bearer ' + github), 'Authorization: ***');
    assert.equal(maskArg('API_KEY=abc123'), 'API_KEY=***');
    assert.equal(maskArg('GITHUB_TOKEN=' + github), 'GITHUB_TOKEN=***');
    assert.equal(maskArg('https://example.com/callback#access_token=abc123&state=1'), 'https://example.com/callback#access_token=***&state=1');
    assert.equal(maskArg('xoxb-123456789012-123456789012-abcdef'), '***');
    assert.equal(maskArg('Bearer ' + github), 'Bearer ***');

    assert.deepEqual(maskArgs(['--header', 'Authorization: Bearer ' + github]), ['--header', 'Authorization: ***']);
    const [server] = parseMcpConfig({
        mcpServers: { remote: { command: 'npx', args: ['-y', 'some-mcp', '--header', 'Authorization: Bearer ' + github] } }
    });
    assert.equal(server.args.at(-1), 'Authorization: ***');
});

test('maskArg: 普通参数、路径、含 sk-/token 字样的单词不被误伤', () => {
    // 说明：32 位以上的纯字母数字串原本就会被当成令牌打码，所以这里用正常长度的单词
    assert.equal(maskArg('task-scheduler-abcdefgh'), 'task-scheduler-abcdefgh');
    assert.equal(maskArg('risk-free-mode'), 'risk-free-mode');
    assert.equal(maskArg('desk-organizer'), 'desk-organizer');
    assert.equal(maskArg('port=8080'), 'port=8080');
    assert.equal(maskArg('12:30'), '12:30');
    assert.equal(maskArg('/usr/local/bin/node'), '/usr/local/bin/node');
    assert.equal(maskArg('C:\\Users\\me\\server.mjs'), 'C:\\Users\\me\\server.mjs');
    assert.equal(maskArg('https://example.com/mcp?mode=read#page'), 'https://example.com/mcp?mode=read#page');
});
