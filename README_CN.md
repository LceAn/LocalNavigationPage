# 本地导航页 Local Navigation Page

[![Version](https://img.shields.io/badge/Version-1.69.0-blue)]()
[![License](https://img.shields.io/badge/License-Apache--2.0-green)]()
[![Tests](https://img.shields.io/badge/Tests-339-brightgreen)]()
[![Dependencies](https://img.shields.io/badge/Dependencies-0-success)]()

**AI 时代的局域网主页。** 零依赖、零构建——网站、AI 模型、MCP 服务器、Skills,全部收进一个导航页。

[English](README.md) | [文档目录](docs/) | [API 与 MCP](docs/API.md)

---

## 为什么做这个项目

AI 时代改变了"主页"的定义。你不再只有网站——本机跑着 Ollama 模型、AI 助手连着 MCP 服务器、Skills 目录里存着技能、局域网里还有十几个服务。这个页面把它们统一收纳,并赋予智能。

### 与主流导航页对比

| 功能 | Homepage / Homarr / Dashy | 本项目 |
|------|:---:|:---:|
| **AI 模型看板** — 自动发现 Ollama / LM Studio / vLLM 模型,查看规格,复制 SDK 配置 | – | ✅ |
| **MCP & Skills 目录** — MCP 服务器和 Skills 作为磁贴展示,点击查看详情 | – | ✅ |
| **智能多线路** — 每条链接可配局域网/公网/隧道地址,主线路断开自动切换 | – | ✅ 全自动 |
| **本地服务扫描** — `npm run scan` 一条命令发现机器上所有服务 | – | ✅ 含 Docker 集成 |
| **REST API + MCP Server** — 通过 API 或 AI 助手管理链接 | – | ✅ |
| **多端同步** — 基于服务器的配置共享 | – | ✅ |
| **零依赖** — 无 npm install、无构建步骤 | – | ✅ |
| **完全离线** — 字体、图标、PWA 缓存全部本地化 | – | 部分 |

## 快速开始

```bash
git clone https://github.com/LceAn/LocalNavigationPage.git
cd LocalNavigationPage
npm run serve
```

打开 `http://127.0.0.1:8080` 即可。

**首次部署?一键扫描本机所有服务:**

```bash
npm run scan -- --deep        # 发现服务 + AI 模型 + MCP 端点
npm run scan -- --merge       # 合并进导航页
```

### 一键安装（免 Docker）

**Linux / macOS:**
```bash
curl -fsSL https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.sh | bash
```

**Windows（PowerShell 5.1 及以上）:**
```powershell
# install.ps1 以带 BOM 的 UTF-8 保存（Windows PowerShell 5.1 需要它），irm 会保留这个标记，所以先去掉
iex ((irm https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.ps1).TrimStart([char]0xFEFF))
```

自动检测操作系统、检查 Node.js 18+、注册后台服务（Linux 的 systemd 用户服务 / macOS 的 launchd / Windows 的登录自启脚本）并立即启动。安装、启动、停止都以「端口真的有应答」为准，不会只打印一句成功。

选项在各平台都是环境变量：`INSTALL_PORT`、`INSTALL_DIR`、`INSTALL_MODE=offline`、`OFFLINE_PACKAGE`、`LNP_REPO_URL`（走镜像）。Windows 上同名选项也可以当参数用（`-Port`、`-InstallDir`……）。

```bash
# Linux / macOS：指定端口和目录
curl -fsSL https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.sh | INSTALL_PORT=9000 INSTALL_DIR=/opt/lnp bash
```

```powershell
# Windows：指定端口和目录
$env:INSTALL_PORT = 9000; $env:INSTALL_DIR = 'D:\lnp'
iex ((irm https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.ps1).TrimStart([char]0xFEFF))
```

**离线安装**（内网环境）——在有网的机器上点仓库的 **Download ZIP**（或自己把项目目录打成 zip / tar），拷贝到目标机器：

```bash
INSTALL_MODE=offline OFFLINE_PACKAGE=./LocalNavigationPage-main.zip bash install.sh
# 当前目录只有一个压缩包时，直接 bash install.sh 也可以
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Mode offline -OfflinePackage .\LocalNavigationPage-main.zip
```

重复安装会保留 `HTML/data` 下的数据。端口被占用时什么都不会注册，正在运行的服务也不会被动——换个端口重新执行即可。

### 服务生命周期管理

```bash
node scripts/manage.mjs install     # 注册并启动（systemd 用户服务 / launchd / 登录自启脚本）
node scripts/manage.mjs status      # 运行状态、端口、PID、日志
node scripts/manage.mjs start      # 启动
node scripts/manage.mjs stop       # 停止
node scripts/manage.mjs restart    # 重启
node scripts/manage.mjs update     # git pull --ff-only，服务在运行则重启
node scripts/manage.mjs logs       # 查看日志
node scripts/manage.mjs uninstall  # 卸载（保留项目文件和数据）
```

安装时指定的端口会被记住（`logs/service.json`），之后的命令不必再带 `--port`。没有 systemd 的 Linux（WSL、容器）退化为后台进程，不会自启。

### Docker

通用部署（数据挂 `HTML/data`）：

```bash
docker compose up -d --build
```

**本机长期运行（与源码开发隔离）**——日常用这个：

```bash
cp .env.example .env    # 填 LNP_DATA_PATH（宿主机数据目录）与端口
npm run docker:up       # 构建并启动，等健康检查通过才返回
npm run docker:update   # 代码更新后重建并重启，数据保留
npm run docker:status   # 容器状态
npm run docker:logs     # 跟随日志
```

数据落在 `.env` 指定的宿主机目录，不碰 `HTML/data`。`docker:up` / `docker:update` 会顺手生成宿主机网络快照 `host-network.json`，容器据此在「设置 → 服务」展示真实的局域网 / Tailscale 地址（容器里通常只有 Docker 网桥，看不到这些；IP 变了跑 `npm run host-network` 刷新即可）。容器内的「本机服务扫描」只能看到容器自身，收集宿主机服务请在宿主机执行 `npm run scan -- --merge`（会自动写入该目录），或使用设置里的「AI 收集」。

### HTTP API

外部脚本与 AI 可以不碰数据文件，直接通过 HTTP 写入：

- **设置 → API** 查看访问令牌、可达地址与端点
- `POST /api/links/import` 批量导入：只增不删、任意地址重复自动跳过、服务端分配 ID
- 写接口需要 `Authorization: Bearer <token>`；同源页面请求自动放行
- 令牌首次启动生成，存于数据目录 `api-token.json`（0600）；也可用 `LNP_API_TOKEN` 环境变量覆盖
- 读接口（`GET /api/links`、`GET /api/config`）保持开放；导航页本身没有登录，只适合局域网 / Tailscale 内使用

```bash
curl -sS -X POST "http://10.0.0.142:8080/api/links/import" \
  -H "Authorization: Bearer $LNP_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @services.json
```

设置里的「AI 收集」默认就使用这条链路：AI 在任意电脑上扫描完，把服务清单 POST 回来即可，不需要访问服务器文件系统。

## AI 时代功能

### AI 模型看板

指向本地 AI 服务,自动发现正在运行的模型:

- **Ollama** — 列出所有已拉取的模型(大小/家族/参数量/量化等级)
- **OpenAI 兼容** (LM Studio / vLLM / One API / OpenRouter) — 枚举 `/v1/models`
- 点击任意模型查看完整规格,一键复制 OpenAI SDK 配置(`base_url` + `model`)或 `curl` 测试命令

### MCP & Skills 一等公民

MCP 服务器和 Skills 不是普通书签,而是结构化的目录条目:

- **统一磁贴** — MCP、Skills、网站并排展示在导航抽屉中
- **类型筛选** — 一键筛选 网站 / AI / MCP / Skills
- **详情视图** — 点击 MCP 服务器查看工具列表、连接信息、配置
- **自动发现** — `npm run catalog` 扫描 MCP 配置与 Skills 目录
- **统一搜索** — 启动器(`Ctrl+K`)跨所有类型同时搜索

### 智能多线路

每条链接可配置多个地址,自动路由:

```json
{
  "name": "NAS 管理",
  "urls": [
    { "address": "http://192.168.1.100:5000", "label": "内网", "priority": 1 },
    { "address": "https://nas.tailnet.ts.net", "label": "Tailscale", "priority": 2 }
  ]
}
```

主地址不可达时,智能选路自动切换到最快的可用线路。彩色徽标(绿 = 内网,蓝 = 公网,紫 = 隧道)标识当前路由。

### REST API + MCP Server

```bash
curl http://127.0.0.1:8080/api/links
curl -X POST http://127.0.0.1:8080/api/links \
  -H "Content-Type: application/json" \
  -d '{"name":"Grafana","url":"http://192.168.1.100:3000","category":"监控"}'
```

或直接接入 AI 助手:

```json
{
  "mcpServers": {
    "local-navigation-page": {
      "command": "node",
      "args": ["path/to/LocalNavigationPage/scripts/mcp-server.mjs"]
    }
  }
}
```

然后说:*"添加一个 Kibana 链接,端口 5601,分组是监控"*——完成了。

详见 [docs/API.md](docs/API.md)。

## 核心功能

<details>
<summary><b>导航与链接</b></summary>

- 紧凑网格磁贴(图标 + 名称 + 标签),悬浮显示完整信息
- 拖拽排序;分组支持名称/数量/手动三种排序模式
- 右键菜单(复制地址/小窗打开/按线路直达/编辑)
- 键盘操作:`Ctrl+K` 启动器、`/` 聚焦搜索、方向键导航磁贴;所有键位均可自定义(录制/清除/还原)
- 内网/公网视觉区分(色环 + 徽标)
- 在线状态探测(可配频率,悬停显示延迟)

</details>

<details>
<summary><b>搜索</b></summary>

- 多引擎(百度/Google/必应开箱即用,完全自定义)
- 引擎按钮三种形态:全部显示 / 只显示当前(点击展开)/ 隐藏(回车用默认)
- `/前缀 关键词` 直达(`/g 词` → Google)
- 启动器跨链接、分组、标签、URL、搜索历史统一搜索

</details>

<details>
<summary><b>外观</b></summary>

- 日/夜模式,8 组预设主题色,自定义 CSS & JS
- 6 种时钟布局、6 种搜索框布局 + 5 种外观(玻璃/纯色/描边/下划线/方角)、3 档密度
- 快捷方式面板:卡片网格 / 紧凑列表 / 图标磁贴,可搭配玻璃 / 纯色 / 无框三种材质
- 天气动画(雨/雪/云,强度与实际天气匹配);昼夜感知——晴朗夜晚自动换成月亮与星空
- PWA 可安装,完全离线(字体与图标全本地化)
- 空白区域手势:默认单击展开/收起快捷方式,单击与双击动作均可配置

</details>

<details>
<summary><b>数据与同步</b></summary>

- 浏览器本地存储(无需服务器)
- 可选多端同步(`npm run serve`)
- 导入/导出完整备份;导入前自动下载当前配置
- 书签 HTML 导入/导出(Chrome/Firefox/Edge 兼容)
- 9 项一键数据管理操作

</details>

<details>
<summary><b>服务扫描器</b></summary>

- `npm run scan` 发现所有监听端口
- Docker 集成(容器名直接成为服务名)
- 多端口去重(一个服务一条链接,不是一个端口一条)
- AI 模型发现(`--deep`)—— Ollama & OpenAI 端点
- MCP 端点探测(`/mcp`、`/sse`、`/api/mcp`)
- 系统服务过滤;`--merge`、`--json`、`--host` 参数

</details>

## 开发

```bash
npm test               # 339 项单元测试
npm run validate       # JSON / 资源 / 语法 / 版本一致性校验
npm run serve          # 开发服务器 + REST API
npm run scan -- --deep # 服务扫描(含 AI/MCP 发现)
npm run catalog        # MCP/Skills 目录扫描
npm run mcp            # MCP 服务器(stdio JSON-RPC)
```

## 文档

| 文档 | 说明 |
|---|---|
| [更新日志](docs/CHANGELOG.md) | 完整版本历史 |
| [API 与 MCP](docs/API.md) | REST 接口 + MCP 服务器配置 |
| [数据格式](docs/SCHEMA.md) | 数据结构说明 |
| [部署指南](docs/DEPLOY.md) | 认证、HTTPS、部署加固 |
| [安全策略](SECURITY.md) | 私有数据保护 |
| [English](README.md) | 英文文档 |

## 许可

[Apache License 2.0](LICENSE)
