// scripts/test/api-token.test.mjs — 写入 API 的令牌
// 覆盖：首次生成与复用、Bearer / X-API-Key 提取、定长比较、轮换、环境变量优先
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    createToken, loadOrCreateToken, rotateToken, tokenMatches, extractToken, tokenFilePath
} from '../api-token.mjs';

async function withTempDir(fn) {
    const dir = await mkdtemp(join(tmpdir(), 'lnp-token-'));
    try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('createToken：生成足够长的随机令牌并写入 0600 文件', async () => {
    await withTempDir(async dir => {
        const { token, createdAt } = createToken(dir);
        assert.ok(token.length >= 32, '令牌至少 32 字符');
        assert.match(token, /^[A-Za-z0-9_-]+$/);
        assert.ok(!Number.isNaN(Date.parse(createdAt)));
        const doc = JSON.parse(await readFile(tokenFilePath(dir), 'utf8'));
        assert.equal(doc.token, token);
    });
});

test('loadOrCreateToken：已有文件时复用，不会每次启动都换令牌', async () => {
    await withTempDir(async dir => {
        const first = loadOrCreateToken(dir);
        const second = loadOrCreateToken(dir);
        assert.equal(second.token, first.token);
        assert.equal(second.source, 'file');
    });
});

test('loadOrCreateToken：环境变量 LNP_API_TOKEN 优先', async () => {
    await withTempDir(async dir => {
        process.env.LNP_API_TOKEN = 'env-token-123';
        try {
            const loaded = loadOrCreateToken(dir);
            assert.equal(loaded.token, 'env-token-123');
            assert.equal(loaded.source, 'env');
            assert.match((await rotateToken(dir)).error, /LNP_API_TOKEN/);
        } finally {
            delete process.env.LNP_API_TOKEN;
        }
    });
});

test('rotateToken：换新令牌，旧令牌立即失效', async () => {
    await withTempDir(async dir => {
        const old = loadOrCreateToken(dir);
        const next = rotateToken(dir);
        assert.notEqual(next.token, old.token);
        assert.equal(loadOrCreateToken(dir).token, next.token);
        assert.equal(tokenMatches(next.token, old.token), false);
        assert.equal(tokenMatches(next.token, next.token), true);
    });
});

test('tokenMatches：长度不同或空值直接拒绝', () => {
    assert.equal(tokenMatches('abc', 'abc'), true);
    assert.equal(tokenMatches('abc', 'abcd'), false);
    assert.equal(tokenMatches('abc', ''), false);
    assert.equal(tokenMatches('', ''), false);
});

test('extractToken：Bearer 与 X-API-Key 都支持', () => {
    assert.equal(extractToken({ headers: { authorization: 'Bearer tok_1' } }), 'tok_1');
    assert.equal(extractToken({ headers: { authorization: 'bearer  tok_2 ' } }), 'tok_2');
    assert.equal(extractToken({ headers: { 'x-api-key': 'tok_3' } }), 'tok_3');
    assert.equal(extractToken({ headers: {} }), '');
});
