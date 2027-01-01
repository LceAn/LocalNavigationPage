# 本地导航页 Local Navigation Page

[![Version](https://img.shields.io/badge/Version-1.102.0-blue)]()
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Tests](https://img.shields.io/badge/Tests-517-brightgreen)]()
[![Dependencies](https://img.shields.io/badge/Dependencies-0-success)]()
[![Docker](https://img.shields.io/badge/Docker-Supported-2496ED?logo=docker)]()
[![CI](https://github.com/LceAn/LocalNavigationPage/actions/workflows/validate.yml/badge.svg)](https://github.com/LceAn/LocalNavigationPage/actions/workflows/validate.yml)

**AI 时代的局域网主页。** 零依赖、零构建——网站、AI 模型、MCP 服务器、Skills，以及对外的端口服务，全部收进一个导航页；监控面板还能直接嵌在页面里。

[English](README.md) · 简体中文

[文档目录](docs/) · [API 与 MCP](docs/API.md)

---

## 为什么做这个项目

AI 时代改变了"主页"的定义。你不再只有网站——本机跑着 Ollama 模型、AI 助手连着 MCP 服务器、Skills 目录里存着技能、局域网里还有十几个服务，再加上一堆从来没有网页界面的端口（数据库、SSH、消息队列）。这个页面把它们统一收纳，并赋予智能。

### 与主流导航页对比

| 功能 | Homepage / Homarr / Dashy | 本项目 |
|------|:---:|:---:|
| **AI 模型看板** — 自动发现 Ollama / LM Studio / vLLM 模型，查看规格，复制 SDK 配置 | – | 支持 |
| **MCP & Skills 目录** — MCP 服务器和 Skills 作为磁贴展示，点击查看详情 | – | 支持 |
| **智能多线路** — 每条链接可配局域网 / 公网 / 隧道地址，主线路断开自动切换 | – | 支持，全自动 |
| **本地服务扫描** — `npm run scan` 一条命令发现机器上所有服务 | – | 支持，含 Docker 集成 |
| **端口服务盘点** — MySQL / SSH / Redis 等非网页服务，实时 TCP 状态，凭据只存引用不存密码 | – | 支持 |
| **自定义视图标签** — 隐藏、排序，或把监控面板（Uptime Kuma…）直接嵌进面板 | – | 支持 |
| **打开方式** — 每条链接可选新标签页或当前页面 | – | 支持 |
| **REST API + MCP Server** — 通过 API 或 AI 助手管理链接 | – | 支持 |
| **多端同步** — 基于服务器的配置共享 | – | 支持 |
| **零依赖** — 无 npm install、无构建步骤，单个 Node 进程 | – | 支持 |
| **完全离线** — 字体、图标、PWA 缓存全部本地化 | – | 部分 |

## 快速开始

```bash
git clone https://github.com/LceAn/LocalNavigationPage.git
cd LocalNavigationPage
npm run serve
```

打开 `http://127.0.0.1:8080` 即可。

**首次部署？一键扫描本机所有服务：**

```bash
npm run scan -- --deep        # 发现网页/端口服务 + AI 模型 + MCP 端点
npm run scan -- --merge       # 合并进导航页
```

### 一键安装（免 Docker）

**Linux / macOS：**
```bash
curl -fsSL https://raw.githubusercontent.com/LceAn/LocalNavigationPage/main/install.sh | bash
```

**Windows（PowerShell 5.1 及以上）：**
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

指向本地 AI 服务，自动发现正在运行的模型：

- **Ollama** — 列出所有已拉取的模型（大小 / 家族 / 参数量 / 量化等级）
- **OpenAI 兼容**（LM Studio / vLLM / One API / OpenRouter）— 枚举 `/v1/models`
- 点击任意模型查看完整规格，一键复制 OpenAI SDK 配置（`base_url` + `model`）或 `curl` 测试命令

### MCP & Skills 一等公民

MCP 服务器和 Skills 不是普通书签，而是结构化的目录条目：

- **统一磁贴** — MCP、Skills、网站并排展示在导航抽屉中
- **类型筛选** — 一键筛选 网站 / 端口服务 / AI / MCP / Skills（标签可自行配置）
- **详情视图** — 点击 MCP 服务器查看工具列表、连接信息、配置
- **自动发现** — `npm run catalog` 扫描 MCP 配置与 Skills 目录；网页端「重新收集」通过 `POST /api/catalog/scan` 触发同样的扫描
- **Skills 仓库托管** — 填一个 GitHub 仓库（设置 → 数据 → Skills 仓库），导航服务器自动拉取到 `/skills/…`，每个 `SKILL.md` 生成一张技能卡；其他设备拿到的就是可访问的导航地址，不再依赖某台电脑上的本地路径，私有仓库可填 Token
- **统一搜索** — 启动器（`Ctrl+K`）跨所有类型同时搜索

### 智能多线路

每条链接可配置多个地址，自动路由：

```json
{
  "name": "NAS 管理",
  "urls": [
    { "address": "http://192.168.1.100:5000", "label": "内网", "priority": 1 },
    { "address": "https://nas.tailnet.ts.net", "label": "Tailscale", "priority": 2 }
  ]
}
```

浏览器为每个服务独立测量 HTTP 响应时间。跨设备打开导航时，多地址入口会跳过指向访问者电脑的回环地址（如 `127.0.0.1`）。需要连接当前电脑时，可手动点击「仅本机」或固定该地址。只有回环地址的入口仍可手动打开。

未设置环境检测地址时，自动模式显示已测服务的响应中位数，每个默认地址只计算一次。给「家里」「公司」分别填写检测地址后，可查看各自的延迟。

### REST API + MCP Server

```bash
# REST API（内置于 npm run serve）
curl http://127.0.0.1:8080/api/links
curl -X POST http://127.0.0.1:8080/api/links \
  -H "Content-Type: application/json" \
  -d '{"name":"Grafana","url":"http://192.168.1.100:3000","category":"监控"}'
```

或直接接入 AI 助手：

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

然后说：*"添加一个 Kibana 链接，端口 5601，分组是监控"*——完成了。

详见 [docs/API.md](docs/API.md) 的完整参考。

## Homelab，不只是书签

### 端口服务盘点

并非每个服务都有网页界面。MySQL、SSH、Redis、PostgreSQL 等同样是一等条目：

- 扫描器识别常见非 HTTP 端口，记录协议、端口、绑定地址与进程线索
- 点击服务卡片看二级详情：实时 TCP 握手状态（只连接、不读 banner）、带 `<用户名>` 占位符的连接命令、密码管理器深链
- **不存任何密码**：只保存凭据引用（`onepassword://…` / `bitwarden://…`）和提示；API 对所有类型的条目统一剥离 `password` / `token` / `secret` / `apiKey` 等字段
- 服务端探测只针对已登记条目，忽略请求体里的 host / port

### 主机注册表

每条链接可归属一台主机（`hostId`）。主机改名一次，下面的服务全部跟随，不会脱钩。设置 → 导航 → 主机可查看「哪些服务跑在哪台设备上」，服务以可点击的胶囊列出。

### 自己做主的视图标签

快捷方式面板顶部的标签（全部 / 网站与服务 / 端口服务 / AI / MCP / Skills）可在 **设置 → 页面布局 → 视图标签** 里管理：

- 任意内置标签可隐藏、上移 / 下移；「全部」固定显示，永远回得去
- 可添加嵌入页面（名称 + http/https 地址，最多 8 个）：顶部多一个标签，点击后**在面板内**用 iframe 显示，不跳转、不新开窗口；切走即销毁，不会在后台偷偷加载
- 目标站点若设置 `X-Frame-Options` 或 CSP `frame-ancestors` 会显示拒绝页；Uptime Kuma 需要设置 `UPTIME_KUMA_DISABLE_FRAME_SAMEORIGIN=1` 并重启，界面提示里已写明

### 打开方式

设置 → 页面布局 → 快捷方式面板 → 打开方式：**新标签页**（默认）或**当前页面**。卡片、线路按钮、最近使用、主机服务、详情说明链接全部跟随，切换立即生效，无需刷新。

## 核心功能

### 编辑首页

点击图标网格的铅笔，或在首页空白处右键选择“编辑首页布局”。直接点组件修改，也可以用底栏恢复已隐藏的组件。**设置 → 界面 → 首页组件** 提供相同选项。整体排列支持经典居中、左对齐、搜索在上和左右分栏。主动选择整页预设时，悬浮时钟和搜索框回到页面内，分栏在窄屏上自动上下排列。布局偏好保存在当前浏览器里。

### 自由桌面与小组件

按 **Ctrl/⌘ + K** 查找网站、设备与 AI 服务。输入 **>** 或点 **操作**，可以按名称切换收藏布局，也可以进入首页编辑、组件库和网络环境。

选中组件后可以固定位置和大小、逐格调整，或从组件总览跳转到目标卡片。布局支持文件和文本迁移，应用前可以预览。迁移仅带走当前排列与卡片外观，链接、收藏列表和私人内容留在原处。

右键首页空白处选择 **自由桌面**，或在 **设置 → 界面 → 首页组件 → 布局** 启用。拖动组件左上角移动，拖动右下角缩放。选择时钟可预览 15 种表盘。常规首页也支持直接拖动时钟字号，原来的主题和排列会保留。

试试轻盈、专注、日程、服务四套模板，或保存自己的布局。九种小组件包含月历、待办、便签、专注计时、倒数日、世界时钟、时间进度、线路概览和 AI 工具箱。手机和桌面的网格分开保存。便签等个人内容只留在当前浏览器，详见[自由桌面使用说明](docs/HOME-DESK.md)。

### 外观与快捷面板

在 **设置 → 界面 → 主题与质感 → 界面主题** 点选预览图即可切换。**经典** 延续 1.98 的柔和渐变、横排小钟和紧凑图标，**晴海** 沿用 1.99 的海浪背景、大时钟和宽松布局。也可以在设置里搜索“旧版”或“新版”。

首次升级保留现有晴海外观和已保存的自定义设置。每套主题在当前浏览器分别记住背景、玻璃效果、主色和时间排列。浅色、深色或跟随系统的选择、组件可见性和图标样式在两套主题间共用。切换外观不会修改服务器上的链接、分组、Logo 或线路，也不会改变其他设备的界面。

点击底部箭头，在原页面展开快捷面板。筛选框、网络和设置吸附在顶部。窄屏上可左右滑动类型标签，也能用方向键移动焦点，右侧的默认线路选择始终可见。按 Esc 清除筛选，再按一次收起面板。

在天气组件编辑器中点 **刷新天气** 获取最新观测。当服务暂时离线时，最多保留两小时内同城同温标的天气文本，并标注缓存时间。离线缓存不会触发天气特效。

### 设置一览

设置分为四个区，常用入口如下：

- **导航** — 快捷方式、分组、主机、搜索引擎
- **界面** — 主题与质感、页面布局（快捷方式面板、视图标签、打开方式）、首页组件、通用与代码、交互与快捷键
- **首页** — 时间与日期、天气显示、站点信息、全屏天气特效、漂浮物
- **系统** — 数据（统计 / 导入导出 / 书签 / 服务收集）、清空与存储、网络与选路、服务、API、关于

在设置中按 `Ctrl / ⌘ + F` 搜索选项或快捷方式。输入 `NAS 公司` 可以同时匹配名称和线路。上下键选择，回车定位，`Esc` 退出查找并返回原页。

快捷方式可按分组、类型和启用状态组合筛选。点分组图标可以换图，点数量可以查看组内入口。标题栏显示共享配置的同步状态。

<details>
<summary><b>导航与链接</b></summary>

- 紧凑网格磁贴（图标 + 名称 + 标签）
- 固定高度卡片：描述超出时悬停滚动，而不是把卡片撑大；右侧线路竖栏最多显示三条，按实测延迟排序
- 服务自身 Logo 通过同源代理获取（白名单限制，不能抓任意地址），没有图标时回退首字母
- 每张卡片显示主机标识（服务跑在哪台机器），设置里有主机视图
- 拖拽排序；分组支持名称 / 数量 / 手动三种排序，可折叠且记住状态
- 最近使用、访问次数、右键菜单（复制地址 / 小窗打开 / 按线路直达 / 编辑）
- 键盘操作：`Ctrl+K` 启动器、`/` 聚焦搜索、方向键导航磁贴；所有键位均可自定义（录制 / 清除 / 还原）
- 内网 / 公网视觉区分（色环 + 徽标）
- 在线状态探测（可配频率，悬停显示延迟）

</details>

<details>
<summary><b>搜索</b></summary>

- 多引擎：内置百度、Google、必应，完全可自定义，支持 `/前缀 关键词` 直达（`/g 词` → Google）
- 引擎按钮三种形态：全部显示 / 只显示当前（点击展开）/ 隐藏（回车用默认）
- 启动器跨链接、分组、标签、URL、搜索历史统一搜索

</details>

<details>
<summary><b>外观</b></summary>

- 晴海和经典两套界面，浅色、深色或跟随系统，5 种背景、8 组主题色，自定义 CSS & JS
- 6 种时钟布局、6 种搜索框布局 + 5 种外观（玻璃 / 纯色 / 描边 / 下划线 / 方角）、3 档密度
- 快捷方式面板：用缩略图选择器在卡片网格 / 紧凑列表 / 图标磁贴之间切换，可搭配玻璃 / 纯色 / 无框三种材质
- 视图标签可隐藏、排序、嵌入页面；每条链接可选打开方式（新标签页 / 当前页面），见下文「Homelab，不只是书签」
- 天气动画（雨 / 雪 / 云，强度与实际天气匹配）；昼夜感知——晴朗夜晚自动换成月亮与星空
- PWA 可安装，完全离线（字体与图标全本地化）
- 空白区域手势：默认单击展开 / 收起快捷方式，单击与双击动作均可配置

</details>

<details>
<summary><b>数据与同步</b></summary>

- 浏览器本地存储（无需服务器）
- 多台设备同时新增时，服务、模型引用、组内顺序和本机线路偏好一起换号。不同组的修改独立合并。若同一项有冲突，点「刷新」会先保留本机草稿，再读取服务器版本。
- 可选多端同步（`npm run serve`）——链接、主机注册表与共享设置，按 revision 检查冲突
- 导入 / 导出完整备份；导入前自动下载当前配置
- 书签 HTML 导入 / 导出（Chrome / Firefox / Edge 兼容）
- 分类清理（链接 / 分组 / 搜索引擎 / 自定义按钮）与存储占用查看

</details>

<details>
<summary><b>服务扫描器</b></summary>

- `npm run scan` 发现所有监听端口——既有网页服务，也有 MySQL / SSH / Redis 这类非 HTTP 服务
- 四类收集：网页服务、端口服务、AI 端点、MCP + Skills
- Docker 集成（容器名直接成为服务名）
- 多端口去重（一个服务一条链接，不是一个端口一条）
- AI 模型发现（`--deep`）—— Ollama & OpenAI 端点
- MCP 端点探测（`/mcp`、`/sse`、`/api/mcp`）
- 系统服务过滤；`--merge`（写入 `.env` 指定的数据目录，Docker 部署同样适用）、`--json`、`--host` 参数
- 设置里的「AI 收集」会生成针对当前机器的提示词：在任意电脑上交给 AI，扫描完通过 HTTP API 回传即可

</details>

## 项目结构

```
HTML/js/                    # 31 个前端模块（零依赖）
scripts/                    # 服务端、扫描器、MCP 服务器、测试与校验
docker/                     # Nginx 配置与数据初始化
docs/                       # API、数据格式、部署、更新日志、打磨记录
```

## 开发

```bash
npm test               # 517 项单元测试
npm run validate       # JSON / 资源 / 语法 / 版本一致性校验
npm run serve          # 开发服务器 + REST API
npm run scan -- --deep # 服务扫描（含 AI/MCP 发现）
npm run catalog        # MCP/Skills 目录扫描
npm run mcp            # MCP 服务器（stdio JSON-RPC）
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

## 许可证

Apache License 2.0 — 详见 [LICENSE](LICENSE)。
