// scripts/api-token.mjs — 写入 API 的访问令牌
//
// 导航页原本只靠同源检查保护写接口，外部 AI / 脚本要写数据只能改文件。
// 这里提供一枚 Bearer Token：外部调用带 Authorization 头即可写入，不需要文件权限。
//
// 生成规则：首次启动随机 24 字节（base64url），存 <数据目录>/api-token.json（0600）。
// 环境变量 LNP_API_TOKEN 可覆盖（容器编排时注入），此时不落盘。
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function tokenFilePath(dataDir) {
    return join(dataDir, 'api-token.json');
}

function readTokenFile(file) {
    try {
        const doc = JSON.parse(readFileSync(file, 'utf8'));
        const token = typeof doc?.token === 'string' ? doc.token.trim() : '';
        if (!token) return null;
        return { token, createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : '' };
    } catch {
        return null;
    }
}

export function createToken(dataDir) {
    const token = randomBytes(24).toString('base64url');
    const createdAt = new Date().toISOString();
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(tokenFilePath(dataDir), JSON.stringify({ token, createdAt }, null, 2) + '\n', {
        encoding: 'utf8',
        mode: 0o600
    });
    return { token, createdAt, source: 'file' };
}

export function loadOrCreateToken(dataDir) {
    const fromEnv = String(process.env.LNP_API_TOKEN || '').trim();
    if (fromEnv) return { token: fromEnv, createdAt: '', source: 'env' };
    const existing = readTokenFile(tokenFilePath(dataDir));
    if (existing) return { ...existing, source: 'file' };
    return createToken(dataDir);
}

export function rotateToken(dataDir) {
    if (String(process.env.LNP_API_TOKEN || '').trim()) {
        // 环境变量优先：轮换文件不会生效，直接告诉调用方
        return { error: '当前令牌来自环境变量 LNP_API_TOKEN，请在部署配置里修改' };
    }
    return createToken(dataDir);
}

// 定长比较，避免按字符提前返回泄露长度/前缀
export function tokenMatches(expected, provided) {
    const a = Buffer.from(String(expected || ''));
    const b = Buffer.from(String(provided || ''));
    if (!a.length || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
}

// 支持 Authorization: Bearer <token> 与 X-API-Key: <token>
export function extractToken(req) {
    const bearer = String(req.headers?.authorization || '').match(/^Bearer\s+(.+)$/i);
    if (bearer) return bearer[1].trim();
    return String(req.headers?.['x-api-key'] || '').trim();
}
