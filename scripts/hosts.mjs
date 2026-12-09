// 主机注册表的服务端入口：复用浏览器里的同一份实现，避免两套规则分叉。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const registry = require('../HTML/js/hosts.js');

export const {
    NAME_MAX, HOSTNAME_MAX, ID_MAX,
    makeHostId, normalizeHost, normalizeHosts, findHost, ensureHost,
    hostForLink, hostLabel, migrateHostRegistry, countLinks, dedupeHosts
} = registry;

export default registry;
