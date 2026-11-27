// scripts/net-rules.mjs — 虚拟网卡识别规则
//
// 扫描器（生成链接地址）与宿主机网络快照（容器展示对外地址）必须用同一套规则，
// 否则会出现「扫描里排除了 VirtualBox，设置页却把它当局域网」这种不一致。
export const VIRTUAL_IFACE = /vethernet|wsl|vmware|virtualbox|hyper-?v|loopback|docker|veth|zerotier|tap|bridge/i;

// VirtualBox Host-Only 等固定虚拟网段：接口名可能就叫「以太网」，只能靠网段识别
export const VIRTUAL_SUBNETS = [/^192\.168\.56\./, /^192\.168\.99\./, /^192\.168\.122\./];

export function isVirtualAddress(iface, address) {
    return VIRTUAL_IFACE.test(iface || '') || VIRTUAL_SUBNETS.some(re => re.test(address || ''));
}

export function isPrivateIpv4(ip) {
    const parts = String(ip || '').split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    return parts[0] === 10 ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168);
}

// 容器实例里，Docker Desktop 的端口转发把源地址改写成网桥网关（如 172.21.0.1）。
// 除回环和宿主机快照里的真实地址外，其余私有 IP 都应视为「网关」，不能当客户端处理：
// 拉黑它等于拉黑所有访问。
export function isContainerGatewayIp(ip, container, knownAddresses = []) {
    if (!container) return false;
    if (ip === '127.0.0.1' || ip === '::1') return false;
    if (!isPrivateIpv4(ip)) return false;
    return !knownAddresses.includes(ip);
}
