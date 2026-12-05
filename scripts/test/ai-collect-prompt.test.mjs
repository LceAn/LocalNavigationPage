// scripts/test/ai-collect-prompt.test.mjs — 「AI 收集」提示词生成器
// 覆盖：环境注入（Docker / 源码 / 未探测）、平台命令裁剪、地址注入、分类去重、写入规则、结构完整性
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildAiCollectPrompt, CATEGORY_FALLBACK } = require('../../HTML/js/ai-collect-prompt.js');

const dockerEnv = {
    categories: ['管理面板', '媒体'],
    selfPort: '8080',
    version: '1.53.0',
    platform: 'win32',
    deployment: 'docker',
    projectPath: 'C:/Users/dell/Documents/GitHub/LocalNavigationPage',
    targetFile: 'C:/Users/dell/LocalNavigationPage-data/links.json',
    addresses: [{ address: '10.0.0.142', label: '局域网' }, { address: '100.119.168.108', label: 'Tailscale' }],
    linkCount: 3,
    hostname: 'DESKTOP-70HO5SO'
};

test('Docker 环境：目标文件、平台、地址、端口全部写死，不让 AI 再判断', () => {
    const text = buildAiCollectPrompt(dockerEnv);
    assert.match(text, /C:\/Users\/dell\/LocalNavigationPage-data\/links\.json/);
    assert.match(text, /导航页项目目录（只有你确认与导航页是同一台机器时才参考）：C:\/Users\/dell\/Documents\/GitHub\/LocalNavigationPage/);
    assert.match(text, /Docker 容器/);
    assert.match(text, /导航页所在机器：Windows（DESKTOP-70HO5SO）/);
    assert.match(text, /局域网 10\.0\.0\.142、Tailscale 100\.119\.168\.108/);
    assert.match(text, /导航页自身端口：8080/);
    assert.match(text, /当前 3 条链接/);
    // 已经知道目标，就不该再出现让 AI 自己判断数据目录的分支
    assert.doesNotMatch(text, /LNP_DATA_PATH/);
    assert.doesNotMatch(text, /LNP_DATA_DIR/);
});

test('平台命令按导航页平台给出：Windows 不出现 ss / lsof', () => {
    const win = buildAiCollectPrompt({ ...dockerEnv, platform: 'win32' });
    assert.match(win, /netstat -ano/);
    assert.doesNotMatch(win, /ss -tlnp/);
    assert.doesNotMatch(win, /lsof -iTCP/);

    const linux = buildAiCollectPrompt({ ...dockerEnv, platform: 'linux' });
    assert.match(linux, /ss -tlnp/);
    assert.doesNotMatch(linux, /findstr LISTENING/);
    assert.doesNotMatch(linux, /lsof -iTCP/);

    const mac = buildAiCollectPrompt({ ...dockerEnv, platform: 'darwin' });
    assert.match(mac, /lsof -iTCP/);
    assert.doesNotMatch(mac, /findstr LISTENING/);
});

test('有地址时不再要求 AI 查 ipconfig，给筛选后的地址并限制线路数', () => {
    const text = buildAiCollectPrompt(dockerEnv);
    assert.match(text, /下面是导航页主机\*\*已筛选\*\*的地址/);
    assert.match(text, /1\. 局域网：http:\/\/10\.0\.0\.142/);
    assert.match(text, /2\. Tailscale：http:\/\/100\.119\.168\.108/);
    assert.match(text, /最多再加 2 条/);
    assert.match(text, /不要为每个网卡各写一条线路/);
    assert.doesNotMatch(text, /用 ipconfig \/ ifconfig \/ ip addr 查局域网地址/);
});

test('源码环境：目标文件仍是 HTML/data/links.json，并说明不要改 .default', () => {
    const text = buildAiCollectPrompt({
        categories: [], selfPort: '8899', platform: 'linux', deployment: 'source',
        projectPath: '/opt/lnp', targetFile: '/opt/lnp/HTML/data/links.json', linkCount: 12
    });
    assert.match(text, /源码直接运行/);
    assert.match(text, /目标文件：\/opt\/lnp\/HTML\/data\/links\.json/);
    assert.match(text, /不要写 HTML\/data\/links\.json\.default/);
    assert.doesNotMatch(text, /部署方式：Docker 容器/);
});

test('完全没有环境信息时，退回三平台命令与数据目录优先级', () => {
    const text = buildAiCollectPrompt();
    assert.match(text, /导航页所在机器：平台未探测到/);
    assert.match(text, /LNP_DATA_PATH/);
    assert.match(text, /LNP_DATA_DIR/);
    assert.match(text, /HTML\/data\/links\.json/);
    assert.match(text, /netstat -ano/);
    assert.match(text, /ss -tlnp/);
    assert.match(text, /lsof -iTCP/);
});

test('已有分类按出现顺序去重后注入，且不再列进参考分类', () => {
    const text = buildAiCollectPrompt({ categories: ['管理面板', '媒体', '管理面板', '  ', '监控'] });
    assert.match(text, /当前导航页里已有这些分类/);
    assert.match(text, /管理面板、媒体、监控/);
    assert.doesNotMatch(text, /管理面板、媒体、管理面板/);
    const referenceLine = text.split('\n').find(line => line.includes('参考分类（现有分类都不合适时才用）')) || '';
    assert.ok(referenceLine.includes('媒体') === false);
    assert.ok(referenceLine.includes('密码管理'));
});

test('写入规则齐全：只追加、ID 递增、地址去重、url/urls 二选一、备份与校验', () => {
    const text = buildAiCollectPrompt(dockerEnv);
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

test('十个章节齐全，命令保留 \\t / \\n 转义', () => {
    const text = buildAiCollectPrompt(dockerEnv);
    const headings = text.split('\n').filter(line => line.startsWith('## '));
    assert.equal(headings.length, 10);
    assert.ok(headings[0].includes('先读：边界'));
    assert.ok(headings[1].includes('导航页给的信息'));
    assert.ok(headings[4].includes('命名与分类'));
    assert.ok(headings[6].includes('写入目标文件'));
    assert.ok(headings[8].includes('回报格式'));
    assert.ok(headings[9].includes('硬性约束'));
    assert.ok(text.includes('{{.Names}}\\t{{.Ports}}'));
    assert.ok(text.includes('%{http_code} %{content_type}\\n'));
});

test('版本号可选注入，长度适合直接复制', () => {
    assert.match(buildAiCollectPrompt({ version: '1.53.0' }), /v1\.53\.0/);
    assert.doesNotMatch(buildAiCollectPrompt({ version: '' }), /v1\.53\.0/);
    for (const length of [
        buildAiCollectPrompt({ categories: CATEGORY_FALLBACK }).length,
        buildAiCollectPrompt(dockerEnv).length
    ]) {
        assert.ok(length > 2500 && length < 9000, '提示词长度异常：' + length);
    }
});

test('API 模式：目标导航页与令牌写死，不再要求文件路径与备份', () => {
    const text = buildAiCollectPrompt({
        ...dockerEnv,
        mode: 'api',
        apiBase: 'http://100.119.168.108:8080',
        apiToken: 'tok_test_123'
    });
    assert.match(text, /结果写入地址（\*\*只用于最后一步 POST\*\*，不要用它扫描、探测或登录）/);
    assert.ok(text.includes('1. http://100.119.168.108:8080'));
    assert.match(text, /鉴权令牌：tok_test_123/);
    assert.match(text, /## 六、通过 API 写入/);
    assert.match(text, /\/api\/links\/import/);
    assert.match(text, /Authorization: Bearer tok_test_123/);
    assert.doesNotMatch(text, /links\.json\.bak/);
    assert.doesNotMatch(text, /## 六、写入目标文件/);
    assert.match(text, /## 七、确认结果/);
});

test('API 模式缺令牌、或显式选择 file 时回退本地文件', () => {
    const noToken = buildAiCollectPrompt({ ...dockerEnv, mode: 'api', apiBase: 'http://x:8080' });
    assert.match(noToken, /## 六、写入目标文件/);
    assert.match(noToken, /links\.json\.bak/);

    const fileMode = buildAiCollectPrompt({
        ...dockerEnv, mode: 'file', apiBase: 'http://x:8080', apiToken: 'tok'
    });
    assert.match(fileMode, /## 六、写入目标文件/);
    assert.doesNotMatch(fileMode, /## 六、通过 API 写入/);
});

test('API 模式：多个地址按顺序列出，curl 使用第一个', () => {
    const text = buildAiCollectPrompt({
        ...dockerEnv,
        mode: 'api',
        apiBases: ['http://10.0.0.142:8080', 'http://100.119.168.108:8080', 'http://desktop.tail.ts.net:8080'],
        apiToken: 'tok'
    });
    assert.ok(text.includes('1. http://10.0.0.142:8080'));
    assert.ok(text.includes('2. http://100.119.168.108:8080'));
    assert.ok(text.includes('3. http://desktop.tail.ts.net:8080'));
    assert.ok(text.includes('POST "http://10.0.0.142:8080/api/links/import"'));
    assert.ok(text.includes('换环境块里列出的其他地址'));
});

test('边界声明在最前：盘点对象是本机，导航页地址只用于写入，禁止连接服务器扫描', () => {
    const text = buildAiCollectPrompt({
        ...dockerEnv,
        mode: 'api',
        apiBase: 'http://10.0.0.142:8080',
        apiToken: 'tok_test'
    });
    // 关键措辞必须存在且出现在环境信息之前——AI 往往只读前几段
    assert.ok(text.includes('## 零、先读：边界'));
    assert.ok(text.indexOf('## 零、先读：边界') < text.indexOf('## 一、导航页给的信息'));
    assert.ok(text.indexOf('盘点对象是你执行命令的这台机器') < text.indexOf('结果写入地址'));
    assert.ok(text.includes('不是导航页服务器'));
    assert.ok(text.includes('只用于最后一步 POST 写入结果'));
    assert.ok(text.includes('不要连接导航服务器做扫描、登录或远程操作'));
    assert.ok(text.includes('device 字段填**你运行命令的这台机器**的主机名'));
    // 旧措辞会诱导 AI 把导航服务器当扫描目标，不能再出现
    assert.ok(!text.includes('宿主机：'));
    assert.ok(!text.includes('device 统一填'));
    assert.ok(!text.includes('目标导航页（任选一个能访问的地址'));
});

test('文件模式同样按本机主机名填 device，不要求连接导航页主机', () => {
    const text = buildAiCollectPrompt({ ...dockerEnv, mode: 'file' });
    assert.ok(text.includes('device 字段填**你运行命令的这台机器**的主机名'));
    assert.ok(text.includes('只有你确认与导航页是同一台机器时才参考'));
    assert.ok(!text.includes('device 统一填'));
});
