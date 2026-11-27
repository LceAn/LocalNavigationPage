// scripts/data-dir.mjs — 运行数据目录解析（宿主机脚本共用）
//
// 优先级：LNP_DATA_DIR > 项目根 .env 的 LNP_DATA_PATH（本机 Docker 部署）> HTML/data。
// scan-local.mjs / host-network.mjs 都用这一份，避免两处规则漂移。
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// 读 .env 里的 LNP_DATA_PATH；没有该键或文件不可读时返回空串
export function readDataPathFromEnv(envPath) {
    try {
        if (!existsSync(envPath)) return '';
        const match = readFileSync(envPath, 'utf8').match(/^\s*LNP_DATA_PATH\s*=\s*(.+?)\s*$/m);
        return match?.[1]?.replace(/^["']|["']$/g, '').trim() || '';
    } catch { return ''; }
}

export function resolveDataDir(root) {
    if (process.env.LNP_DATA_DIR) return resolve(process.env.LNP_DATA_DIR);
    const fromFile = readDataPathFromEnv(join(root, '.env'));
    if (fromFile) return resolve(fromFile);
    return join(root, 'HTML', 'data');
}
