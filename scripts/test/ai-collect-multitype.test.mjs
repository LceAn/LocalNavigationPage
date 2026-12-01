// AI 收集提示词：四类盘点、端口服务字段、禁止写入凭据
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildAiCollectPrompt } = require('../../HTML/js/ai-collect-prompt.js');

const dockerEnv = {
  categories: ['监控', 'AI 工具'],
  selfPort: '8080',
  version: '1.61.0',
  platform: 'win32',
  deployment: 'docker',
  projectPath: 'C:/repo/LocalNavigationPage',
  targetFile: 'C:/lnp-data/links.json',
  addresses: [{ address: '10.0.0.5', label: '局域网' }],
  linkCount: 31,
  hostname: 'DESKTOP-01',
  apiBase: 'http://10.0.0.5:8080',
  apiToken: 'test-token'
};

test('提示词覆盖四类入口，端口服务不再被跳过', () => {
  const text = buildAiCollectPrompt(dockerEnv);
  for (const needle of ['"kind": "site"', '"kind": "service"', '"kind": "ai"', '"kind": "mcp"', '"kind": "skill"']) {
    assert.ok(text.includes(needle), '缺少 ' + needle);
  }
  assert.ok(text.includes('纯协议端口不要跳过'), '端口服务必须纳入收集');
  assert.ok(!text.includes('跳过浏览器打不开的纯协议端口'), '旧版跳过规则应移除');
  assert.ok(text.includes('port": 3306') || text.includes('port（1–65535）'));
});

test('提示词硬性禁止收集或写入任何凭据，只允许外部引用', () => {
  const text = buildAiCollectPrompt(dockerEnv);
  assert.match(text, /绝不收集、绝不写入任何密码/);
  assert.match(text, /不要收集或写入任何密码/);
  assert.ok(text.includes('credentialRef'));
  assert.ok(text.includes('credentialHint'));
  assert.ok(text.includes('onepassword://'));
});

test('Skills / MCP 配置发现命令按平台裁剪', () => {
  const windows = buildAiCollectPrompt(dockerEnv);
  assert.ok(windows.includes('SKILL.md'));
  assert.ok(!windows.includes('find ~/.claude'), 'Windows 不应给 find 命令');
  const linux = buildAiCollectPrompt({ ...dockerEnv, platform: 'linux' });
  assert.ok(linux.includes('find ~/.claude'));
  assert.ok(!linux.includes('%USERPROFILE%'));
});

test('仍是十个章节，环境信息按变量注入', () => {
  const text = buildAiCollectPrompt(dockerEnv);
  assert.equal((text.match(/^## /gm) || []).length, 10);
  assert.ok(text.includes('http://10.0.0.5:8080'), 'API 模式注入目标导航页地址');
  assert.ok(text.includes('DESKTOP-01'));
  assert.ok(text.includes('test-token'));
  assert.ok(text.includes('v1.61.0'));
});
