// 端口服务规则的服务端入口：复用浏览器里的同一份实现，避免两套校验分叉。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const meta = require('../HTML/js/service-meta.js');

export const {
    SERVICE_PORT_DB, SENSITIVE_FIELD_PATTERN, SAFE_REF_SCHEMES,
    isServiceLink, normalizeServiceLink, sanitizeServiceLink, serviceIdentity,
    serviceIconFor, serviceMetaForPort, serviceConnection, serviceSummary,
    cleanCredentialRef, portOf
} = meta;

export default meta;
