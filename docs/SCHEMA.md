# 数据格式说明(SCHEMA)

浏览器偏好与导航配置草稿存于浏览器 `localStorage` 的单一容器 **`lnp:settings`**(JSON 对象,`schemaVersion: 2`),随「设置 → 数据 → 导出完整配置」导出为带元数据的备份文件。本文档描述各字段的含义与格式,供手工编辑备份或程序化迁移参考。

## links(链接数组)

链接可存于 `lnp:settings.navigationLinks`(页面运行格式)或备份文件的顶层 `links` 字段(导出格式),结构相同。

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `ID` | number | ✓ | 唯一正整数;重复/非法时自动顺延 |
| `name` | string | ✓ | 显示名称(缺省「未命名」) |
| `category` | string | ✓ | 所属分组(缺省「未分类」) |
| `tag` | string | – | 标签小签(磁贴名称下方) |
| `url` | string | 二选一 | 单地址(兼容旧格式；显式 `urls` 数组保留标签与优先级) |
| `urls` | array | 二选一 | 地址数组，支持单地址与多地址，按 `priority` 升序选择首选 |
| `urls[].address` | string | ✓ | 地址,强制 http/https/mailto/tel/ftp/file 白名单 |
| `urls[].label` | string | – | 地址标签(如「内网」「公网」;含关键词会参与网络类型判定) |
| `urls[].priority` | number | – | 优先级,小的为首选 |
| `description` | string | – | 一句话说明(≤120 字),卡片名称下方最多两行;磁贴布局不显示 |
| `hostId` | string | – | 所属主机 ID，指向 `settings.hosts[].id`；卡片显示主机名称，改名不影响关联 |
| `device` | string | – | 旧字段（≤80 字），1.58 之前存主机名；读取时作为主机匹配兜底，写入时由服务端迁移为 `hostId` |
| `thumbnail` | string | – | 缩略图 / 自定义图标 URL（手动填写优先级最高）；`s0.wp.com` 自动截图仅作为公网回退 |
| `kind` | string | – | `site` / `service` / `ai` / `mcp` / `skill`；`service` 为端口服务，见下表 |

### 端口服务（`kind: "service"`）

表示 MySQL、SSH、Redis 这类**没有网页地址**的监听端口。与网页入口共用 `links` 数组、
`settings.hosts` 主机注册表、`revision` 同步与 `POST /api/links/import`，不需要第二份数据文件。

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `port` | number | ✓ | 1–65535 整数；与 `hostId` + `protocol` 组成去重键 |
| `protocol` | string | – | `tcp`（默认）/ `udp` |
| `service` | string | – | 服务标识，如 `mysql` / `ssh` / `redis`；缺省按端口知识库推断 |
| `listen` | string | – | 收集时记录的绑定地址，如 `0.0.0.0` / `127.0.0.1` |
| `processName` | string | – | 进程线索（非敏感） |
| `source` | string | – | `scan` / `ai` / `manual`，谁发现的 |
| `state` | string | – | `listen` / `online` / `offline` / `unknown` |
| `lastSeen` | string | – | 最后发现时间（ISO） |
| `credentialRef` | string | – | **外部密码管理器引用**（1Password / Bitwarden 深链，或 https URL），只做链接展示 |
| `credentialHint` | string | – | 非敏感提示，如「账号 root」「条目名 prod-db」 |

**安全约定（重要）**：这个内部系统可能被局域网内任意设备打开，因此**不提供任何密码字段**。
`normalizeLink` / `validateSharedConfig` / 浏览器 `normalizeLinks` 只保留白名单字段，
`password` / `token` / `apiKey` / `secret` / `privateKey` 等键一律剥离；AI 收集提示词也硬性禁止写入凭据。
详情弹窗的「连接命令」只有 `<用户名>` 等占位符，`POST /api/service/inspect` 只对**已登记条目**做 TCP 握手
（不读取 banner、不接受任意 host/port，防 SSRF）。

## hosts(主机注册表，`settings.hosts`)

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | ✓ | `h_` + 8 位；链接只认它，改名不变 |
| `name` | string | ✓ | 显示名称，可改成「主力台式机」等；≤40 字 |
| `hostname` | string | – | 扫描时自动登记的主机名（如 `DESKTOP-70HO5SO`），作为再扫描时的匹配依据；≤80 字 |
| `createdAt` / `updatedAt` | string | – | ISO 时间戳 |

同一主机名重复出现会复用同一条记录；改名后仍能按 `hostname` 找回。确实出现两条记录时，用设置里的「合并到…」把服务转过去再删除空壳。旧的 `device` 字符串在服务启动、`npm run hosts:migrate` 或设置页「从链接补建」时自动登记成主机。

### 网络类型判定(getUrlChoiceMeta)

判定**以主机名为准**,`label` 只在主机名无法区分时做人工补充(例如公网域名标「内网」):

- **tunnel(隧道,紫)**:主机名为 `*.ts.net` / `*.tailscale.net`,或 IPv4 落在 `100.64.0.0/10`、IPv6 落在 `fd7a:115c:a1e0::/48`(Tailscale);否则 label 含 tailscale / zerotier / wireguard / vpn / 隧道 / 内网穿透 / frp
- **local(内网,绿)**:主机名为 localhost / `.local` / `.lan` / `.home.arpa` / `127.x` / `10.x` / `172.16-31.x` / `192.168.x` / `169.254.x` / `::1` / `fe80::` / `fc00::/7`(ULA) / IPv4-mapped IPv6;否则 label 含「内网/本地/局域/local/lan」(lan 按独立词匹配,避免 Landing 误判)
- **remote(公网,灰蓝)**:其余

主机名优先级高于 label:私网 IP 即使标了「Tailscale」仍是内网;`*.ts.net` 即使标了「内网」仍是隧道。

## settings(设置容器,导出文件顶层 `settings` 字段)

即 `lnp:settings` 的快照。常用键(均为可选,缺省走默认值):

| 键 | 类型 | 说明 |
|---|---|---|
| `theme` / `darkMode` | string | `light/dark/auto` / `enabled/disabled`(旧键,兼容) |
| `customPrimary` | string | 主题色预设 id(indigo/violet/teal/green/orange/pink/red/blue) |
| `customCss` / `customJs` | string | 自定义 CSS / JS(页面加载时注入/执行) |
| `navigationLinks` | array | 见上 `links` |
| `customCategories` | array | 自定义分组名(无链接的空分组) |
| `groupSortMode` | string | `name` / `count` / `custom` |
| `customCategoryOrder` | array | 手动排序时的分组名顺序 |
| `probeIntervalMs` | number | 状态探测间隔毫秒(0 = 关闭,默认 60000) |
| `smartRouting` | boolean | 旧配置兼容字段，自动模式已统一按实测延迟选路 |
| `defaultSearchEngine` | string | 默认搜索引擎名 |
| `homeDesk` | object | `desktop` 和 `phone` 两个独立的桌面布局，见下文。仅当前浏览器保存 |
| `searchLayout` | string | 搜索框布局：`default` / `left-rail` / `right-rail` / `top-bar` / `bottom-bar` / `hero`，按浏览器保存 |
| `weatherCity` / 单位键 | string | 天气城市与 °C/°F |
| `displaySettings.clockStyle` | string | 时间字体：`default` / `bold` / `mono` / `outline` / `stacked` / `light`，按浏览器保存 |
| `displaySettings.clockLayout` | string | 时间布局：`default` / `right-rail` / `hero` / `watermark` / `corner`，按浏览器保存 |
| `displaySettings.weatherEffects` | boolean | 全屏天气特效，默认 true，跟随 `displaySettings.weatherCity` 的首个城市，按浏览器保存 |
| `weatherAtmosphereHistory` | object | 当前城市最近一次有效观测的 `city`、`temperatureC`、`at`、`coldUntil`，用于检测六小时内至少 5°C 的降温 |
| `collapsedSections` | array | 设置面板已折叠的 section id |
| `collapsedCategories` 相关 | mixed | 首页分组折叠状态 |
| `recentLinks` / `linkVisitCounts` | object | 最近使用时间戳 / 访问计数 |
| `customPrimary` | string | 主题色预设 id(indigo/violet/teal/green/orange/pink/red/blue) |
| `customCss` / `customJs` | string | 自定义 CSS / JS(页面加载时注入/执行) |
| `probeIntervalMs` | number | 状态探测间隔毫秒(0 = 关闭,默认 60000) |
| `smartRouting` | boolean | 旧配置兼容字段，自动模式已统一按实测延迟选路 |
| `groupSortMode` | string | `name` / `count` / `custom` |
| `customCategoryOrder` | array | 手动分组排序的分组名顺序 |
| `customTileOrder` | object | 首页磁贴手动排序(按分组名 → ID 数组) |
| `linkIconMode` | string | 卡片图标来源：`auto`(默认，服务自身 Logo 优先) / `service`(仅服务自身) / `legacy`(旧行为) / `letter`(仅首字母) |
| `faviconProvider` | string | 在线图标回退服务：`google` / `duckduckgo`（仅公网域名，服务自身取不到时使用） |
| `shortcutSearchMode` | string | 快捷方式搜索框：`merged`(并入首页主搜索框，默认) / `separate`(面板内独立) |
| `shortcutSearchEnter` | string | 合并模式回车行为：`open-first`(打开首个匹配，默认) / `web`(仍搜网页) |
| `defaultExpandFirst` | boolean | 加载后滚动定位到首个分组 |
| `siteTitle` | string | 自定义站点标题(默认「我的导航」) |
| `topButtonSettings` | object | 顶栏按钮配置(system 开关 + customButtons 数组) |
| `customButtons[].icon` | string | `ri-xxx` 字体类名或 `iconify:集合:名称` |
| `lastUsedLinkUrls` | object | 多地址链接「记住的地址」 |

未知键在导入时被忽略(白名单合并),因此手工加入的自定义键不会破坏兼容性,但也不会被恢复。

## 自由桌面与私人组件

`homeDesk.desktop` 和 `homeDesk.phone` 分别记录当前站点的宽屏与窄屏布局。`enabled` 为是否启用，`grid` 使用 `4x4`、`5x5`、`4x6`、`6x4`、`8x6` 或 `12x6`。`rects` 以组件键保存从零开始的 `{ x, y, w, h }`，`gap` 可选 `tight`、`normal`、`wide`。`extras` 指定附加组件。`pinned` 记录已固定的组件键，旧布局缺少该字段时按空列表读取。

`looks` 按组件保存 `surface`、`scale`、`round`、`detail`、`align` 及可选的 `strength`。`strength` 缺省为标准，其他值为 `soft` 或 `solid`。`saved` 最多四个 `{ name, layout }`，布局快照不递归包含收藏。常规模式的字号 `clockSize` 独立于布局迁移。

单独导出的布局文件格式为 `{ "format": "lnp.home-desk", "version": 1, "layout": { ... } }`。文件和文本共用解析与白名单校验。只迁移当前桌面的网格、位置、附加组件、固定项、间距和卡片外观。手机导入大于五列的网格会重新排列成四列。

以下键属于单独的站点本地存储，不进入配置导出、布局迁移或服务器同步。

| 键 | 格式 |
| --- | --- |
| `lnp:desk:tasks` | 最多 80 项，含 `id`、`text`、`done`、可选的 `pinned` |
| `lnp:desk:notes`、`lnp:desk:notes-2`、`lnp:desk:notes-3` | 三个独立字符串，第一页沿用原键。当前页索引 `lnp:desk:noteIndex` 在 `sessionStorage` 中 |
| `lnp:desk:focus` | `minutes` 取 1 到 180 的整数，`left` 为剩余秒数，`until` 为运行时的截止毫秒时间戳 |
| `lnp:desk:countdown` | `{ name, date }`，日期采用本地日历的 `YYYY-MM-DD` |
| `lnp:desk:world` | 两个 IANA 时区名称 |

## catalog.json(MCP / 技能目录)

由 `npm run catalog` 生成,默认读取 `~/.workbuddy/mcp.json` 与 `~/.workbuddy/skills`,写入 `HTML/data/catalog.json`。该文件含本机端点与路径,已在 `.gitignore` / `.dockerignore` 中排除;仓库只保留 `catalog.json.default` 公开示例。

| 字段 | 类型 | 说明 |
|---|---|---|
| `_meta` | object | 生成时间、来源、数量统计 |
| `mcpServers[].name` | string | 服务名 |
| `mcpServers[].transport` | string | `stdio` / `http` / `sse` |
| `mcpServers[].url` | string | HTTP 端点(stdio 为空) |
| `mcpServers[].command` / `args` | string / array | stdio 启动命令(敏感参数已打码) |
| `mcpServers[].envKeys` / `headerKeys` | array | 凭据键名,**不含值** |
| `mcpServers[].tools` | number | 工具数(可选) |
| `skills[].name` / `description` | string | 技能名与描述(取自 SKILL.md frontmatter) |
| `skills[].category` / `tags` | string / array | 分类与标签(可选) |
| `skills[].path` | string | 技能目录(家目录以 `~` 缩写) |
| `skills[].enabled` | boolean | 是否启用(当前扫描默认 true) |

## 安全约定

- 公开仓库中的 `HTML/data/links.json` 只含虚构示例;真实内网地址仅存浏览器或部署卷
- 协议白名单在数据规范化与渲染两层强制执行,详见 [SECURITY.md](../SECURITY.md)


## 服务器配置

`links.json` 保存 `{links, settings}`，共享分类与排序位于 `settings`。`GET /api/config` 额外返回 `revision`，发布时通过 `If-Match` 传回。浏览器的 `networkMode` 为 `auto` / `local` / `tunnel` / `remote`，分别表示自动、本地网络优先、内网穿透优先和公网优先。该偏好按浏览器保存。


## 可编辑目录入口（1.19.0）

`links[].kind` 区分 `site` / `ai` / `mcp` / `skill`。MCP 与 Skill 的 `copyValue` 保存点击复制的命令或路径，并可与网页地址同时保存。仅复制型入口使用空 `urls` 数组。`catalogKey` 将用户编辑的条目与扫描目录关联，浏览器优先展示编辑版本。`enabled: false` 会让入口从抽屉、搜索结果与最近使用中隐藏，但设置中保留并可恢复。`settings.hiddenCatalogKeys` 保存已删除扫描入口的标识。

浏览器通过 `navigationServerBase` 保存最近确认的服务器版本，通过 `navigationDirty` 标记未同步草稿。主题、访问线路和访问记录继续按设备保存。
