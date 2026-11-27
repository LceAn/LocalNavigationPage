// scripts/test/net-rules.test.mjs — 虚拟网卡与容器网关识别
// 覆盖：私有网段判定、容器网关识别边界（真实局域网地址不能被误判）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVirtualAddress, isPrivateIpv4, isContainerGatewayIp } from '../net-rules.mjs';

test('isVirtualAddress: 接口名与 VirtualBox 网段都能识别', () => {
    assert.equal(isVirtualAddress('vEthernet (WSL)', '172.24.224.1'), true);
    assert.equal(isVirtualAddress('以太网', '192.168.56.1'), true);
    assert.equal(isVirtualAddress('NIC1', '10.0.0.142'), false);
});

test('isPrivateIpv4: 只认 RFC1918 三段', () => {
    for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.1']) {
        assert.equal(isPrivateIpv4(ip), true, ip);
    }
    for (const ip of ['127.0.0.1', '8.8.8.8', '172.15.0.1', '172.32.0.1', '169.254.1.1', '100.119.168.108', 'not-an-ip']) {
        assert.equal(isPrivateIpv4(ip), false, ip);
    }
});

test('isContainerGatewayIp: 容器里的私有 IP 默认是网关', () => {
    assert.equal(isContainerGatewayIp('172.21.0.1', true, []), true);
    assert.equal(isContainerGatewayIp('172.21.0.1', true, ['10.0.0.142']), true);
});

test('isContainerGatewayIp: 命中宿主机快照的真实地址不算网关', () => {
    assert.equal(isContainerGatewayIp('10.0.0.142', true, ['10.0.0.142', '100.119.168.108']), false);
});

test('isContainerGatewayIp: 回环、公网、非容器环境一律不算', () => {
    assert.equal(isContainerGatewayIp('127.0.0.1', true, []), false);
    assert.equal(isContainerGatewayIp('::1', true, []), false);
    assert.equal(isContainerGatewayIp('8.8.8.8', true, []), false);
    assert.equal(isContainerGatewayIp('172.21.0.1', false, []), false);
});
