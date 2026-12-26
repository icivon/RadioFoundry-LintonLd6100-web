<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# RadioFoundry · Linton LD-6100

[简体中文](#zh) · [English](#en) · [Русский](#ru)

---

<a id="zh"></a>

## 简体中文

### 项目用途

**RadioFoundry · Linton LD-6100** 是面向 **Linton LD-6100** 手持电台（HR_C7000 + FD6818，2 MiB 程序 SPI NOR + 16 MiB 数据 SPI NOR）的独立单机型支持站。它把原本分散在 RadioFoundry 综合站点里的 LD-6100 相关资料与浏览器工具集中到一个轻量站点中：打开浏览器即可查看机型介绍、使用手册与真实屏幕截图，并在桌面 Chrome / Edge 中通过 Web Serial 直接读写电台。

站点主体沿用 **RadioFoundry** 标识与版权，贡献者标注 **BG2LNY**，以 MIT License 发布。所有串口数据与文件都在浏览器本地处理，不上传到任何服务器。

### 页面与路由

中文页面位于根路径，英文位于 `/en/`，俄文位于 `/ru/`（例如 `/en/flash`、`/ru/features`）；未知路径显示对应语言的 404 页面。旧链接中的 `?lang=zh-CN|en|ru` 会重定向到对应语言路径。

| 路由 | 页面 | 内容与状态 |
| --- | --- | --- |
| `/` | 机型首页 | 机型 Hero、核心规格、功能入口、状态标签、贡献者页脚 |
| `/features` | 功能介绍 | FM / DMR、双守候、卫星、Web Serial、CPS、键盘与硬件规格 |
| `/manual` | 使用手册 | 完整 23 章 RadioFoundry User Manual（英文 / 中文 / 俄文，俄文由英文手册翻译）：左侧章节树、正文、右侧页内目录、上一章 / 下一章，并保留 LD-6100 刷机、CPS 与工具快速入口 |
| `/flash` | 刷机与备份 | 连接与识别、备份打包、固件校验与写入、备份恢复、重启；练习模式完整流程与桌面烟测已通过，真机 Boot ROM 备份/写入/恢复/重启已通过 LD-6100 真机烟测（2026-12-26） |
| `/cps` | CPS 写频 | 常规设置、信号音/提示音设置区（RFKV）、信道、区域、联系人、RX 组、DTMF、APRS、DMR ID 数据库与问题检查；支持离线编辑、`.bin`/CSV/CHIRP CSV/qdmr YAML、撤销/重做、本地草稿、写入前差异摘要与 Web Serial 读写（CPS_FAST 优先，自动回退 CPS）；CPS_FAST 读取、差异写入、多表写入与重载、IDDB 读取/取消/写入/回读/清空、写入中取消与只读串口诊断已通过 LD-6100 真机烟测（2026-12-26） |
| `/tools` | 工具 | DMR ID 数据库在线导入（从 RadioID 获取，选择国家/地区或全部后直接连接电台写入格式 C；在线获取与导入过程均可中途取消；格式 C 导入及跨区 2 写入已通过真机烟测）、卫星 TLE（AMSAT 每日公报在线源，默认读取本站每日构建快照，也可填自定义在线源或导入本地文件；展示全部卫星，内置配置与 SatNOGS 频率目录按 NORAD ID 自动匹配 RX/TX/亚音并可修改，未匹配的卫星手工填写后下载 bundle 或写入电台，最多 10 颗；Web Serial 写入、回读与重启保持已通过真机烟测）、SHA-256 校验与固件检查 / 备份包解包、只读串口诊断 |
| `/screens` | 屏幕截图 | 电台预览 + 按分组展示的 160×128 真实固件截图（10 张基础画面 + 12 张其他主题/高亮色画面，各含 1x / 2x / 4x 整数倍副本）；勾选“同时显示其他配色与主题”后显示变体并标注主题/颜色 |
| `/about` | 关于 | RadioFoundry 品牌与版权、贡献者 BG2LNY、技术栈、三语说明、免责声明 |

### 核心功能

**刷机、备份与恢复（`/flash`）**

- 通过 K 头 CH340 编程线（UART0，115200 baud）连接：电台已运行刷机 stub 时直接附着，否则引导关机再开机由 Boot ROM 装载通用 stub。
- 自动识别固件类型（RadioFoundry / 原厂 / 空白 / 未知）、启动标志、应用区状态、codec 槽（`0x031E8000–0x03200000`）与 SPI NOR 芯片 ID。
- 备份程序 Flash（2 MiB，`0x03000000` 起）、校准页（8 KiB，数据 Flash `0x020000`，默认勾选、可取消；勾选完整数据 Flash 时按上游规则自动勾选并锁定，取消后恢复原选择）及可选的完整 16 MiB 数据 Flash（仅存档），生成带校验的 `LD6100_Backup_YYYY-MM-DD.zip` 备份包。
- 写入前校验固件大小、RadioFoundry 与 Linton LD-6100 标识以及 codec 槽有效性；只写有变化的 4 KB 扇区并逐扇区回读校验，应用起始扇区与启动标志最后写入。
- 从备份包恢复程序区（应用 + codec 槽 + 启动标志）；**恢复只写程序 Flash 与 codec 槽，绝不写回 16 MiB 数据 Flash（含 `0x020000` 校准页，校准页只读且仅备份存档），也不写 Boot ROM / bootloader**。
- 固件可信度：支持绑定发布清单（`rfoundry-release/1` / `odr-release/1`，校验板级、大小、SHA-256、写入范围、保护区和 codec profile），并校验 LD-6100 `ld6100-2307` codec 槽结构与哈希；无清单的本地构建标记为 dev。校验通过的 codec 会暂存到浏览器 IndexedDB（`rfoundry-flasher`）。
- 发布与更新：从 `data/releases.json` 读取 LD-6100 发布镜像并下载校验清单、SHA-256 与 codec；发布索引由 `scripts/sync-releases.mjs` 从独立固件仓库 `icivon/RadioFoundry-LintonLd6100` 的 GitHub Releases 同步（可通过 `--repo` 或 `GITHUB_REPOSITORY_RELEASES` 覆盖）。列表为空时仅隐藏发布选择器，不显示额外提示，仍可直接选择本地固件 `.bin`；`scripts/sync-releases.mjs` 已用本地模拟 GitHub API 端到端验证清单与镜像导入。
- 可验证性：支持 `#sim=ld6100`（或 `?sim=ld6100`）练习模式，在内存模拟电台中走完整 Boot ROM → stub → 备份 → 写入 → 恢复流程且不访问串口；诊断日志分级记录，可下载含 `rfoundry-diag/1` 报告与日志的 zip，失败步骤支持重试；页面将备份、恢复、刷机拆分为三个标签，顶部进度条只在读取备份、下载发布镜像、写入固件与恢复等显式操作时显示；加载 stub 与识别电台仅显示只读状态提示，不走进度条；刷机与恢复结束后在标签内保留成功/失败结果卡片（含写入/原本一致扇区数与回读校验结论）；「写入前确认」复选框位于刷机与恢复标签内，未勾选时开始按钮保持禁用。恢复边界说明与操作日志固定在右侧显示。
- 连接后右侧日志上方显示 Linton LD-6100 板级提示；首次打开刷机页弹出 beta 风险说明（12 小时内不重复）。固件写入只要求电台已进入刷机 stub 并勾选写入前确认（电量与线缆确认），不强制本会话已完成备份（仍建议刷机前自行备份）；恢复同样需要勾选写入前确认；备份区显示预计耗时（程序 Flash 约 4 分钟，含完整数据 Flash 约 40 分钟）。页面加载失败时提供超时回退与重新加载提示。点击「重启」时先以一次短 HELLO 探测 stub：若本连接刚完成并通过校验的刷机/恢复，则跳过复位前重复的 SPI 回读并直接复位；若 stub 不再应答（电台可能已离开刷机模式并启动到固件，或串口链路断开），会关闭串口并提示重新开关机确认，不再重复 7 次 op 0x05 后报失败。

**CPS 写频（`/cps`）**

- 离线编辑 RadioFoundry `.bin` codeplug：常规设置（电台名称、本机 DMR ID、保持字段）、两行开机文字、信道、联系人、区域、RX 组（76 组 × 32 个联系人）、DTMF（63 条）、APRS（8 条），未识别字节保持原样；支持 `.bin` 打开/保存与各表 CSV 导入导出。
- 选择式控件：区域中的信道、RX 组中的联系人改用可滚动复选框列表勾选并显示信道名称 / 联系人名称（不显示编号，超过 80 个信道 / 32 个联系人上限时拒绝继续勾选）；APRS 符号表与符号码按 APRS 标准提供选项（主表 `/`、备用表 `\` 及 0–9 / A–Z 叠加，主/备各 94 个符号），非标准旧值保留为“自定义”选项；FM 信道可选项选择带宽（窄带 12.5 kHz / 宽带 25 kHz，对应记录 `0x33` 的 `0x02` 位，与固件 `FLAG4_25K` 一致），DMR 与 P25/NXDN/YSF 固定 12.5 kHz。若从电台读到的常规设置（电台名称、本机 DMR ID、开机文字）为空，是电台中这些字段尚未写入，读取没有丢数据；填写后可使用“写入并回读校验”保存到电台名称、本机 DMR ID 和两行开机文字。
- 格式互通：支持导入 qdmr YAML（信道、联系人、DTMF、RX 组、APRS、区域，映射限制与忽略项以三语提示列出）与 CHIRP CSV（仅 FM/NFM；DMR、非 FM 模式、超出上限或 LD-6100 无对应字段的选项会跳过并提示），并可导出 CHIRP CSV（DMR 信道跳过）；不支持原厂 CPS 专有文件。
- DMR ID 数据库（IDDB）：支持格式 N（定长记录，文本长度 16/24/32/48）与格式 C（4 KB 页 + 字典压缩）；可从 RadioID CSV/JSON（模板、大写、长度上限、替换或按 ID 合并）或 `id,text` 列表导入并导出 CSV；串口读写显示进度并可随时取消（取消写入会提示电台数据库可能只写入一部分，需重新读取后再写入）。
- 设置区（RFKV，EEPROM `0xE000–0xEFFF`）：编辑 ARS 服务器/IP 网关 DMR ID 与 4 个提示音开关；未修改的键、未知键与 32 字节信号音记录键逐字节保留，高于 v1 的区域只读保护；保存 `.bin` 与写入电台时生效。
- 编辑辅助：撤销/重做（最多 20 步，按钮或 `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`），编辑停顿后自动保存本地草稿到 `localStorage`，重新打开可恢复或丢弃；载入、保存或写入成功后清除草稿。
- Web Serial：需要电台运行 **RadioFoundry 固件并停留在主界面**；读取 codeplug（含设置区扇区）后在白名单区域做差异写入并回读校验。固件声明 `CPS_FAST` 时优先使用该协议（`0x1C` INFO/SUMS/READ，4 KB 块差异写入，LZ4/空白块/patch 帧），探测失败或返回不支持时自动回退到原有 CPS 扇区路径；IDDB 在支持 `CPS_FAST` 时优先走 `CPS_FAST` direct 会话（先写前 32 字节为 `0xFF` 的 header 块，再写其他变更块，最后写回完整 header 块并逐块回读校验），不支持时回退到 CPS 扇区命令。
- 写入前检查：点击“写入电台”先读取电台设置区并生成差异摘要（总字节数、涉及 4 KB 块数、按信道/联系人/区域/RX 组/DTMF 与 APRS/通用信息与开机文字/设置区/其他分类的变更字节，以及是否保留电台身份、设置区合并说明），确认后才真正写入；无差异时只显示“无需写入”。写入前会重新读取电台设置区并只合并本次修改的键，保留电台菜单期间改动的其他键；开机文字（`0x7540–0x755F`）位于写入白名单内。勾选“写入时保留电台原身份”（默认开启）时，只保留编辑器中未修改的电台名称、本机 DMR ID 与两行开机文字，用户已修改的字段会随本次写入保存；取消勾选则全部按编辑器内容写入；写入结束后发送 C 5 重载命令。
- 已知限制：2026-12-26 的 LD-6100 真机烟测已覆盖 Web Serial 连接与特性识别、CPS_FAST 读取/差异写入/多表写入与重载、IDDB 读取/取消/在线格式 C 导入（含跨区 2）/写入/回读/清空与写入中取消、只读串口诊断、卫星 TLE 写入/回读/重启保持、真机 Boot ROM 刷机/完整备份/恢复/重启，以及完整断电重启后数据保留；CHIRP CSV/qdmr YAML 导入导出、草稿/撤销与练习模式属于浏览器本地功能，已在桌面 Chrome 烟测通过（不依赖真机）；旧固件无卫星存储区映射时仍会拒绝写入并显示提示；CPS_FAST 覆盖 codeplug 与 IDDB 写入，DATA 帧按顺序发送；qdmr 仅支持导入，YAML 解析器为子集实现（不支持锚点/别名）；CHIRP CSV 仅覆盖 FM/NFM。

### 使用方式

- **在线使用**：将 `npm run build` 生成的 `dist/` 部署到任意 HTTPS 路径（本地/根路径默认 `base: '/'`，GitHub Pages 工作流按仓库名传入 `--base=/<repo>/`，可用仓库变量 `SITE_BASE` 覆盖）。History 路由需要服务器把未知路径回退到 `index.html`。仓库自带 `.github/workflows/deploy.yml`（push `main`、每日定时检查独立固件仓库发布与手动触发：同步发布镜像、严格检查、测试、编译并发布 GitHub Pages）、`.github/workflows/ci.yml`（PR 检查）与 `scripts/sync-releases.mjs`；首次需把仓库 Settings → Pages 的 Source 设为 GitHub Actions，详见 [DEVELOPMENT.md](./DEVELOPMENT.md)。
- **本地运行**：需要 Node.js 22 LTS 与 npm 10+，执行 `npm install` 后 `npm run dev`；生产预览用 `npm run build` 与 `npm run preview`。详见 [DEVELOPMENT.md](./DEVELOPMENT.md)。
- **浏览器要求**：Web Serial 仅在桌面 Chromium 内核浏览器（Chrome / Edge）且页面处于 HTTPS 或 localhost 时可用；Firefox、Safari 与手机浏览器不可用；同一串口同一时间只能被一个标签页占用。

### 界面语言

中文位于根路径（x-default），英文位于 `/en/`，俄文位于 `/ru/`；切换语言时保留当前页面路径、查询参数与 hash。旧链接的 `?lang=zh-CN`、`?lang=en`、`?lang=ru` 会重定向到对应语言路径；手动选择保存在 `localStorage` 的 `rf-ld6100-locale`。每个页面动态设置 `<html lang>`、canonical、Open Graph / Twitter 与 `zh-CN` / `en` / `ru` / `x-default` 的 `hreflang` 链接；未知路径显示对应语言的 404 页面。未手动选择且浏览器语言不是中文时，页面顶部只显示可关闭的语言建议条，不会自动跳转。计数文案使用 `Intl.PluralRules` 复数形式（英/俄语），数字与日期使用 `Intl` 本地化格式。

### 界面与可访问性

- 提供浅色 / 深色两套 RadioFoundry 设计令牌，默认跟随系统主题，也可在导航栏手动切换并记住选择；所有颜色（含深色插图、LCD/LED、品牌色）集中在 `src/styles/tokens.css`，样式与组件不硬编码 hex 颜色。
- 提供跳转到正文的 skip link、可见的键盘焦点轮廓与 `aria-current` 导航标记。
- 页脚提供 Discord（CSS mask、官方 Blurple）、Facebook 社区与 GitHub Issues 帮助卡片，固件发布链接（有发布时指向独立固件仓库的 GitHub release）与 Changelog（无发布时指向主分支提交）、上游源码链接，以及带 `-dirty` 标记的提交哈希和 UTC 构建时间；页面含 favicon、Open Graph / Twitter 卡片，每页动态生成 canonical 与三语 `hreflang` 元信息。

### 当前状态与安全边界

- 刷机 / 备份 / 恢复、CPS 串口协议（CPS 与 CPS_FAST）、差异摘要、草稿/撤销、CHIRP CSV/qdmr 导入、截图变体与发布同步脚本均已由模拟电台、模拟串口、模拟 GitHub API 与站点检查覆盖（99 项测试全部通过：CPS/RFKV/CPS_FAST/CHIRP/qdmr/差异与草稿、刷机核心与页面、发布清单与同步、本地工具、站点路由/数据与三语 i18n；`npm run check:site` 严格检查通过）。2026-12-26 在 Linton LD-6100 真机（COM4 CH340，固件 build ddfb2bef-dirty）通过 Web Serial 烟测：识别到特性包含 `CPS_FAST` / `DEBUGLINK` / `SATELLITE_TLE`，CPS_FAST 读取 7 信道 / 2 联系人 / 2 区域 / 1 条 APRS，下载 1,179,648 字节 codeplug 备份；重命名单个信道的差异摘要为 13 字节 / 1 个 4 KB 块，CPS_FAST 差异写入与回读校验通过，重读确认修改保留，恢复原值后再次写入并校验；IDDB 空库读取返回 0 条，空库读取中立即取消会显示取消提示并关闭串口会话，随后可重新连接；IDDB 通过 CPS_FAST direct 成功写入 1 条测试记录（ID `1000001` / 文本 `BG2LNY TEST`，先擦除 header 块再写入，写入 1 个扇区），回读确认 1 条、格式 N，再次清空并写入空库（1 个扇区）后回读确认 0 条；工具页只读串口诊断读取到板级信息（FLASH `ef4014` / `ef4018`、固件 build、特性列表）；刷机页真实串口以 115200 打开并正确检测到应用固件未在刷机 stub、提示需关机再开机进入 Boot ROM。桌面 Chrome 本地烟测通过：CHIRP CSV 导入 2 信道/1 区域并导出、qdmr YAML 导入 3 信道/2 联系人/2 区域/1 RX 组/1 DTMF、撤销/重做、草稿自动保存/恢复/丢弃、练习模式 `?sim=ld6100` 完整走通 Boot ROM → stub → 备份包（3.5 KB zip，2 MiB 程序 Flash + 8 KiB 校准页）→ 写入合成固件（24 扇区）→ 恢复（24 扇区写入、数据 Flash 未写）→ 重启。2026-12-26 的 LD-6100 真机烟测还通过了：真机 Boot ROM 刷机 / 完整备份 / 恢复 / 重启（手动断电上电进入 Boot ROM），电台完整断电重启后数据保留，IDDB 写入中取消，工具页 DMR ID 格式 C 在线导入（含跨区 2 写入与电台查询），工具页卫星 TLE 写入 / 回读校验 / 重启后保留，以及 CPS 联系人、区域、RX 组、DTMF、APRS、常规设置、本机 DMR ID 与名称、RFKV 多表写入、重载与重启保留。页面不会模拟连接或假报写入成功。
- 写入前请先保存备份；刷机与 CPS 写入期间保持电台开机、电量充足、编程线连接，不要关闭页面。
- 原厂固件镜像不随站点分发；恢复原厂固件依赖用户自己事先保存的备份。

### 相关文档与许可

- 开发文档（技术栈、环境版本、目录结构、脚本与约定）：[DEVELOPMENT.md](./DEVELOPMENT.md)
- RadioFoundry 主仓库：<https://github.com/RadioFoundry/RadioFoundry>
- 上游规范：站点 <https://radiofoundry.org/docs/dev/website> · Web 刷机器 <https://radiofoundry.org/docs/dev/web-flasher>
- 参考实现与协议规范：主仓库 `site/static/js/` 与 `docs/spec/`
- 许可：MIT License，版权归 The RadioFoundry Authors；贡献者 BG2LNY；工具页卫星频率目录数据来自 SatNOGS DB（<https://db.satnogs.org>，CC BY-SA 4.0）；在线卫星 TLE 数据来自 AMSAT 每日公报（<https://www.amsat.org/tle/daily-bulletin.txt>）

---

<a id="en"></a>

## English

### Purpose

**RadioFoundry · Linton LD-6100** is a standalone support site for the **Linton LD-6100** handheld radio (HR_C7000 + FD6818, 2 MiB program SPI NOR + 16 MiB data SPI NOR). It gathers the LD-6100 pages and browser tools that used to live inside the larger RadioFoundry site into one lightweight site: open a browser to read the model overview, user manual and real screen captures, and use Web Serial in desktop Chrome / Edge to read and write the radio directly.

The site keeps the **RadioFoundry** branding and copyright, lists **BG2LNY** as contributor, and is released under the MIT License. All serial data and files are processed locally in the browser and are never uploaded to a server.

### Pages and routes

Chinese pages live at the root, English under `/en/`, and Russian under `/ru/` (for example `/en/flash`, `/ru/features`); unknown paths show a 404 page in that language. Old `?lang=zh-CN|en|ru` links redirect to the matching language path.

| Route | Page | Content and status |
| --- | --- | --- |
| `/` | Home | Model hero, key specifications, feature entries, status badges, contributor footer |
| `/features` | Features | FM / DMR, dual watch, satellite, Web Serial, CPS, keypad and hardware specifications |
| `/manual` | Manual | Full 23-chapter upstream RadioFoundry User Manual in English, Chinese and Russian (Russian translated from the English manual): chapter tree, article, on-page contents, previous/next, plus LD-6100 quick links to flashing, CPS and tools |
| `/flash` | Flash & backup | Connect and identify, backup bundle, firmware check and write, restore from bundle, restart; the full practice-mode flow and desktop smoke checks pass, and real-radio Boot ROM backup/write/restore/restart passed the LD-6100 hardware smoke test (2026-12-26) |
| `/cps` | CPS | General settings, signaling/alert-tone settings area (RFKV), channels, zones, contacts, RX group lists, DTMF, APRS, DMR ID database and problem checks; offline editing, `.bin`/CSV/CHIRP CSV/qdmr YAML, undo/redo, local drafts, pre-write difference summary and Web Serial read/write (CPS_FAST first, automatic CPS fallback); CPS_FAST read, differential write, multi-table write and reload, IDDB read/cancel/write/read-back/clear, cancel during write and read-only serial diagnostics passed a real LD-6100 smoke test (2026-12-26) |
| `/tools` | Tools | DMR ID online import (fetch from RadioID, choose a country/region or all, then connect and write format C straight to the radio; both the online fetch and the import can be cancelled mid-flight; format C import and cross-area-2 writes passed hardware smoke testing), satellite TLE (AMSAT Daily Bulletin online source, reading the site's daily build snapshot by default, with a custom URL or a local file also supported; shows the full list, built-in profiles and the SatNOGS frequency catalog auto-match RX/TX/tone by NORAD ID and stay editable, unmatched satellites accept manual frequencies before bundle download or radio write, up to 10 satellites; Web Serial write, read-back and persistence after restart passed hardware smoke testing), SHA-256 + firmware check / backup unpack, read-only serial diagnostics |
| `/screens` | Screenshots | Radio preview + grouped 160×128 real firmware shots (10 base screens + 12 other-theme / highlight-colour shots, each with 1x / 2x / 4x whole-number copies); ticking "Also show other highlight colours and themes" reveals the variants labelled with their theme or colour |
| `/about` | About | RadioFoundry branding and copyright, contributor BG2LNY, tech stack, language notes, disclaimer |

### Key features

**Flash, backup and restore (`/flash`)**

- Connects over a K-plug CH340 programming cable (UART0, 115200 baud): attaches directly when the flashing stub is already running, otherwise guides a power cycle so the Boot ROM loads the generic stub.
- Identifies the firmware kind (RadioFoundry / stock / blank / unknown), boot flag, application state, codec slot (`0x031E8000–0x03200000`) and SPI NOR chip IDs.
- Backs up the program flash (2 MiB from `0x03000000`), the calibration page (8 KiB at data flash `0x020000`, checked by default and can be unchecked; selecting the full data flash checks and locks it per the upstream rule and clearing it restores the previous choice) and optionally the whole 16 MiB data flash (archive only) into a checksummed `LD6100_Backup_YYYY-MM-DD.zip` bundle.
- Before writing, checks the image size, the RadioFoundry and Linton LD-6100 marks and codec slot validity; writes only changed 4 KB sectors, reads each back for verification, and writes the application start sector with the boot flag last.
- Restores the program area from a backup bundle (application + codec slot + boot flag); **restore only writes the program flash and codec slot, never the 16 MiB data flash (including the read-only 8 KiB calibration page at `0x020000`, which is backed up for archive only), and never the Boot ROM / bootloader**.
- Firmware trust: a release manifest can be bound (`rfoundry-release/1` / `odr-release/1`, checked for board, size, SHA-256, write ranges, protected ranges and codec profile), and the LD-6100 `ld6100-2307` codec slot structure and hashes are verified; local builds without a manifest are marked as dev. A verified codec is cached in browser IndexedDB (`rfoundry-flasher`).
- Releases and updates: LD-6100 release images are read from `data/releases.json` and downloaded with manifest, SHA-256 and codec verification; the release index is synced by `scripts/sync-releases.mjs` from GitHub Releases of the standalone firmware repository `icivon/RadioFoundry-LintonLd6100` (override with `--repo` or `GITHUB_REPOSITORY_RELEASES`). When the list is empty only the release selector is hidden with no extra notice, and local firmware `.bin` selection remains available. `scripts/sync-releases.mjs` has been verified end-to-end against a local mock GitHub API (manifest and image import).
- Verifiability: `#sim=ld6100` (or `?sim=ld6100`) practice mode runs the full Boot ROM → stub → backup → write → restore flow on an in-memory simulated radio without touching a serial port; the levelled diagnostic log can be downloaded as a zip with an `rfoundry-diag/1` report and log text, failed steps offer a retry button, backup / restore / flash are split into three tabs; the top progress bar appears only for explicit operations (reading backup, downloading a release image, writing firmware, restoring), while stub loading and radio identification show read-only status text only. After flashing or restoring, a success/failure result card stays in the tab with sectors written/identical and the read-back verification outcome. The pre-write confirmation checkbox lives inside the flash and restore tabs, and the start button stays disabled until it is ticked. The restore boundary note and activity log stay in the right column.
- After connecting, the Linton LD-6100 board notice is shown above the activity log in the right column; on first opening the flash page a beta risk dialog appears (not repeated for 12 hours). Writing firmware only requires the radio to be in its flashing stub and the pre-write confirmation (battery and cable) to be ticked; a backup from this session is recommended but not required; restore also requires the pre-write confirmation. The backup section shows the estimated duration (about 4 minutes for program flash, about 40 minutes with the full data flash). A timeout fallback and reload hint cover page load failures. "Restart" first probes the stub with a short HELLO: after a flash/restore that was just verified in this connection it skips the redundant SPI read-back and resets directly; if the stub no longer answers (the radio likely left loader mode and booted its firmware, or the serial link dropped), the page closes the port and asks you to power-cycle the radio to confirm instead of retrying op 0x05 seven times and reporting a failure.

**CPS (`/cps`)**

- Offline editing of RadioFoundry `.bin` codeplugs: general settings (radio name, local DMR ID, hang fields), two boot text lines, channels, contacts, zones, RX group lists (76 × 32 contacts), DTMF (63), APRS (8); unknown bytes are preserved; open/save `.bin` and CSV import/export for every table.
- Select controls: zone channels and RX list contacts are ticked in scrollable checkbox lists showing channel / contact names instead of numbers (ticking beyond the 80-channel / 32-contact limit is refused); the APRS symbol table and symbol are chosen from standard APRS options (primary table `/`, alternate table `\` and 0–9 / A–Z overlays, 94 symbols each), while non-standard legacy values are kept as a "Custom" option; FM channels have a bandwidth select (narrow 12.5 kHz / wide 25 kHz, stored in bit `0x02` of channel byte `0x33`, matching firmware `FLAG4_25K`), while DMR and P25/NXDN/YSF use 12.5 kHz. If general settings read from the radio (radio name, local DMR ID, boot text) are blank, those fields have simply not been written on the radio and no data was lost during reading; after filling them in, "Write and verify" saves the radio name, local DMR ID and both boot text lines to the radio.
- Format interchange: import qdmr YAML (channels, contacts, DTMF, RX groups, APRS, zones; limits and skipped items are listed in trilingual notes) and CHIRP CSV (FM/NFM only; DMR, non-FM modes, over-limit items and options without an LD-6100 field are skipped with notes), and export CHIRP CSV (DMR channels skipped); factory CPS proprietary files are not supported.
- DMR ID database (IDDB): format N (fixed-size records, text length 16/24/32/48) and format C (4 KB pages + dictionary compression); import from RadioID CSV/JSON (template, uppercase, length limit, replace or merge by ID) or an `id,text` list, and export CSV; serial read/write shows progress and can be cancelled at any time (cancelling a write warns that the radio database may be partial and asks you to read it back before writing again).
- Settings area (RFKV, EEPROM `0xE000–0xEFFF`): edit the ARS server / IP gateway DMR IDs and four tone switches; untouched keys, unknown keys and 32-byte signaling-tone record keys are kept byte for byte, and areas newer than v1 stay read-only; changes apply when saving the `.bin` or writing to the radio.
- Editing aids: undo/redo (up to 20 steps, toolbar buttons or `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`), autosave of a local draft to `localStorage` after edits pause, with restore or discard offered on the next visit; loading, saving or a successful radio write clears the draft.
- Web Serial: the radio must run **RadioFoundry firmware at its main screen**; after reading the codeplug (including the settings-area sector), changed bytes are written only inside allowlisted regions and read back for verification. When the firmware advertises `CPS_FAST`, that protocol is used first (`0x1C` INFO/SUMS/READ, 4 KB block difference writes, LZ4/blank/patch frames); if probing fails or it is refused, the path falls back to the original CPS sector protocol automatically. For IDDB, when `CPS_FAST` is available the page uses a `CPS_FAST` direct session (writes the header block with its first 32 bytes erased to `0xFF` first, then other changed blocks, and finally restores the full header block with per-block read-back), falling back to the CPS sector commands otherwise.
- Pre-write check: clicking "Write to radio" first re-reads the settings area and builds a difference summary (total bytes, affected 4 KB blocks, bytes per category: channels / contacts / zones / RX group lists / DTMF and APRS / general info and boot text / settings area / other, plus the keep-identity state and a merge note); writing starts only after confirmation, and a no-change result shows "nothing to write". Before writing, the radio's settings area is re-read and only keys edited in this session are merged, keeping other keys changed from the radio menu; boot text (`0x7540–0x755F`) is inside the write allowlist. With "Keep the radio's own identity" checked by default, only unedited radio name, local DMR ID and boot text lines keep the radio values, while fields the user edited are written; unchecking writes everything from the editor. Writes finish with a C 5 reload command.
- Known limits: the 2026-12-26 LD-6100 hardware smoke test covered Web Serial connect and feature detection, CPS_FAST read / differential write / multi-table write and reload, IDDB read / cancel / online format C import (including cross-area-2) / write / read-back / clear / cancel during write, read-only serial diagnostics, satellite TLE write / read-back / persistence after restart, real-radio Boot ROM flashing / full backup / restore / restart, and data persistence across a full power cycle; CHIRP CSV/qdmr YAML import/export, drafts/undo and practice mode are local browser features and passed smoke checks in desktop Chrome without a radio; older firmware without the satellite storage map is still refused with a dedicated message; CPS_FAST covers codeplug and IDDB writes and sends DATA frames sequentially; qdmr is import-only and the YAML parser implements a subset (no anchors/aliases); CHIRP CSV covers FM/NFM only.

### How to use

- **Hosted**: deploy the `dist/` folder produced by `npm run build` under any HTTPS path (local/root builds default to `base: '/'`; the GitHub Pages workflow passes `--base=/<repo>/` and can be overridden with the `SITE_BASE` repository variable). History routing needs the server to fall back unknown paths to `index.html`. The repository ships `.github/workflows/deploy.yml` (push to `main`, a daily standalone firmware release check and manual runs: sync release images, strict checks, tests, build and GitHub Pages deploy), `.github/workflows/ci.yml` (pull-request checks) and `scripts/sync-releases.mjs`; set Settings → Pages → Source to GitHub Actions first; see [DEVELOPMENT.md](./DEVELOPMENT.md).
- **Local**: requires Node.js 22 LTS and npm 10+; run `npm install`, then `npm run dev`; preview the production build with `npm run build` and `npm run preview`. See [DEVELOPMENT.md](./DEVELOPMENT.md) for details.
- **Browser**: Web Serial works only in desktop Chromium-based browsers (Chrome / Edge) over HTTPS or localhost; Firefox, Safari and mobile browsers are not supported; a serial port can be used by one tab at a time.

### Languages

Chinese lives at the root (x-default), English under `/en/`, and Russian under `/ru/`; switching language keeps the current page path, query string and hash. Old `?lang=zh-CN`, `?lang=en`, `?lang=ru` links redirect to the matching language path, and a manual choice is stored in `localStorage` (`rf-ld6100-locale`). Every page sets `<html lang>`, canonical, Open Graph / Twitter and `zh-CN` / `en` / `ru` / `x-default` `hreflang` links dynamically; unknown paths show a 404 page in the path's language. If no manual choice exists and the browser language is not Chinese, only a dismissible hint bar appears without changing the locale automatically. Counts use `Intl.PluralRules` plural forms (English/Russian), and numbers and dates use `Intl` formatting.

### Interface and accessibility

- Light and dark RadioFoundry design tokens; the theme follows the system setting by default and can be toggled in the navigation bar with the choice remembered. Every colour (dark illustrations, LCD/LED, brand marks) lives in `src/styles/tokens.css`; styles and components contain no hard-coded hex colours.
- A skip link to the main content, visible keyboard focus outlines, and `aria-current` navigation markers.
- Footer help cards for Discord (CSS mask with the official Blurple), the Facebook community and GitHub Issues, a firmware release link (to the standalone firmware repository GitHub release when one exists) and a Changelog link (to main commits before the first release), an upstream source link, and a `-dirty`-aware commit hash with build time in UTC; pages carry favicons, Open Graph / Twitter cards, and per-page canonical and trilingual `hreflang` metadata.

### Status and safety boundaries

- The flash / backup / restore, serial CPS (CPS and CPS_FAST), difference summary, drafts/undo, CHIRP CSV/qdmr import, screenshot variants and release-sync script are covered by simulated-radio, simulated-serial, mock GitHub API and site checks (99 tests passing: CPS/RFKV/CPS_FAST/CHIRP/qdmr/diff and draft, flasher core/page, releases and sync, local tools, site routes/data and trilingual i18n; `npm run check:site` passes). On 2026-12-26 a real Linton LD-6100 (COM4 CH340, firmware build ddfb2bef-dirty) passed the Web Serial smoke test: advertised features include `CPS_FAST` / `DEBUGLINK` / `SATELLITE_TLE`, CPS_FAST read returned 7 channels / 2 contacts / 2 zones / 1 APRS record, and a 1,179,648-byte codeplug backup was downloaded; renaming one channel produced a difference summary of 13 bytes across one 4 KB block, the CPS_FAST differential write and read-back verification passed, a fresh read confirmed the change, and restoring the original name was written and verified again; the empty IDDB read returned 0 records, cancelling immediately during the read showed the cancellation message and closed the serial session, and reconnecting succeeded; IDDB was written over a `CPS_FAST` direct session with one test record (ID `1000001` / text `BG2LNY TEST`, header block erased first, 1 sector written), read back as 1 record in format N, then cleared and written back as an empty database (1 sector) and read back as 0 records; the tools page read-only serial diagnostic returned board details (FLASH `ef4014` / `ef4018`, firmware build, feature list); the flash page opened the real serial port at 115200 and correctly detected the application firmware was not in the flashing stub, asking to power-cycle into Boot ROM. Desktop Chrome local smoke checks passed: CHIRP CSV import of 2 channels / 1 zone plus export, qdmr YAML import of 3 channels / 2 contacts / 2 zones / 1 RX list / 1 DTMF, undo/redo, draft autosave/restore/discard, and practice mode `?sim=ld6100` completing Boot ROM → stub → backup bundle (3.5 KB zip, 2 MiB program flash + 8 KiB calibration page) → writing a synthetic firmware (24 sectors) → restore (24 sectors written, data flash untouched) → restart. The 2026-12-26 LD-6100 hardware smoke test also passed: real-radio Boot ROM flashing / full backup / restore / restart (manual power cycle into Boot ROM), data persistence across a full power cycle, cancelling an IDDB write mid-flight, tools-page DMR ID online format C import (including cross-area-2 writes and radio lookups), tools-page satellite TLE write / read-back / persistence after restart, and CPS multi-table writes with reload and restart persistence for contacts, zones, RX lists, DTMF, APRS, general settings, radio DMR ID and name, and RFKV settings. Pages never fake a connection or a successful write.
- Save a backup before writing; keep the radio powered with a charged battery, keep the cable connected, and do not close the page while flashing or writing CPS data.
- Stock firmware images are not distributed with this site; restoring stock firmware relies on a backup the user saved beforehand.

### Related documents and license

- Development guide (tech stack, environment versions, structure, scripts, conventions): [DEVELOPMENT.md](./DEVELOPMENT.md)
- RadioFoundry repository: <https://github.com/RadioFoundry/RadioFoundry>
- Upstream specifications: website <https://radiofoundry.org/docs/dev/website> · web flasher <https://radiofoundry.org/docs/dev/web-flasher>
- Reference implementation and protocol specs: `site/static/js/` and `docs/spec/` in the main repository
- License: MIT License, copyright The RadioFoundry Authors; contributor BG2LNY; satellite frequency catalog data comes from SatNOGS DB (<https://db.satnogs.org>, CC BY-SA 4.0); online satellite TLE data comes from the AMSAT Daily Bulletin (<https://www.amsat.org/tle/daily-bulletin.txt>)

---

<a id="ru"></a>

## Русский

### Назначение

**RadioFoundry · Linton LD-6100** — отдельный сайт поддержки носимой рации **Linton LD-6100** (HR_C7000 + FD6818, 2 МиБ SPI NOR прошивки + 16 МиБ SPI NOR данных). Он собирает материалы и браузерные инструменты LD-6100, которые раньше были частью общего сайта RadioFoundry, в один лёгкий сайт: в браузере доступны обзор модели, руководство и реальные снимки экрана, а в настольных Chrome / Edge через Web Serial можно напрямую читать и записывать рацию.

Сайт сохраняет бренд и авторские права **RadioFoundry**, указывает участника **BG2LNY** и распространяется по лицензии MIT. Все данные последовательного порта и файлы обрабатываются локально в браузере и не загружаются на сервер.

### Страницы и маршруты

Китайские страницы находятся в корне, английские — в `/en/`, русские — в `/ru/` (например `/en/flash`, `/ru/features`); для неизвестных путей показывается страница 404 на языке пути. Старые ссылки `?lang=zh-CN|en|ru` перенаправляются на соответствующий языковой путь.

| Маршрут | Страница | Содержание и состояние |
| --- | --- | --- |
| `/` | Главная | Обзор модели, основные характеристики, входы в разделы, статусы, подвал с участниками |
| `/features` | Возможности | FM / DMR, двойное наблюдение, спутники, Web Serial, CPS, клавиатура и характеристики |
| `/manual` | Руководство | Полное руководство RadioFoundry User Manual из 23 глав на английском, китайском и русском языках (русский перевод с английского): дерево разделов, текст, оглавление страницы, переход назад / далее и быстрые ссылки LD-6100 на прошивку, CPS и инструменты |
| `/flash` | Прошивка и резервные копии | Подключение и определение, архив копии, проверка и запись прошивки, восстановление из архива, перезагрузка; полный цикл режима практики и проверки в настольном браузере пройдены, реальное резервное копирование/запись/восстановление/перезагрузка через Boot ROM прошли проверку на реальной LD-6100 (26.12.2026) |
| `/cps` | CPS | Общие настройки, область сигнальных/звуковых настроек (RFKV), каналы, зоны, контакты, списки RX, DTMF, APRS, база DMR ID и проверка проблем; офлайн-редактирование, `.bin`/CSV/CHIRP CSV/qdmr YAML, отмена/повтор, локальный черновик, сводка изменений перед записью и чтение/запись через Web Serial (сначала CPS_FAST, затем откат на CPS); чтение CPS_FAST, дифференциальная запись, запись нескольких таблиц с перезагрузкой, чтение/отмена/запись/обратное чтение/очистка IDDB, отмена во время записи и диагностика порта только для чтения прошли проверку на реальной LD-6100 (26.12.2026) |
| `/tools` | Инструменты | Онлайн-импорт базы DMR ID (загрузка с RadioID, выбор страны/региона или всех записей и прямая запись формата C в рацию; онлайн-загрузку и импорт можно отменить на любом этапе; импорт формата C и запись через вторую область прошли проверку на реальной рации), спутниковые TLE (онлайн-источник — ежедневный бюллетень AMSAT, по умолчанию читается ежедневный снимок сборки сайта; также можно указать свой URL или локальный файл; показывается полный список, встроенные профили и каталог частот SatNOGS автоматически подбирают RX/TX/субтон по NORAD ID с возможностью правки, для остальных спутников частоты вводятся вручную перед скачиванием bundle или записью в рацию, до 10 спутников; запись через Web Serial, обратное чтение и сохранение после перезагрузки прошли проверку на реальной рации), SHA-256 + проверка прошивки / распаковка копии, диагностика порта только для чтения |
| `/screens` | Снимки экрана | Превью рации + сгруппированная сетка реальных снимков прошивки 160×128 (10 базовых экранов + 12 экранов других тем/цветов подсветки, каждый в целочисленных копиях 1x / 2x / 4x); флажок «Показать другие цвета и темы» показывает варианты с подписью темы/цвета |
| `/about` | О проекте | Бренд и авторские права RadioFoundry, участник BG2LNY, стек технологий, языки, отказ от гарантий |

### Основные возможности

**Прошивка, резервные копии и восстановление (`/flash`)**

- Подключение через программаторный кабель CH340 (UART0, 115200 бод): если stub уже запущен, подключение происходит сразу, иначе сайт подсказывает выключить и включить рацию, чтобы Boot ROM загрузил универсальный stub.
- Автоматически определяются тип прошивки (RadioFoundry / заводская / пустая / неизвестная), флаг загрузки, состояние области приложения, слот codec (`0x031E8000–0x03200000`) и идентификаторы микросхем SPI NOR.
- Резервная копия: Program Flash (2 МиБ с `0x03000000`), страница калибровки (8 КиБ по адресу `0x020000` в Data Flash; отмечена по умолчанию и может быть снята, а при выборе полной Data Flash отмечается и блокируется по правилу upstream, после снятия восстанавливается прежний выбор) и, по желанию, вся Data Flash 16 МиБ (только для архива); результат упаковывается в проверяемый архив `LD6100_Backup_YYYY-MM-DD.zip`.
- Перед записью проверяются размер образа, метки RadioFoundry и Linton LD-6100 и корректность слота codec; записываются только отличающиеся сектора по 4 КБ с проверкой чтением, стартовый сектор приложения с флагом загрузки пишется последним.
- Восстановление области программы из архива (приложение + слот codec + флаг загрузки); **восстановление пишет только Program Flash и слот codec, никогда не записывает Data Flash 16 МиБ (включая доступную только для чтения страницу калибровки 8 КиБ по `0x020000`, которая сохраняется лишь в архив) и не трогает Boot ROM / загрузчик**.
- Доверие к прошивке: можно привязать манифест релиза (`rfoundry-release/1` / `odr-release/1`: плата, размер, SHA-256, диапазоны записи, защищённые области и профиль codec) и проверить структуру/хэши слота codec LD-6100 `ld6100-2307`; локальные сборки без манифеста помечаются как dev. Проверенный codec сохраняется в IndexedDB браузера (`rfoundry-flasher`).
- Релизы и обновления: образы релизов LD-6100 читаются из `data/releases.json` и скачиваются с проверкой манифеста, SHA-256 и codec; индекс релизов синхронизируется `scripts/sync-releases.mjs` из GitHub Releases отдельного репозитория прошивки `icivon/RadioFoundry-LintonLd6100` (переопределяется через `--repo` или `GITHUB_REPOSITORY_RELEASES`). При пустом списке скрывается только выбор релиза, без дополнительных уведомлений, а выбор локального файла прошивки `.bin` остаётся доступным. Скрипт `scripts/sync-releases.mjs` проверен сквозным тестом с локальным имитатором GitHub API (импорт манифеста и образа).
- Проверяемость: режим практики `#sim=ld6100` (или `?sim=ld6100`) проходит полный цикл Boot ROM → stub → копия → запись → восстановление на имитации рации в памяти без последовательного порта; журнал диагностики можно скачать zip-архивом с отчётом `rfoundry-diag/1` и текстом лога, для неудачных шагов есть кнопка повтора; копия, восстановление и прошивка разделены на три вкладки; верхний индикатор выполнения появляется только при явных операциях (чтение копии, загрузка образа релиза, запись прошивки, восстановление), а загрузка stub и определение рации показывают только текстовый статус «только чтение». После прошивки или восстановления во вкладке остаётся карточка успеха/ошибки с числом записанных/совпавших секторов и итогом проверки чтением. Флажок подтверждения перед записью находится внутри вкладок прошивки и восстановления, и кнопка запуска неактивна, пока он не отмечен. Пояснение о границе восстановления и журнал операций остаются в правой колонке.
- После подключения над журналом операций в правой колонке показывается уведомление о плате Linton LD-6100; при первом открытии страницы прошивки появляется предупреждение о бета-статусе (повторно не показывается 12 часов). Для записи прошивки достаточно, чтобы рация находилась в загрузочном stub, и было отмечено подтверждение перед записью (заряд и кабель); свежая резервная копия из текущей сессии рекомендуется, но не обязательна; для восстановления также требуется подтверждение перед записью. В разделе резервного копирования указана оценка времени (около 4 минут для Program Flash и около 40 минут с полной Data Flash). При сбое загрузки страницы предусмотрены тайм-аут и подсказка перезагрузки. При нажатии «Перезапуск» сначала выполняется короткая проверка HELLO: если прошивка или восстановление только что прошли проверку в этом соединении, повторное чтение SPI перед сбросом пропускается и рация сбрасывается сразу; если stub не отвечает (рация, вероятно, уже вышла из режима загрузчика и запустила прошивку либо оборвалась связь), порт закрывается и предлагается выключить и включить рацию для проверки — без семи повторов op 0x05 с ошибкой.

**CPS (`/cps`)**

- Офлайн-редактирование codeplug RadioFoundry (`.bin`): общие настройки (имя рации, локальный DMR ID, поля удержания), две строки текста загрузки, каналы, контакты, зоны, списки RX (76 × 32 контакта), DTMF (63), APRS (8); неизвестные байты сохраняются; открытие/сохранение `.bin` и импорт/экспорт CSV для всех таблиц.
- Выпадающие списки: каналы зоны и контакты списка RX отмечаются флажками в прокручиваемых списках с именами каналов / контактов (без номеров; при превышении лимита 80 каналов / 32 контакта новые флажки не ставятся); таблица символов и символ APRS выбираются из стандартных вариантов APRS (основная таблица `/`, альтернативная таблица `\` и наложения 0–9 / A–Z, по 94 символа), а нестандартные старые значения сохраняются как вариант «Другое»; для FM-каналов доступен выбор полосы (узкая 12.5 кГц / широкая 25 кГц, бит `0x02` байта записи `0x33`, как `FLAG4_25K` в прошивке), а DMR и P25/NXDN/YSF работают на 12.5 кГц. Если прочитанные из рации общие настройки (имя рации, локальный DMR ID, текст загрузки) пусты, значит эти поля ещё не записаны в рацию и при чтении данные не потеряны; после заполнения с помощью «Записать и проверить» в рацию сохраняются имя рации, локальный DMR ID и обе строки текста загрузки.
- Обмен форматами: импорт qdmr YAML (каналы, контакты, DTMF, группы RX, APRS, зоны; ограничения и пропущенные элементы показываются подсказками на трёх языках) и CHIRP CSV (только FM/NFM; DMR, другие режимы, превышения лимитов и опции без аналога в LD-6100 пропускаются с подсказкой), экспорт CHIRP CSV (каналы DMR пропускаются); проприетарные файлы заводского CPS не поддерживаются.
- База DMR ID (IDDB): формат N (записи фиксированной длины, длина текста 16/24/32/48) и формат C (страницы 4 КБ + словарное сжатие); импорт из RadioID CSV/JSON (шаблон, верхний регистр, ограничение длины, замена или слияние по ID) или списка `id,text`, экспорт в CSV; чтение и запись по последовательному порту показывают прогресс и могут быть отменены (при отмене записи сайт предупреждает, что база в радио могла записаться частично, и просит перечитать её перед повторной записью).
- Область настроек (RFKV, EEPROM `0xE000–0xEFFF`): редактирование DMR ID сервера ARS / IP-шлюза и четырёх переключателей тонов; неизменённые, неизвестные ключи и 32-байтовые ключи записей сигнальных тонов сохраняются побайтно, а области новее v1 защищены от записи; изменения действуют при сохранении `.bin` или записи в рацию.
- Помощь при редактировании: отмена/повтор (до 20 шагов, кнопки или `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`), автосохранение локального черновика в `localStorage` после паузы в правке, восстановление или удаление черновика при следующем открытии; при загрузке, сохранении или успешной записи черновик очищается.
- Web Serial: рация должна работать на **прошивке RadioFoundry и находиться на главном экране**; после чтения codeplug (включая сектор области настроек) изменённые байты записываются только в разрешённые области с проверкой чтением. Если прошивка объявляет `CPS_FAST`, сначала используется этот протокол (`0x1C` INFO/SUMS/READ, запись различий блоками по 4 КБ, кадры LZ4/пустой блок/patch); при отказе или неподдержке выполняется автоматический откат на прежний путь CPS по секторам; для IDDB при поддержке `CPS_FAST` используется прямая сессия `CPS_FAST` (сначала пишется header-блок с первыми 32 байтами `0xFF`, затем остальные изменённые блоки и в конце полный header-блок с проверкой чтением), иначе — команды CPS по секторам.
- Проверка перед записью: нажатие «Записать в радио» сначала перечитывает область настроек и строит сводку различий (всего байт, число блоков по 4 КБ, байты по категориям: каналы / контакты / зоны / группы RX / DTMF и APRS / общие данные и текст загрузки / настройки / прочее, а также сохранение идентификатора и пояснение об объединении настроек); запись начинается только после подтверждения, а при отсутствии различий показывается «записывать нечего». Перед записью область настроек рации перечитывается и объединяются только изменённые в этой сессии ключи, а остальные ключи, изменённые через меню рации, сохраняются; текст загрузки (`0x7540–0x755F`) входит в белый список записи. При записи по умолчанию включён параметр «Сохранять идентификатор рации»: из рации берутся только неизменённые имя, локальный DMR ID и обе строки текста загрузки, а изменённые пользователем поля записываются; при снятом флажке записывается всё содержимое редактора. Запись завершается командой перезагрузки C 5.
- Известные ограничения: проверка на реальной LD-6100 26.12.2026 охватила подключение Web Serial и определение функций, чтение/дифференциальную запись/запись нескольких таблиц и перезагрузку CPS_FAST, чтение/отмену/онлайн-импорт формата C (включая вторую область)/запись/обратное чтение/очистку IDDB и отмену во время записи, диагностику порта только для чтения, запись/обратное чтение/сохранение спутниковых TLE после перезагрузки, реальную прошивку/полное резервное копирование/восстановление/перезагрузку через Boot ROM и сохранение данных после полного выключения питания; импорт/экспорт CHIRP CSV/qdmr YAML, черновики/отмена и режим практики — локальные функции браузера, проверенные в настольном Chrome без рации; старая прошивка без карты хранилища спутников по-прежнему отклоняется с отдельным сообщением; CPS_FAST охватывает запись codeplug и IDDB, кадры DATA отправляются последовательно; qdmr поддерживается только для импорта, парсер YAML реализует подмножество (без якорей/алиасов); CHIRP CSV охватывает только FM/NFM.

### Как пользоваться

- **Онлайн**: разместите папку `dist/` после `npm run build` по любому HTTPS-пути (локально/в корне по умолчанию `base: '/'`; workflow GitHub Pages передаёт `--base=/<repo>/`, переопределяется переменной репозитория `SITE_BASE`). Для history-маршрутизации сервер должен возвращать `index.html` для неизвестных путей. В репозитории есть `.github/workflows/deploy.yml` (push в `main`, ежедневная проверка релизов отдельного репозитория прошивки и ручной запуск: синхронизация образов релизов, строгие проверки, тесты, сборка и публикация на GitHub Pages), `.github/workflows/ci.yml` (проверки PR) и `scripts/sync-releases.mjs`; сначала укажите Settings → Pages → Source = GitHub Actions; подробности в [DEVELOPMENT.md](./DEVELOPMENT.md).
- **Локально**: нужны Node.js 22 LTS и npm 10+; выполните `npm install`, затем `npm run dev`; предпросмотр сборки — `npm run build` и `npm run preview`. Подробности в [DEVELOPMENT.md](./DEVELOPMENT.md).
- **Браузер**: Web Serial работает только в настольных браузерах на Chromium (Chrome / Edge) по HTTPS или на localhost; Firefox, Safari и мобильные браузеры не поддерживаются; один последовательный порт может использовать только одна вкладка.

### Языки

Китайский находится в корне (x-default), английский — в `/en/`, русский — в `/ru/`; при переключении языка сохраняются путь страницы, параметры запроса и hash. Старые ссылки `?lang=zh-CN`, `?lang=en`, `?lang=ru` перенаправляются на языковой путь, а ручной выбор хранится в `localStorage` (`rf-ld6100-locale`). Каждая страница динамически задаёт `<html lang>`, canonical, Open Graph / Twitter и ссылки `hreflang` для `zh-CN` / `en` / `ru` / `x-default`; неизвестные пути показывают страницу 404 на языке пути. Если ручного выбора нет и язык браузера не китайский, показывается только закрываемая подсказка без автоматической смены языка. Счётчики используют формы множественного числа `Intl.PluralRules` (английский/русский), числа и даты — форматирование `Intl`.

### Интерфейс и доступность

- Светлая и тёмная темы на токенах RadioFoundry; по умолчанию тема следует системной, её можно переключить в навигационной панели, выбор запоминается. Все цвета (тёмные иллюстрации, LCD/LED, бренды) собраны в `src/styles/tokens.css`; стили и компоненты не содержат жёстко заданных hex-цветов.
- Ссылка пропуска к основному содержимому (skip link), видимая обводка фокуса клавиатуры и отметки `aria-current` в навигации.
- В подвале — карточки помощи Discord (CSS mask с официальным Blurple), сообщества Facebook и GitHub Issues, ссылка на релиз прошивки (на GitHub release отдельного репозитория прошивки, когда релиз есть) и Changelog (до первого релиза — на коммиты main), ссылка на исходный код и метка сборки с хешем коммита (с `-dirty`) и временем в UTC; страницы содержат favicon, карточки Open Graph / Twitter, canonical и трёхъязычные `hreflang` для каждой страницы.

### Текущее состояние и границы безопасности

- Ядра протоколов прошивки / резервного копирования / восстановления, последовательного CPS (CPS и CPS_FAST), сводка различий, черновики/отмена, импорт CHIRP CSV/qdmr, варианты снимков и скрипт синхронизации релизов покрыты тестами с имитацией рации, последовательного порта, GitHub API и проверкой сайта (все 99 тестов проходят: CPS/RFKV/CPS_FAST/CHIRP/qdmr/различия и черновики, ядро/страница прошивки, релизы и синхронизация, локальные инструменты, маршруты/данные сайта и трёхъязычный i18n; строгая проверка `npm run check:site` проходит). 26.12.2026 на реальной Linton LD-6100 (COM4 CH340, сборка прошивки ddfb2bef-dirty) пройдена проверка Web Serial: в функциях есть `CPS_FAST` / `DEBUGLINK` / `SATELLITE_TLE`, чтение CPS_FAST вернуло 7 каналов / 2 контакта / 2 зоны / 1 запись APRS, скачана резервная копия codeplug 1 179 648 байт; переименование одного канала дало сводку различий 13 байт в одном блоке 4 КБ, дифференциальная запись CPS_FAST с проверкой чтением прошла, повторное чтение подтвердило изменение, а восстановление исходного имени снова записано и проверено; чтение пустой IDDB вернуло 0 записей, немедленная отмена во время чтения показала сообщение об отмене и закрыла последовательную сессию, после чего повторное подключение прошло успешно; через прямую сессию `CPS_FAST` в IDDB успешно записана 1 тестовая запись (ID `1000001` / текст `BG2LNY TEST`, сначала стёрт header-блок, записан 1 сектор), обратное чтение показало 1 запись в формате N, затем база очищена и записана пустой (1 сектор), обратное чтение вернуло 0 записей; диагностика порта только для чтения на странице инструментов вернула данные платы (FLASH `ef4014` / `ef4018`, сборка прошивки, список функций); страница прошивки открыла реальный последовательный порт на 115200 и корректно определила, что прошивка не в режиме stub, предложив выключить и включить рацию для входа в Boot ROM. Локальные проверки в настольном Chrome прошли: импорт CHIRP CSV (2 канала / 1 зона) и экспорт, импорт qdmr YAML (3 канала / 2 контакта / 2 зоны / 1 список RX / 1 DTMF), отмена/повтор, автосохранение/восстановление/удаление черновика, режим практики `?sim=ld6100` полностью прошёл Boot ROM → stub → архив копии (zip 3,5 КБ, 2 МиБ Program Flash + 8 КиБ страница калибровки) → запись синтетической прошивки (24 сектора) → восстановление (записано 24 сектора, Data Flash не тронута) → перезагрузка. Проверка на реальной LD-6100 26.12.2026 также прошла: реальная прошивка/полное резервное копирование/восстановление/перезагрузка через Boot ROM (ручное выключение и включение для входа в Boot ROM), сохранение данных после полного выключения питания, отмена записи IDDB во время записи, онлайн-импорт формата C DMR ID на странице инструментов (включая запись во вторую область и поиск на рации), запись/обратное чтение/сохранение спутниковых TLE после перезагрузки, а также запись нескольких таблиц CPS с перезагрузкой и сохранением после перезапуска для контактов, зон, списков RX, DTMF, APRS, общих настроек, DMR ID и имени рации и настроек RFKV. Страницы не имитируют подключение и не сообщают о ложной успешной записи.
- Перед записью сохраните резервную копию; во время прошивки и записи CPS держите рацию включённой с заряженным аккумулятором, не отключайте кабель и не закрывайте страницу.
- Заводские образы прошивки не распространяются вместе с сайтом; восстановление заводской прошивки опирается на резервную копию, сохранённую пользователем заранее.

### Документация и лицензия

- Руководство разработчика (стек, версии окружения, структура, скрипты, соглашения): [DEVELOPMENT.md](./DEVELOPMENT.md)
- Основной репозиторий RadioFoundry: <https://github.com/RadioFoundry/RadioFoundry>
- Спецификации upstream: сайт <https://radiofoundry.org/docs/dev/website> · веб-прошивальщик <https://radiofoundry.org/docs/dev/web-flasher>
- Эталонная реализация и спецификации протоколов: `site/static/js/` и `docs/spec/` в основном репозитории
- Лицензия: MIT License, авторские права The RadioFoundry Authors; участник BG2LNY; данные каталога частот спутников взяты из SatNOGS DB (<https://db.satnogs.org>, CC BY-SA 4.0); онлайн-данные TLE спутников берутся из ежедневного бюллетеня AMSAT (<https://www.amsat.org/tle/daily-bulletin.txt>)