// scripts/test/ai-collect-prompt.test.mjs — 「AI 收集」提示词生成器
// 覆盖：目标路径与隐私约束、分类注入去重、端口注入、写入规则完整性、结构完整性
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildAiCollectPrompt, CATEGORY_FALLBACK } = require('../../HTML/js/ai-collect-prompt.js');

test('提示词指向 links.json，并明确禁止改公开示例', () => {
    const text = buildAiCollectPrompt();
    assert.match(text, /HTML\/data\/links\.json/);
    assert.match(text, /绝对不要修改 HTML\/data\/links\.json\.default/);
    assert.match(text, /LNP_DATA_DIR/);
    assert.doesNotMatch(text, /undefined/);
});

test('已有分类按出现顺序去重后注入，且不再列进参考分类', () => {
    const text = buildAiCollectPrompt({ categories: ['管理面板', '媒体', '管理面板', '  ', '监控'] });
    assert.match(text, /当前 links\.json 里已有这些分类/);
    assert.match(text, /管理面板、媒体、监控/);
    assert.doesNotMatch(text, /管理面板、媒体、管理面板/);
    // 「管理面板」已在现有分类里，参考分类行不应重复列出
    const referenceLine = text.split('\n').find(line => line.includes('参考分类（现有分类都不合适时才用）')) || '';
    assert.ok(referenceLine.includes('媒体') === false);
    assert.ok(referenceLine.includes('密码管理'));
});

test('没有现有分类时，退化为参考分类说明', () => {
    const text = buildAiCollectPrompt({ categories: [] });
    assert.match(text, /还没有自定义分类/);
    assert.ok(text.includes(CATEGORY_FALLBACK.join('、')));
});

test('注入导航页自身端口；缺省时改为特征识别', () => {
    assert.match(buildAiCollectPrompt({ selfPort: '8899' }), /端口 8899/);
    assert.match(buildAiCollectPrompt({ selfPort: '' }), /根路径 HTML 含 LocalNavigationPage/);
});

test('写入规则齐全：只追加、ID 递增、地址去重、url/urls 二选一、备份与校验', () => {
    const text = buildAiCollectPrompt();
    for (const rule of [
        '只追加：不修改、不删除、不重排',
        '现有最大 ID + 1',
        '只要已出现在现有条目中，整条跳过',
        'url 与 urls 二选一',
        'links.json.bak',
        '4 空格缩进',
        'JSON OK',
        '不要执行 git 提交'
    ]) {
        assert.ok(text.includes(rule), '缺少规则：' + rule);
    }
});

test('九个步骤标题齐全，且命令保留 \\t / \\n 转义', () => {
    const text = buildAiCollectPrompt();
    const headings = text.split('\n').filter(line => line.startsWith('## '));
    assert.equal(headings.length, 9);
    assert.ok(headings[0].includes('定位项目'));
    assert.ok(headings[7].includes('回报格式'));
    assert.ok(headings[8].includes('硬性约束'));
    assert.ok(text.includes('{{.Names}}\\t{{.Ports}}'));
    assert.ok(text.includes('%{http_code} %{content_type}\\n'));
});

test('版本号可选注入，长度适合直接复制', () => {
    assert.match(buildAiCollectPrompt({ version: '1.49.0' }), /v1\.49\.0/);
    assert.doesNotMatch(buildAiCollectPrompt({ version: '' }), /v1\.49\.0/);
    const length = buildAiCollectPrompt({ categories: CATEGORY_FALLBACK }).length;
    assert.ok(length > 2500 && length < 8000, '提示词长度异常：' + length);
});
