// scripts/test/nav-overview.test.mjs — 面板顶部总览统计
// 覆盖：设备去重、模型与服务分开计数、各类型计数、空与非法输入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { countNavigationOverview } = require('../../HTML/js/nav-overview.js');

const kindOf = item => item.kind || 'site';

test('设备按 hostId 去重，旧数据退化为 device 名称', () => {
    const result = countNavigationOverview([
        { hostId: 'h_1', kind: 'site' },
        { hostId: 'h_1', kind: 'service' },
        { hostId: 'h_2', kind: 'ai' },
        { device: 'NAS', kind: 'site' },
        { device: 'nas', kind: 'site' }
    ], kindOf);
    assert.equal(result.hostCount, 3);
    assert.equal(result.total, 5);
});

test('AI 模型单独计数，不混进 AI 服务', () => {
    const result = countNavigationOverview([
        { kind: 'ai', name: 'Ollama' },
        { kind: 'ai', name: 'qwen2.5:7b', model: 'qwen2.5:7b', serviceId: 1 },
        { kind: 'ai', name: 'llama3.2:3b', model: 'llama3.2:3b', serviceId: 1 }
    ], kindOf);
    assert.equal(result.counts.ai, 1);
    assert.equal(result.counts.model, 2);
});

test('各类型分别计数，未知类型不计入任何桶', () => {
    const result = countNavigationOverview([
        { kind: 'site' }, { kind: 'site' },
        { kind: 'service' }, { kind: 'service' }, { kind: 'service' },
        { kind: 'mcp' }, { kind: 'skill' },
        { kind: 'weird' }
    ], kindOf);
    assert.deepEqual(result.counts, { site: 2, service: 3, ai: 0, model: 0, mcp: 1, skill: 1 });
    assert.equal(result.total, 8);
});

test('空输入与非法输入不抛错', () => {
    assert.deepEqual(countNavigationOverview(null, kindOf), {
        hostCount: 0, total: 0, counts: { site: 0, service: 0, ai: 0, model: 0, mcp: 0, skill: 0 }
    });
    const mixed = countNavigationOverview([null, undefined, {}], kindOf);
    assert.equal(mixed.total, 3);
    assert.equal(mixed.hostCount, 0);
    assert.equal(mixed.counts.site, 1);
});
