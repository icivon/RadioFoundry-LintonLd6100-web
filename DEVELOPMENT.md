<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# 开发文档 · Development Guide

[简体中文](#zh) · [English](#en) · [Русский](#ru)

---

<a id="zh"></a>

## 简体中文

本文档面向参与 **RadioFoundry · Linton LD-6100** 独立站点开发的开发者，说明技术栈、环境版本要求、目录结构、常用命令、协议核心模块与开发约定。项目用途介绍见 [README.md](./README.md)。

### 技术栈

| 类别 | 技术 | 版本（package.json） | 说明 |
| --- | --- | --- | --- |
| 前端框架 | Vue 3 | `^3.5.13` | Composition API + `<script setup>` + TypeScript |
| 构建工具 | Vite | `^6.0.7` | `@vitejs/plugin-vue` `^5.2.1`；默认 `base: '/'`，部署时通过 `--base=/<repo>/` 或 `SITE_BASE` 指定基址 |
| 路由 | Vue Router | `^4.5.0` | `createWebHistory(import.meta.env.BASE_URL)`，页面懒加载 |
| 状态管理 | Pinia | `^2.3.1` | `preferences` store：界面语言与明暗主题 |
| 国际化 | vue-i18n | `^11.4.14` | Composition API（`legacy: false`），`fallbackLocale: 'en'` |
| 类型系统 | TypeScript / vue-tsc | `~5.7.2` / `^3.4.4` | 严格模式，`vue-tsc -b` 做模板与类型检查 |
| Node 类型 | @types/node | `^22.10.2` | 仅类型声明 |
| 样式 | 原生 CSS + CSS 变量 | — | 无 UI 组件库；全部颜色令牌见 `src/styles/tokens.css`，规范见 `src/style.css` |
| 测试 | Node.js 内置测试运行器 | Node 22 | `node --experimental-strip-types --test`，无第三方测试依赖 |
| 站点资源脚本 | Node + Python（可选） | Node 22 / Python 3 + Pillow / markdown-it-py | `scripts/*.mjs` 生成并校验数据；`prepare-screens.py` 可选重建截图副本；`sync-manual.py` 从上游 `docs/user` 生成 `public/manual/` 英文 / 中文手册包，并合并已入库的 `scripts/manual-ru/` 俄文译文（需 markdown-it-py） |

运行时代码只依赖浏览器标准 API：Web Serial（`navigator.serial`）、File API、`CompressionStream`、Canvas、IndexedDB 等；只从站点自身路径读取 `data/*.json` 静态数据，并在用户触发时下载发布固件镜像，不上传任何数据。

### 环境版本要求

| 项目 | 要求 | 当前验证环境 |
| --- | --- | --- |
| Node.js | **22 LTS 或更新**（建议 ≥ 22.12）；测试脚本依赖 Node ≥ 22.6 的 `--experimental-strip-types` | v22.23.2 |
| npm | 10 或更新 | 10.9.8 |
| Python（可选，仅重建截图副本） | 3.10+ 与 Pillow（`scripts/prepare-screens.py`） | 3.13 / Pillow 13.0.0 |
| 浏览器（开发/调试） | 桌面版 Chromium 内核：Chrome / Edge（Web Serial 仅在此类浏览器可用） | — |
| 浏览器安全上下文 | Web Serial 需要 **HTTPS 或 localhost**；普通 HTTP 局域网地址不可用 | — |
| 真机（可选） | Linton LD-6100 + K 头 CH340 编程线（UART0，115200 baud）；构建与自动化测试不需要 | — |
| 操作系统 | Windows / Linux / macOS（任意可运行 Node 22 的系统） | Windows |

> 注意：Vite 6 本身允许 Node 18/20，但 `vue-i18n` 11.6 声明 `engines.node >= 22`，因此统一要求 Node.js 22 LTS；使用更低的 Node 版本可能出现安装警告或运行异常。

### 安装与常用命令

```sh
npm install            # 安装依赖（CI 使用 npm ci 按 package-lock.json 锁定安装）
npm run dev            # 启动 Vite 开发服务器（默认 http://localhost:5173）
npm run build          # npm run check:site + vue-tsc -b + vite build，产物输出到 dist/
npm run preview        # 本地预览 dist/ 构建产物
npm run typecheck      # 仅 TypeScript / Vue 模板类型检查
npm test               # 全部 98 项回归：CPS 协议/格式/差异/草稿/APRS 符号、刷机页、发布清单与同步、本地工具、站点数据/路由与三语 i18n
npm run test:cps       # CPS：cps-core（14）+ cps-serial（8）+ kv（8）+ cps-fast（6）+ cps-formats（6）+ cps-diff（2）
npm run test:kv        # 设置区 RFKV：解析/编码、记录键与未知键保留、只读版本与写入合并（8）
npm run test:fast      # CPS_FAST：0x1C 帧、INFO/SUMS/READ、LZ4/空白块、patch 优先与 BASE 回退、staged 状态（6）
npm run test:formats   # CHIRP CSV / qdmr YAML 导入导出与解析器边界（6）
npm run test:diff      # 写入差异摘要与本地草稿编解码/存储容错（2）
npm run test:flasher   # 刷机相关：flasher-core（16）+ flasher-page（4）+ releases（4）+ release-sync（1）
npm run test:i18n      # i18n：三语键集合、复数分支占位符与未翻译 CJK（3）
npm run test:site      # 站点：语言路径、每页 URL、本地化格式、截图副本与电台数据（5）
npm run test:tools     # 工具：IDDB 构建、TLE 解析/频率匹配/打包/推送协议、文件校验解包与诊断摘要（14）
npm run check:site     # 严格检查：data JSON、截图副本、SVG、硬编码 hex、本地链接与页面/三语文案
npm run data:build     # 由 src/data 与 public/assets 重新生成 public/data/*.json 与电台 SVG
npm run sync:releases  # 从独立固件仓库 icivon/RadioFoundry-LintonLd6100 的 GitHub Releases 同步 LD-6100 清单与镜像（支持 --api/--out 用于模拟测试）
npm run sync:satellite-frequencies  # 从 SatNOGS DB 刷新工具页卫星 FM 频率快照（写入 src/data/satellite-frequencies.ts）
npm run sync:tle       # 从 AMSAT 每日公报刷新工具页 TLE 同源快照（写入 public/data/amsat-daily-bulletin.txt，支持 --url/--out/--allow-stale）
```

提交改动前至少运行 `npm run typecheck`、`npm test` 与 `npm run build`（`build` 已内含 `check:site`）。

### 目录结构

```text
radioFoundry-LintonLd6100-web/
├─ public/
│  ├─ assets/               图标、截图、screens/{1x,2x,4x}/ 整数倍副本（含 12 张 otherTheme 变体）、ld6100-frame.svg、ld6100-boot.svg
│  ├─ data/                 screens.json / radios.json / releases.json / site.json 与 amsat-daily-bulletin.txt（运行时公共数据）
│  └─ firmware/ld6100/      同步得到的 LD-6100 发布镜像与清单（当前为空）
├─ scripts/
│  ├─ prepare-screens.py    Pillow 由 4x 源图生成基础截图 1x/2x/4x，并由已入库的 1x 变体派生 2x/4x 主题截图
│  ├─ sync-manual.py        从上游 RadioFoundry docs/user 生成 public/manual/ 的用户手册索引、章节 HTML 与引用截图，并合并 scripts/manual-ru/ 俄文译文（需 markdown-it-py）
│  ├─ manual-ru/            已入库的 23 章俄语 User Manual HTML 译文（由 sync-manual.py 合并）
│  ├─ build-data.mjs        生成 data/*.json 与电台 SVG，支持 --check 校验一致性
│  ├─ check-site.mjs        严格站点规范检查
│  ├─ sync-releases.mjs     同步独立固件仓库 GitHub Releases（`--repo` / `--out` / `--api`）
│  ├─ sync-satellite-frequencies.mjs  从 SatNOGS DB 刷新卫星 FM 频率目录（LD-6100 频段内、按 NORAD ID 归并）
│  └─ sync-amsat-tle.mjs    从 AMSAT 每日公报抓取 TLE 同源快照（支持 --allow-stale 保留旧快照）
├─ src/
│  ├─ pages/                8 个页面 + NotFoundPage（404）
│  ├─ components/           CpsWorkspace / CpsIddbPanel / CpsKvPanel / CpsTables / RadioIllustration / StatusBadge / PageHeader / tools/ (IddbTool / TleTool / FileTool / DiagnoseTool)
│  ├─ data/                 screens.ts（截图单一数据源）、radio-ld6100.ts（电台结构数据）、satellite-frequencies.ts（SatNOGS 同步的卫星 FM 频率快照）
│  ├─ lib/
│  │   assets.ts / locale.ts / seo.ts / format.ts
│  │   cps/                 CPS 协议与文件格式核心
│  │   flasher/             刷机 / 备份 / 恢复核心、manifest、stamp、codec 暂存、练习模式、诊断与发布
│  │   tools/               IDDB 构建、卫星 TLE 与推送、文件校验解包、诊断摘要与下载辅助
│  ├─ i18n/                 三语消息（messages / cps-extra / cps-tables / cps-kv / cps-io / flash-extra / tools-extra）
│  ├─ router/index.ts       语言前缀路由（/:lang(en|ru)?）与 404
│  ├─ stores/preferences.ts Pinia：语言、主题
│  ├─ styles/tokens.css     全部颜色设计令牌
│  ├─ App.vue / main.ts / style.css
├─ tests/                   Node 内置测试
├─ .github/workflows/       ci.yml（PR 检查）、deploy.yml（Pages 发布与每日发布/AMSAT TLE 快照同步）
├─ vite.config.ts / tsconfig*.json / package.json / package-lock.json
├─ README.md                项目用途介绍（三语）
└─ DEVELOPMENT.md           本文件（三语）
```

### 协议核心模块

所有协议与格式代码与 UI 解耦，不依赖 DOM，因此可以直接在 Node 中运行回归测试。

**CPS（`src/lib/cps/`）**

| 模块 | 职责 |
| --- | --- |
| `codeplug.ts` | `.bin` codeplug 编解码（`decodeCodeplug` / `encodeCodeplug`）、空白文档、信道 / 联系人 / 区域模型与 CSV |
| `tables.ts` | 常规设置（电台名称、本机 DMR ID、保持字段）、两行开机文字、RX 组（76 组 × 32）、DTMF（63）、APRS（8）结构、校验与 CSV |
| `aprs-symbols.ts` | APRS 符号标准数据：主表（`/`）与备用表（`\`）各 94 个符号（ASCII 33–126）及中英文名称、0–9 / A–Z 叠加字符、符号表/符号码校验与本地化显示 |
| `iddb.ts` | DMR ID 数据库：格式 N（定长记录，文本长度 16/24/32/48）与格式 C（4 KB 页 + 字典压缩），12 字节头、容量估算、格式转换、写入结果（`IddbWriteResult`） |
| `radioid.ts` | RadioID CSV/JSON 解析、内置模板、长度上限、按 ID 合并/替换、记录与 CSV 互转 |
| `kv.ts` | Codeplug 设置区 RFKV（EEPROM `0xE000–0xEFFF`，4 KB）：头与 CRC-32 校验、标量键（ARS 服务器、IP 网关、4 个提示音开关）与 32 字节信号音记录键编解码、未知键保留、更高版本只读、`areaForWrite` 写入合并 |
| `fastlink.ts` | CPS_FAST 协议（命令 `0x1C`）：`FastLink` / `FastError`、INFO 探测、SUMS 分组、READ 流式重组与 CRC 校验、BEGIN/BLOCK/DATA/END/COMMIT/STATUS/ABORT、LZ4/空白块/patch 写入与 BASE 拒绝回退 plain、staged 状态轮询 |
| `serial.ts` | Web Serial 会话（`Ld6100CpsSession`）：`VERSION` / `INFO_CHIP` 探测、读取 codeplug（CPS_FAST 可用时按 4 KB 块读取，失败回退 CPS 扇区）、`previewCodeplugWrite` 生成写入前差异摘要、白名单区域差异写入与回读校验（白名单含常规设置与开机文字 `0x7540–0x755F`；写入前重新读取并合并电台设置区；可选 `keepIdentity` 只保留未修改的电台名称 / 本机 DMR ID / 两行开机文字，已修改字段照常写入；CPS_FAST 写失败回退 CPS）、写入后发送 C 5 重载、IDDB 读取与差异写入（CPS_FAST 可用时优先 direct 会话：先擦除 header 块再写其他变更块，最后写回完整 header 并逐块回读校验；不可用时回退 CPS 扇区；可被 `close()` 取消）；白名单外地址一律拒绝写入 |
| `chirp.ts` | CHIRP CSV 导入/导出：FM/NFM 信道、双工/亚音/功率映射、80 信道 Zone 拆分、跳过项 notes；DMR 导出时跳过并提示 |
| `yaml.ts` | qdmr 导入所需的 YAML 子集解析器（块/流式 map/list、引号与转义、块标量、注释、本地标签；拒绝锚点/别名、多文档、重复 key 等） |
| `qdmr.ts` | qdmr YAML 导入映射：射频身份、联系人、DTMF、RX 组、APRS、信道（FM/DMR）、区域（A/B 拆分）、通用设置，以及映射限制/忽略项的 notes |
| `diff.ts` | `summarizeWrite`：比较基线/待写字节在写白名单内的差异，统计总字节、4 KB 块地址及按信道/联系人/区域/RX 组/DTMF+APRS/通用身份/设置区/其他的分类字节数 |
| `draft.ts` | 本地草稿：`rf-ld6100-cps-draft-v1`（`localStorage` 保存 base64 原始镜像 + 表格 JSON），编解码、损坏清理与存储异常容错 |

**刷机（`src/lib/flasher/`）**

| 模块 | 职责 |
| --- | --- |
| `ld6100.ts` | 机型常量：HR_C7000 + FD6818、程序 Flash 2 MiB（`0x03000000` 起，应用入口 `0x0300C000`，codec 槽 `0x031E8000–0x03200000`）、数据 Flash 16 MiB（校准页 8 KiB 位于 `0x020000`）、备份分件与固件类型判定 |
| `stub.ts` / `stub-data.ts` | 通用 Boot ROM stub 的加载、握手与内存准备；`stub-data.ts` 为内嵌 stub 代码与补丁块 |
| `backup.ts` | 备份包 `rfoundry-backup/1`（兼容 `odr-backup/1`）的生成、解析与校验，文件名 `LD6100_Backup_YYYY-MM-DD.zip` |
| `session.ts` | `Ld6100Flasher` 会话：连接 / 附着、识别、备份、固件校验与写入、恢复、重启及进度回调；本连接写入/恢复通过校验后重启跳过复位前的重复 SPI 回读，重启前先短 HELLO 探测，stub 无应答时返回 `loader-gone` 并关闭串口；备份页校准页默认勾选、可取消，勾选完整数据 Flash 时按上游规则自动勾选并锁定并在取消后恢复原选择 |
| `bytes.ts` / `lz4.ts` / `zip.ts` | CRC / 字节辅助、LZ4 块解压、ZIP 读写（不依赖第三方库） |
| `manifest.ts` | 发布清单 `rfoundry-release/1` / `odr-release/1` 校验：板级、目标范围、保护区、codec profile；无清单本地构建用 `devManifest`，`trustImage` 统一产出可信镜像与板级配置 |
| `stamp.ts` | 镜像内 `RFoundryStmp`（32 字节）时间戳读取、写入与机型字段校验 |
| `codecsave.ts` | codec 槽暂存：`CodecStore` 接口、IndexedDB（`rfoundry-flasher`）与内存实现、按板型/profile 保存与读取 |
| `practice.ts` | 练习模式：解析 `#sim=ld6100` / `?sim=ld6100`，`PracticeRadio` 在内存中模拟 Boot ROM、stub、Flash 与串口流 |
| `diag.ts` | 分级诊断日志（`note` / `wire` / `error`）与 `rfoundry-diag/1` 报告导出 |
| `releases.ts` | 读取 `data/releases.json` / `data/site.json`，下载并校验发布清单与镜像（大小、SHA-256、板级、版本） |

**本地工具（`src/lib/tools/`、`src/components/tools/`）**

- `iddb-build.ts`：解析 RadioID CSV/JSON 或 `id,text` CSV/JSON，按国家与关键词筛选，生成格式 N/C、长度 16/24/32/48 的 LD-6100 IDDB 镜像（`.bin`）与 CSV 预览；工具页另支持从 RadioID 在线获取并直接写入电台（`IddbTool.vue`），在线下载和写入过程都可取消。
- `satellite.ts` / `satellite-radio.ts`：解析 TLE、校验校验和与 30 天龄期、构建 schema v3 bundle；在线数据源为 AMSAT 每日公报（`https://www.amsat.org/tle/daily-bulletin.txt`），因 AMSAT 不发送 CORS 头，默认读取构建时抓取的同源快照 `public/data/amsat-daily-bulletin.txt`（快照缺失时再尝试直播地址），自定义 URL 需允许跨域；`matchedProfileById` 优先返回固件内置 17 颗卫星配置，其余按 NORAD ID 匹配 `src/data/satellite-frequencies.ts` 中的 SatNOGS DB FM 频率快照（可用 `npm run sync:satellite-frequencies` 刷新），选中后自动填入 RX/TX/亚音并允许手工覆盖；记录数仍严格限制 10 颗。写入时检查固件协议版本（>4 个配置需 v6）、电台频段，分块写入 TLE 与频率配置，提交后回读清单、历元与频率配置，异常时发送中止。`satellite-radio.ts` 同时导出 `LD6100_SATELLITE_STORE`，对应固件 `boards/ld6100/flash_ld6100.c` 的 `satellite_addr = 0x90A000`、`satellite_size = 0x3000`（journal 与 open-firmware EEPROM 之间的 3 个 4 KiB 扇区，`CONFIG_SATELLITE_TLE` 开启时映射），并校验最大 10 条 / 1910 字节序列化数据不超过该存储区；网站经 debug-link `0x26` 写入，不直接访问该 Flash 地址。
- `inspect.ts`：本地计算 SHA-256，识别 2 MiB 程序 Flash 镜像（启动标志 / codec 槽）、固件限制（`inspectFirmware`）以及 `.zip` 备份包（`openBundle` 已校验分件 SHA-256），并可解包下载任意条目。
- `diagnose.ts`：汇总 `Ld6100CpsSession.connect()` 的 VERSION / INFO_CHIP 只读结果（板型、固件、UID、功能特性）并生成可复制的诊断报告；不发送任何写入命令。
- 界面组件位于 `src/components/tools/`，文件输入使用隐藏 input + 可见按钮，错误统一通过三语 `tools-extra.ts` 显示。

**站点数据、路由与格式化（`src/lib/`、`src/data/`）**

- `screens.ts` 与 `radio-ld6100.ts` 是截图与电台结构的唯一数据源；`npm run data:build` 生成 `public/data/screens.json`、`radios.json` 与 `public/assets/ld6100-frame.svg`、`ld6100-boot.svg`，`scripts/check-site.mjs` 校验生成物与源一致。
- `locale.ts` 负责语言前缀（中文根路径，en/ru 前缀）、`?lang=` 兼容与 `localePath`；`seo.ts` 为每页设置 title/description、canonical、hreflang 与 OG/Twitter（404 设 `noindex`）；`format.ts` 封装 `Intl` 复数、数字、日期与 UTC 构建时间。

### 界面与国际化约定

- 所有用户可见文案放在 `src/i18n/`：`messages.ts` 为基础页面文案（含每页 `meta` 与 404 文案），`cps-extra.ts`、`cps-tables.ts`、`cps-kv.ts`、`cps-io.ts`、`flash-extra.ts`、`tools-extra.ts` 按功能分文件，由 `index.ts` 合并进 `zh-CN` / `en` / `ru` 三套消息。
- 路由与语言：中文位于根路径、英文 `/en/`、俄文 `/ru/`；路由表在 `src/router/index.ts`（`/:lang(en|ru)?` + 各页面，页面懒加载），未知路径进入 `NotFoundPage` 而非重定向。旧的 `?lang=zh-CN|en|ru` 由全局守卫重定向到对应路径并保留其他查询参数与 hash，`/zh/` 转到根路径；选择语言时保留当前页面。
- 新增或修改文案必须同步三种语言，专名保持不译（`Linton LD-6100`、`RadioFoundry`、`CPS`、`DMR ID` 等）；英/俄语计数文案使用 vue-i18n 的 `|` 复数分支（俄语 4 分支），各分支占位符必须相同；`npm run test:i18n` 检查键集合、按复数分支比较占位符与未翻译 CJK。
- 数字与日期统一通过 `src/lib/format.ts`（`Intl.NumberFormat` / `DateFormat` / `PluralRules`，构建时间使用 UTC）；不要手写单位或日期拼接。
- SEO/元信息由 `src/lib/seo.ts` 的 `applyPageHead()` 在路由切换时更新：`<html lang>`、title、description、canonical、`hreflang`（zh-CN/en/ru/x-default）、Open Graph 与 Twitter；404 页面移除 canonical 并设 `noindex`。
- 主题切换通过 `<html data-theme="dark|light">` 与 `src/styles/tokens.css` 的 CSS 变量实现，默认跟随系统并记住手动选择；`style.css`、`FlashPage.vue`、`RadioIllustration.vue` 等不得硬编码 hex 颜色，Discord 图标使用 CSS mask，由 `npm run check:site` 强制检查。
- 截图页使用 `SCREENS` 分组与 1x/2x/4x 整数倍副本（`srcset`）；`otherTheme` 条目在勾选“同时显示其他配色与主题”后显示，标题按主题（`light` / `high_contrast` / `night`）或高亮色（`red` / `yellow` / `light_blue`）用 `screens.inTheme` / `screens.inColor` 拼接；变体 1x 原图来自固件 UI 图库 `docs/ux/screens/160x128` 并已入库，`prepare-screens.py` 派生 2x/4x。
- CPS 编辑器状态：`touch()` 后 500 ms 合并一次撤销快照（最多 20 步，`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`，输入框内不拦截快捷键），800 ms 自动保存草稿；载入/新建/打开/保存/成功写入时通过 `markDocumentLoaded` / `markSaved` 重置历史与草稿；点击写入先由 `previewCodeplugWrite` 弹差异摘要对话框，确认后再执行 `writeCodeplug`；IDDB 面板的取消按钮先触发 `cancel` 让父组件清空会话引用，再 `close()` 中断等待中的串口操作。

### 测试

| 文件 | 数量 | 覆盖范围 |
| --- | --- | --- |
| `tests/cps-core.test.mjs` | 13 | codeplug 编解码、IDDB N/C、RadioID 导入导出、表格与 CSV、信道原生数字模式 tag、亚音与功率选项 |
| `tests/cps-serial.test.mjs` | 9 | 模拟串口下的 CPS 会话：探测、读取、白名单写入与 C 5 重载、保留身份、设置区重新读取与合并、写前差异摘要、CPS_FAST 分块/patch 主路径与回退、IDDB 流程（含 CPS_FAST direct 写入） |
| `tests/kv.test.mjs` | 8 | RFKV 设置区：空/损坏/高版本状态、标量键增删改与范围校验、未知键与信号音记录键保留、记录 32 字节布局、写入合并优先级 |
| `tests/cps-fast.test.mjs` | 6 | CPS_FAST 协议：INFO 探测与 busy 重试、SUMS 分组、READ 重组与重试、直接写入与 DATA 长度、patch 优先与 BASE 拒绝回退 plain、staged 状态与失败提交 |
| `tests/cps-formats.test.mjs` | 6 | CHIRP CSV 导入/导出与 roundtrip、YAML 子集解析器、qdmr 全映射与错误文档 |
| `tests/cps-diff.test.mjs` | 2 | `summarizeWrite` 分类/块统计与白名单过滤、草稿编解码/存储容错与损坏清理 |
| `tests/flasher-core.test.mjs` | 16 | LZ4 / ZIP、manifest / stamp / codec、stub 协议、备份包、`FakeC7Radio` 会话全流程、恢复不写数据 Flash |
| `tests/flasher-page.test.mjs` | 4 | 刷机页纯逻辑：风险提示节奏、备份/电量门禁、练习模式判断、诊断报告 |
| `tests/releases.test.mjs` | 4 | 发布清单加载与过滤、manifest/镜像校验、下载失败回退 |
| `tests/release-sync.test.mjs` | 1 | 本地模拟 GitHub API 端到端验证 `sync-releases.mjs`：草稿/他板过滤、清单与镜像写入、API 失败写入空索引 |
| `tests/tools.test.mjs` | 16 | IDDB 构建与格式 N/C 回读、RadioID 在线源解析/回退与中途取消、TLE 校验与 bundle、AMSAT 每日公报快照优先与直播回退及自定义 URL、AMSAT 公报覆盖内置 FM 频率与同步脚本保留旧快照、卫星频率目录自动匹配与内置优先、卫星写入协议（分块/中止/频段/版本）、LD-6100 卫星存储区映射与最大 TLE 容量校验、备份包解包、诊断摘要、LD-6100 `SATELLITE_TLE` 推送门控 |
| `tests/site.test.mjs` | 5 | 语言路径与旧参数、每页 URL、复数/数字/UTC 格式化、截图文数据与 PNG 尺寸、电台 frame/boot SVG |
| `tests/i18n.test.mjs` | 3 | 三语键集合与空值、按复数分支的占位符一致性、en/ru 未翻译 CJK |

测试直接导入 `src/lib/**/*.ts` 与 `src/data/*.ts`（依赖 Node 的 `--experimental-strip-types`），因此核心模块应保持纯 TypeScript、无 DOM 依赖、仅使用 `import type` 引入类型。若修改协议常量、路由/数据或文案，请同步更新或新增对应测试。

### 构建与部署

- `vite.config.ts` 默认 `base: '/'`；部署到子路径时传入绝对基址（`npm run build -- --base=/<repo>/`），运行期 `data/*.json` 与资源按 `import.meta.env.BASE_URL` 解析。GitHub Pages 工作流自动按仓库名推导 `--base`，可用仓库变量 `SITE_BASE` 覆盖（`*.github.io` 仓库为 `/`）。
- `npm run build` 先运行 `npm run check:site`（`build-data.mjs --check` 校验截图副本、数据与 SVG；`check-site.mjs` 检查硬编码 hex、本地链接、静态内部路由链接、页面与三语 meta、`data/*.json` 可解析、`releases.json` 资源存在及电台 SVG 关键标记），失败会阻止构建；随后执行 `vue-tsc -b` 与 `vite build`。
- 路由使用 History 模式（含 `/en/`、`/ru/` 前缀），服务器需把未知路径回退到 `index.html`；GitHub Pages 通过复制 `index.html` 为 `404.html` 实现，前端再按路径渲染对应语言的 404 页面（`noindex`）。
- Web Serial 只在 HTTPS 或 localhost 生效；本地开发用 `npm run dev`，验收构建用 `npm run preview`。
- `__BUILD_COMMIT__`、`__BUILD_TIME__`、`__BUILD_DIRTY__` 由 `vite.config.ts` 注入；CI 环境默认 `dirty=false`（可用 `BUILD_DIRTY=1` 覆盖），页脚以 UTC 显示提交号（含 `-dirty`）、构建时间、固件发布与 Changelog 链接。
- **GitHub Pages 自动发布（`.github/workflows/deploy.yml`）**：在 push `main`、每日 UTC 03:17 定时同步独立固件仓库发布与 AMSAT TLE 快照及 Actions 手动触发时运行；步骤为 `npm ci` → `node scripts/sync-releases.mjs`（无发布或网络失败时写入空列表并继续）→ `node scripts/sync-amsat-tle.mjs --allow-stale`（抓取 AMSAT 每日公报写入 `public/data/amsat-daily-bulletin.txt`，失败时保留已提交快照）→ `npm run typecheck` → `npm test` → `npm run check:site` → `npm run build -- --base=...` → 复制 `404.html` → 上传并部署到 GitHub Pages。首次使用需在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**；自定义域名或路径可在 **Settings → Secrets and variables → Actions → Variables** 添加 `SITE_BASE`（如 `/` 或 `/custom-path/`）。
- **PR 检查（`.github/workflows/ci.yml`）**：`pull_request` 与手动触发，依次运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run check:site`、`npm run build`（不发布）。
- **发布同步（`scripts/sync-releases.mjs`）**：查询独立固件仓库 `icivon/RadioFoundry-LintonLd6100` 的 GitHub Releases（可用 `--repo` 或 `GITHUB_REPOSITORY_RELEASES` 覆盖），筛选 `rfoundry-release/1` 且 `board=ld6100` 的 manifest 与镜像，写入 `public/data/releases.json`、`public/data/site.json` 与 `public/firmware/ld6100/`；无发布时写入空索引，页面仅隐藏发布选择器，不显示额外提示，本地 `.bin` 选择不受影响。脚本支持 `--repo` / `--out` / `--api`；`tests/release-sync.test.mjs` 用本地模拟 GitHub API 验证了清单/镜像导入与失败回退。真实镜像同步仍待该独立固件仓库出现首个 release 后验证。
- **AMSAT TLE 快照（`scripts/sync-amsat-tle.mjs`）**：抓取 `https://www.amsat.org/tle/daily-bulletin.txt`（可用 `--url` 或 `AMSAT_TLE_URL` 覆盖），校验第 1/2 行成对且数量不少于 10 条后原子写入 `public/data/amsat-daily-bulletin.txt`（可用 `--out` 覆盖）；`--allow-stale` 在抓取失败时保留现有快照并继续构建，便于 GitHub Actions 每日更新。浏览器端优先读取该同源快照，快照不可用时再尝试直播 URL（AMSAT 无 CORS 头，直接用浏览器抓取通常会失败）。

### 代码与安全约定

- 从 RadioFoundry 仓库迁移代码时保留 SPDX 与版权头（`SPDX-License-Identifier: MIT`、`Copyright (c) 2026 The RadioFoundry Authors`）。
- 协议常量与语义以 RadioFoundry 仓库 `site/static/js/`、`docs/spec/` 以及上游规范 `https://radiofoundry.org/docs/dev/website`、`https://radiofoundry.org/docs/dev/web-flasher` 为准；修改前先核对规范。
- **安全边界**：备份恢复绝不写 16 MiB 数据 Flash、绝不写 Boot ROM / bootloader；CPS 写入只允许白名单区域；CPS 仅支持运行 RadioFoundry 固件的电台，不支持原厂 CPS 专有文件；无 manifest 的固件标记为 dev，发布镜像必须通过大小、SHA-256、板级与范围校验。
- 只有已在 LD-6100 真机烟测通过的具体硬件流程才能描述为“已验证”；未验证流程仍不得标为已验证，页面不得伪造连接或写入成功状态；练习模式必须明确标识为模拟。
- 修改后运行 `npm run typecheck`、`npm test` 与 `npm run build`（含 `check:site`）并确认通过；改动 `src/data/` 或截图资源后运行 `npm run data:build`（截图副本用 `python scripts/prepare-screens.py` 重建）。

### 已知限制与后续工作

- 真机烟测状态（2026-12-26，Linton LD-6100，COM4 CH340，build ddfb2bef-dirty）：已通过 Web Serial 连接与特性识别（含 `CPS_FAST` / `DEBUGLINK` / `SATELLITE_TLE`）、CPS_FAST 读取（7 信道 / 2 联系人 / 2 区域 / 1 APRS）、codeplug 备份下载（1,179,648 字节）、单信道修改的差异摘要（13 字节 / 1 个 4 KB 块）、CPS_FAST 差异写入与回读校验、重读确认、恢复原值再写入校验、空 IDDB 读取与读取中立即取消（取消提示、会话关闭、可重新连接）、IDDB 通过 CPS_FAST direct 写入 1 条（ID `1000001` / `BG2LNY TEST`，先擦除 header 块，写入 1 个扇区）并回读确认格式 N、随后清空写入空库（1 个扇区）并回读 0 条、工具页只读串口诊断读取板级/FLASH/build/特性、刷机页真实串口在 115200 打开并正确判断应用固件不在刷机 stub、提示需关机再开机进入 Boot ROM。桌面 Chrome 本地烟测通过：CHIRP CSV 导入 2 信道/1 区域并导出、qdmr YAML 导入 3 信道/2 联系人/2 区域/1 RX 组/1 DTMF、撤销/重做、草稿自动保存/恢复/丢弃、练习模式完整流程（修复练习模式连接时异步 greeting 被 `waitForRom` 清掉的时序 bug，改为 `enterBootRom` 主动 `practice.greet()`；Boot ROM greeting → 8 KiB stub → 识别 RadioFoundry 固件/FLASH ID/codec 槽 → 备份 3.5 KB zip（2 MiB 程序 Flash + 8 KiB 校准页）→ 写入合成镜像 24 扇区 → 再次写入 0 扇区（原本一致）→ 恢复 24 扇区且数据 Flash 未写 → 重启）。2026-12-26 的 LD-6100 真机烟测还通过了以下项目：真机 Boot ROM 刷机 / 完整备份 / 恢复 / 重启（手动断电上电进入 Boot ROM）；电台完整断电重启后数据保留；IDDB 写入中取消；工具页 DMR ID 格式 C 在线导入（含跨区 2 写入与电台查询）；工具页卫星 TLE 通过 Web Serial 写入、回读校验及重启后保留；CPS 联系人、区域、RX 组、DTMF、APRS、常规设置、本机 DMR ID/名称与 RFKV 多表写入、重载与重启保留。旧固件无 `satellite` 存储区映射时页面仍显示专用提示并拒绝写入。页面不会模拟连接或假报写入成功。
- CPS_FAST 目前用于 codeplug 读写与 IDDB 写入（IDDB 在固件支持时走 direct 会话，header 块先擦除再写回，不支持时回退经典 CPS 扇区）；`data()` 逐条顺序发送 DATA 帧而非流水线，超时由 transport 负责；`FastError` 除 `RANGE` 外不回退到 CPS 而是报错。qdmr 仅支持导入，YAML 解析器为子集实现（不支持锚点/别名/多文档），部分不可映射项只记录 notes；CHIRP CSV 仅覆盖 FM/NFM。codeplug 信道支持常规 DMR 字段（colorCode/timeslot/contact/rxList/rxOnly），并按 RFKV 信道 tag 识别与写入 P25/NXDN/YSF 原生数字模式及其参数；FM 信道才使用收发亚音，数字模式使用各自参数，功率以 LD-6100 的电台默认 / 低 L / 高 H 档位选择。
- 独立固件仓库发布同步：`sync-releases.mjs` 默认读取 `icivon/RadioFoundry-LintonLd6100` 的 GitHub Releases，已用本地模拟 API 端到端验证清单与镜像导入；站点仅隐藏发布选择器、不显示额外提示，本地固件 `.bin` 选择照常可用。真实镜像同步与发布选择器仍待独立固件仓库出现首个 release 后验证。
- 工具页的 IDDB 已支持从 RadioID 在线获取并直接写入电台，在线下载和导入过程均可中途取消（取消导入会立即关闭串口会话并提示已取消），格式 C 导入与跨区 2 写入已通过 LD-6100 真机烟测；只读串口诊断已在 LD-6100 真机验证；卫星 TLE 存储区已在固件中映射（`0x90A000`，3 个扇区，`0x3000`），工具页通过 Web Serial 写入、回读校验及重启后保留已通过真机烟测。
- 本仓库截图页现有 10 张基础截图 + 12 张来自固件 UI 图库的 `otherTheme` 变体（`home_dmr`、`channels` 的 night/light/high_contrast/red/yellow/light_blue），其余菜单截图暂无主题变体；`screens.json` 已包含 `otherTheme` 字段并通过 `check:site` 校验。

### 相关规范与许可

- RadioFoundry 主仓库：<https://github.com/RadioFoundry/RadioFoundry>
- 上游规范：站点 <https://radiofoundry.org/docs/dev/website> · Web 刷机器 <https://radiofoundry.org/docs/dev/web-flasher>
- 协议规范：主仓库 `docs/spec/`（`cps-fast.md`、`cps-protocol.md`、`open-firmware-cps.md`、`iddb-compact.md`、`codeplug-settings.md` 等）
- 许可：MIT License，版权归 The RadioFoundry Authors；贡献者 BG2LNY

---

<a id="en"></a>

## English

This guide is for developers working on the **RadioFoundry · Linton LD-6100** standalone site. It covers the tech stack, environment version requirements, project layout, common commands, protocol core modules and development conventions. For what the project is and how to use it, see [README.md](./README.md).

### Tech stack

| Area | Technology | Version (package.json) | Notes |
| --- | --- | --- | --- |
| Framework | Vue 3 | `^3.5.13` | Composition API + `<script setup>` + TypeScript |
| Build | Vite | `^6.0.7` | `@vitejs/plugin-vue` `^5.2.1`; `base: '/'` by default, deploys pass `--base=/<repo>/` or set `SITE_BASE` |
| Routing | Vue Router | `^4.5.0` | `createWebHistory(import.meta.env.BASE_URL)`, lazy-loaded pages |
| State | Pinia | `^2.3.1` | `preferences` store: locale and light/dark theme |
| i18n | vue-i18n | `^11.4.14` | Composition API (`legacy: false`), `fallbackLocale: 'en'` |
| Types | TypeScript / vue-tsc | `~5.7.2` / `^3.4.4` | Strict mode; `vue-tsc -b` checks templates and types |
| Node types | @types/node | `^22.10.2` | Type declarations only |
| Styling | Plain CSS + CSS variables | — | No UI component library; all colour tokens live in `src/styles/tokens.css` |
| Tests | Node.js built-in test runner | Node 22 | `node --experimental-strip-types --test`, no third-party test dependencies |
| Site asset scripts | Node + Python (optional) | Node 22 / Python 3 + Pillow / markdown-it-py | `scripts/*.mjs` generate and check data; `prepare-screens.py` regenerates screen copies; `sync-manual.py` builds the `public/manual/` English/Chinese bundle from upstream `docs/user` and merges the checked-in Russian translations under `scripts/manual-ru/` (requires markdown-it-py) |

Runtime code relies only on standard browser APIs: Web Serial (`navigator.serial`), File API, `CompressionStream`, Canvas, IndexedDB and so on. It only reads static `data/*.json` from the site's own path and downloads release images when the user asks; no data is uploaded.

### Environment requirements

| Item | Requirement | Verified environment |
| --- | --- | --- |
| Node.js | **22 LTS or newer** (≥ 22.12 recommended); tests rely on `--experimental-strip-types` (Node ≥ 22.6) | v22.23.2 |
| npm | 10 or newer | 10.9.8 |
| Python (optional, screen copies only) | 3.10+ with Pillow (`scripts/prepare-screens.py`) | 3.13 / Pillow 13.0.0 |
| Browser (dev / debugging) | Desktop Chromium-based: Chrome / Edge (Web Serial works only there) | — |
| Secure context | Web Serial requires **HTTPS or localhost**; plain HTTP on a LAN will not work | — |
| Real hardware (optional) | Linton LD-6100 + K-plug CH340 programming cable (UART0, 115200 baud); not needed for builds or automated tests | — |
| OS | Windows / Linux / macOS (any system that runs Node 22) | Windows |

> Note: Vite 6 itself allows Node 18/20, but `vue-i18n` 11.6 declares `engines.node >= 22`, so the project requires Node.js 22 LTS. Older Node versions may emit install warnings or misbehave.

### Install and common commands

```sh
npm install            # install dependencies (CI uses npm ci with package-lock.json)
npm run dev            # start the Vite dev server (default http://localhost:5173)
npm run build          # npm run check:site + vue-tsc -b + vite build, output in dist/
npm run preview        # preview the dist/ build locally
npm run typecheck      # TypeScript / Vue template type check only
npm test               # all 98 regression tests: CPS protocol/formats/diff/draft/APRS symbols, flasher page, releases and sync, local tools, site and trilingual i18n
npm run test:cps       # CPS: cps-core (14) + cps-serial (8) + kv (8) + cps-fast (6) + cps-formats (6) + cps-diff (2)
npm run test:kv        # RFKV settings area: decode/encode, record/unknown-key preservation, read-only versions and write merge (8)
npm run test:fast      # CPS_FAST: 0x1C frames, INFO/SUMS/READ, LZ4/blank blocks, patch-first and BASE fallback to plain, staged status (6)
npm run test:formats   # CHIRP CSV / qdmr YAML import/export and parser edge cases (6)
npm run test:diff      # pre-write difference summary and local draft encode/decode/storage tolerance (2)
npm run test:flasher   # flasher-related: flasher-core (16) + flasher-page (4) + releases (4) + release-sync (1)
npm run test:i18n      # i18n: trilingual keys, plural-branch placeholders and untranslated CJK (3)
npm run test:site      # site: locale paths, per-page URLs, Intl formatting, screen copies and radio data (5)
npm run test:tools     # tools: RadioID online import and cancellation, TLE sources/frequency catalog/parse/bundle/push, file inspection and diagnostics summary (16)
npm run check:site     # strict check: data JSON, screen copies, SVGs, hard-coded hex, local links, pages and copy
npm run data:build     # regenerate public/data/*.json and radio SVGs from src/data and public/assets
npm run sync:releases  # sync LD-6100 manifests and images from the standalone firmware repo icivon/RadioFoundry-LintonLd6100 GitHub Releases (--api/--out for mock tests)
npm run sync:satellite-frequencies  # refresh the tools page satellite FM frequency snapshot from SatNOGS DB (src/data/satellite-frequencies.ts)
npm run sync:tle       # refresh the tools page TLE snapshot from the AMSAT daily bulletin (public/data/amsat-daily-bulletin.txt; --url/--out/--allow-stale)
```

Before committing, run at least `npm run typecheck`, `npm test` and `npm run build` (`build` already runs `check:site`).

### Project layout

```text
radioFoundry-LintonLd6100-web/
├─ public/
│  ├─ assets/               Icons, screenshots, screens/{1x,2x,4x}/ copies (including 12 otherTheme variants), ld6100-frame.svg, ld6100-boot.svg
│  ├─ data/                 screens.json / radios.json / releases.json / site.json and amsat-daily-bulletin.txt (runtime data)
│  └─ firmware/ld6100/      Synced LD-6100 release images and manifests (currently empty)
├─ scripts/
│  ├─ prepare-screens.py    Pillow: 1x / 2x / 4x base copies from 4x sources, 2x/4x theme copies derived from checked-in 1x variants
│  ├─ sync-manual.py        builds the public/manual/ user manual index, chapter HTML and referenced screenshots from upstream RadioFoundry docs/user and merges the Russian translations in scripts/manual-ru/ (requires markdown-it-py)
│  ├─ manual-ru/            Checked-in Russian User Manual HTML for all 23 chapters (merged by sync-manual.py)
│  ├─ build-data.mjs        Generates data/*.json and radio SVGs; --check verifies consistency
│  ├─ check-site.mjs        Strict site-spec check
│  ├─ sync-releases.mjs     Syncs standalone firmware repository GitHub Releases (`--repo` / `--out` / `--api`)
│  ├─ sync-satellite-frequencies.mjs  Refreshes the satellite FM frequency catalog from SatNOGS DB (LD-6100 bands, one profile per NORAD ID)
│  └─ sync-amsat-tle.mjs    Fetches the AMSAT daily bulletin into a same-origin TLE snapshot (`--allow-stale` keeps the previous snapshot)
├─ src/
│  ├─ pages/                8 pages + NotFoundPage (404)
│  ├─ components/           CpsWorkspace / CpsIddbPanel / CpsKvPanel / CpsTables / RadioIllustration / StatusBadge / PageHeader / tools/ (IddbTool / TleTool / FileTool / DiagnoseTool)
│  ├─ data/                 screens.ts (single screenshot source), radio-ld6100.ts (radio structure), satellite-frequencies.ts (SatNOGS FM frequency snapshot)
│  ├─ lib/
│  │   assets.ts / locale.ts / seo.ts / format.ts
│  │   cps/                 CPS protocol and file-format core
│  │   flasher/             Flash / backup / restore core, manifest, stamp, codec cache, practice, diag, releases
│  │   tools/               RadioID online loader/IDDB builder, satellite TLE sources & push, file inspection, diagnostics summary, download helpers
│  ├─ i18n/                 Trilingual messages (messages / cps-extra / cps-tables / cps-kv / cps-io / flash-extra / tools-extra)
│  ├─ router/index.ts       Locale-prefix routes (/:lang(en|ru)?) and 404
│  ├─ stores/preferences.ts Pinia: locale, theme
│  ├─ styles/tokens.css     All colour design tokens
│  ├─ App.vue / main.ts / style.css
├─ tests/                   Node built-in tests
├─ .github/workflows/       ci.yml (PR checks), deploy.yml (Pages deploy + daily release and AMSAT TLE snapshot sync)
├─ vite.config.ts / tsconfig*.json / package.json / package-lock.json
├─ README.md                Project purpose (trilingual)
└─ DEVELOPMENT.md           This file (trilingual)
```

### Protocol core modules

All protocol and format code is decoupled from the UI and has no DOM dependency, so the regression tests run directly in Node.

**CPS (`src/lib/cps/`)**

| Module | Responsibility |
| --- | --- |
| `codeplug.ts` | `.bin` codeplug encoding/decoding (`decodeCodeplug` / `encodeCodeplug`), blank documents, channel / contact / zone models and CSV |
| `tables.ts` | General settings (radio name, local DMR ID, hang fields), two boot text lines, RX group lists (76 × 32), DTMF (63), APRS (8); structures, validation and CSV |
| `aprs-symbols.ts` | APRS standard symbol data: 94 primary (`/`) and 94 alternate (`\`) symbols (ASCII 33–126) with English and Chinese names, 0–9 / A–Z overlay characters, symbol table / code validation and localized labels |
| `iddb.ts` | DMR ID database: format N (fixed-size records, text length 16/24/32/48) and format C (4 KB pages + dictionary compression), 12-byte header, capacity estimate, format conversion, write result (`IddbWriteResult`) |
| `radioid.ts` | RadioID CSV/JSON parsing, built-in templates, length limits, merge/replace by ID, record ↔ CSV conversion |
| `kv.ts` | Codeplug settings area RFKV (EEPROM `0xE000–0xEFFF`, 4 KB): header and CRC-32 checks, scalar keys (ARS server, IP gateway, four tone toggles) and 32-byte signaling-tone record keys, unknown-key preservation, newer-version read-only handling and `areaForWrite` merge |
| `fastlink.ts` | CPS_FAST protocol (command `0x1C`): `FastLink` / `FastError`, INFO probe, SUMS grouping, streamed READ reassembly with CRC checks, BEGIN/BLOCK/DATA/END/COMMIT/STATUS/ABORT, LZ4/blank/patch writes with plain fallback when a patch is refused with BASE, staged status polling |
| `serial.ts` | Web Serial session (`Ld6100CpsSession`): `VERSION` / `INFO_CHIP` probes, codeplug read (4 KB blocks via CPS_FAST when available, falling back to CPS sectors), `previewCodeplugWrite` pre-write difference summary, differential write inside allowlisted regions with read-back verification (the allowlist includes general settings and boot text `0x7540–0x755F`; the radio settings area is re-read and merged before writing; optional `keepIdentity` keeps only unedited radio name / local DMR ID / both boot text lines while edited fields are written; CPS_FAST write failures fall back to CPS), a C 5 reload command after writes, IDDB read and differential write (preferring a CPS_FAST direct session when available: erase the header block first, write other changed blocks, then restore the full header with per-block read-back; falling back to CPS sectors otherwise; cancellable through `close()`); writes outside the allowlist are always rejected |
| `chirp.ts` | CHIRP CSV import/export: FM/NFM channels, duplex/tone/power mapping, 80-channel zone splitting and skip notes; DMR channels skipped on export with a note |
| `yaml.ts` | YAML subset parser needed for qdmr import (block/flow maps and lists, quotes and escapes, block scalars, comments, local tags; rejects anchors/aliases, multi-document streams, duplicate keys, etc.) |
| `qdmr.ts` | qdmr YAML import mapping: radio IDs, contacts, DTMF, RX groups, APRS, channels (FM/DMR), zones (A/B split), general settings, plus notes for limits and skipped items |
| `diff.ts` | `summarizeWrite`: compares baseline and wanted bytes inside the write allowlist, counts total bytes, 4 KB block addresses and bytes by category (channels / contacts / zones / RX lists / DTMF+APRS / general and identity / settings / other) |
| `draft.ts` | Local draft: `rf-ld6100-cps-draft-v1` (base64 raw image + table JSON in `localStorage`), encode/decode, corrupt cleanup and storage-error tolerance |

**Flasher (`src/lib/flasher/`)**

| Module | Responsibility |
| --- | --- |
| `ld6100.ts` | Model constants: HR_C7000 + FD6818, 2 MiB program flash (from `0x03000000`, app entry `0x0300C000`, codec slot `0x031E8000–0x03200000`), 16 MiB data flash (8 KiB calibration page at `0x020000`), backup parts and firmware-kind detection |
| `stub.ts` / `stub-data.ts` | Generic Boot ROM stub loading, handshake and memory preparation; `stub-data.ts` embeds the stub code and patch block |
| `backup.ts` | Build, parse and validate `rfoundry-backup/1` (also accepts `odr-backup/1`) bundles named `LD6100_Backup_YYYY-MM-DD.zip` |
| `session.ts` | `Ld6100Flasher` session: connect / attach, identify, backup, firmware check and write, restore, restart and progress callbacks; after a firmware/restore verified in this connection restart skips the redundant SPI read-back before reset; restart probes the stub with a short HELLO first and returns `loader-gone` (closing the port) when the stub no longer answers; the backup page checks calibration by default (toggleable), and selecting the full data flash checks and locks it per the upstream rule, restoring the previous choice when cleared |
| `bytes.ts` / `lz4.ts` / `zip.ts` | CRC / byte helpers, LZ4 block decompression, ZIP read/write (no third-party libraries) |
| `manifest.ts` | Release manifest `rfoundry-release/1` / `odr-release/1` validation: board, target ranges, protected ranges, codec profile; `devManifest` for local builds without a manifest, `trustImage` returns the trusted image and board config |
| `stamp.ts` | Reads, patches and validates the 32-byte `RFoundryStmp` image stamp and model field |
| `codecsave.ts` | Codec slot cache: `CodecStore` interface, IndexedDB (`rfoundry-flasher`) and memory stores, save/load by board and profile |
| `practice.ts` | Practice mode: parses `#sim=ld6100` / `?sim=ld6100`; `PracticeRadio` simulates Boot ROM, stub, flash and serial streams in memory |
| `diag.ts` | Levelled diagnostic log (`note` / `wire` / `error`) and `rfoundry-diag/1` report export |
| `releases.ts` | Loads `data/releases.json` / `data/site.json`, downloads and verifies release manifests and images (size, SHA-256, board, version) |

**Local tools (`src/lib/tools/`, `src/components/tools/`)**

- `iddb-build.ts`: parses RadioID CSV/JSON or `id,text` CSV/JSON, filters by country and keyword, and builds format N/C LD-6100 IDDB images (`.bin`) at 16/24/32/48 text lengths plus CSV previews; the tools page (`IddbTool.vue`) also fetches RadioID online and writes directly to the radio, with cancel support for both the online fetch and the import.
- `satellite.ts` / `satellite-radio.ts`: parse TLE, validate checksums and the 30-day age limit, and build schema v3 bundles; the online source is the AMSAT daily bulletin (`https://www.amsat.org/tle/daily-bulletin.txt`). AMSAT sends no CORS headers, so the site reads the same-origin build snapshot `public/data/amsat-daily-bulletin.txt` first and only tries the live URL if the snapshot is unavailable; custom URLs must allow CORS. `matchedProfileById` uses the firmware's 17 built-in profiles first and otherwise matches by NORAD ID against the SatNOGS DB FM snapshot in `src/data/satellite-frequencies.ts` (refresh with `npm run sync:satellite-frequencies`), auto-filling RX/TX/tone with manual override; the selection limit stays strictly 10 satellites. Writing checks the firmware protocol version (v6 needed for more than four profiles) and radio bands, chunks TLE and frequency profiles, verifies inventory, epochs and profiles after commit, and aborts on failure. `satellite-radio.ts` also exports `LD6100_SATELLITE_STORE`, matching firmware `boards/ld6100/flash_ld6100.c` (`satellite_addr = 0x90A000`, `satellite_size = 0x3000`: three 4 KiB sectors between the journal and the open-firmware EEPROM image, mapped when `CONFIG_SATELLITE_TLE` is enabled) and checking that the maximum 10 records / 1910 serialized bytes fit the area; the site writes through debug-link `0x26` and never accesses that flash address directly.
- `inspect.ts`: computes SHA-256 locally, recognises 2 MiB program-flash images (boot flag / codec slot), runs firmware limit checks (`inspectFirmware`) and opens `.zip` backup bundles (`openBundle` already verified part SHA-256), with extraction of any entry.
- `diagnose.ts`: summarises read-only VERSION / INFO_CHIP results from `Ld6100CpsSession.connect()` (board, firmware, UID, features) into a copyable report; it sends no write commands.
- UI components live in `src/components/tools/`; file inputs use a hidden input with a visible button, and all errors go through the trilingual `tools-extra.ts`.

**Site data, routing and formatting (`src/lib/`, `src/data/`)**

- `screens.ts` and `radio-ld6100.ts` are the single sources for screenshots and radio structure; `npm run data:build` generates `public/data/screens.json`, `radios.json`, `public/assets/ld6100-frame.svg` and `ld6100-boot.svg`; `scripts/check-site.mjs` verifies generated files match the sources.
- `locale.ts` handles locale prefixes (Chinese at root, en/ru prefixes), `?lang=` compatibility and `localePath`; `seo.ts` sets per-page title/description, canonical, hreflang and OG/Twitter (404 gets `noindex`); `format.ts` wraps `Intl` plurals, numbers, dates and UTC build time.

### UI and i18n conventions

- All user-facing strings live in `src/i18n/`: `messages.ts` holds base page copy (including per-page `meta` and 404 copy), while `cps-extra.ts`, `cps-tables.ts`, `cps-kv.ts`, `cps-io.ts`, `flash-extra.ts` and `tools-extra.ts` are split by feature and merged into `zh-CN` / `en` / `ru` by `index.ts`.
- Routing and locales: Chinese at the root, English under `/en/`, Russian under `/ru/`; routes in `src/router/index.ts` (`/:lang(en|ru)?` + lazy-loaded pages); unknown paths render `NotFoundPage` instead of redirecting. The global guard redirects legacy `?lang=zh-CN|en|ru` to the matching path while keeping other query parameters and hash, sends `/zh/` to the root, and keeps the current page when switching language.
- When adding or changing copy, update all three languages and keep proper nouns untranslated (`Linton LD-6100`, `RadioFoundry`, `CPS`, `DMR ID`, etc.); English/Russian counts use vue-i18n `|` plural branches (4 branches for Russian) with identical placeholders per branch; `npm run test:i18n` checks key parity, placeholders per plural branch and untranslated CJK.
- Numbers and dates go through `src/lib/format.ts` (`Intl.NumberFormat` / `DateFormat` / `PluralRules`; build time in UTC); do not concatenate units or dates by hand.
- SEO/meta is updated on route changes by `applyPageHead()` in `src/lib/seo.ts`: `<html lang>`, title, description, canonical, `hreflang` (zh-CN/en/ru/x-default), Open Graph and Twitter; the 404 page removes canonical and sets `noindex`.
- Theme switching uses `<html data-theme="dark|light">` and the CSS variables in `src/styles/tokens.css`, follows the system by default and remembers a manual choice; `style.css`, `FlashPage.vue`, `RadioIllustration.vue` and others must not hard-code hex colours, the Discord icon uses a CSS mask, and `npm run check:site` enforces this.
- The screens page uses `SCREENS` groups with 1x/2x/4x whole-number copies (`srcset`); `otherTheme` entries appear when "also show other highlight colours and themes" is ticked, with captions built from `screens.inTheme` / `screens.inColor` and the theme (`light` / `high_contrast` / `night`) or highlight colour (`red` / `yellow` / `light_blue`); variant 1x sources come from the firmware UI gallery `docs/ux/screens/160x128` and are checked in, while `prepare-screens.py` derives 2x/4x.
- CPS editor state: `touch()` coalesces an undo snapshot every 500 ms (up to 20 steps, `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`, not intercepted inside form fields) and autosaves the draft after 800 ms; `markDocumentLoaded` / `markSaved` reset history and draft on load/new/open/save/successful write; clicking write first runs `previewCodeplugWrite` and shows the difference-summary dialog, then `writeCodeplug` runs only after confirmation; the IDDB panel cancel button emits `cancel` so the parent drops its session reference first, then calls `close()` to abort the waiting serial operation.

### Tests

| File | Count | Coverage |
| --- | --- | --- |
| `tests/cps-core.test.mjs` | 13 | codeplug encode/decode, IDDB N/C, RadioID import/export, tables and CSV, native channel mode tags, tone and power options |
| `tests/cps-serial.test.mjs` | 9 | CPS session over a simulated serial port: probe, read, allowlisted write with C 5 reload, keepIdentity, settings-area re-read and merge, pre-write preview, CPS_FAST block/patch path and fallback, IDDB flow (including CPS_FAST direct write) |
| `tests/kv.test.mjs` | 8 | RFKV settings area: empty/damaged/newer states, scalar key edits and range checks, unknown-key and signaling-tone record preservation, 32-byte record layout, write-merge precedence |
| `tests/cps-fast.test.mjs` | 6 | CPS_FAST protocol: INFO probe with busy retries, SUMS grouping, READ reassembly/retries, direct write and DATA lengths, patch-first with BASE refusal falling back to plain, staged status and failed commit status |
| `tests/cps-formats.test.mjs` | 6 | CHIRP CSV import/export and roundtrip, YAML subset parser, full qdmr mapping and bad documents |
| `tests/cps-diff.test.mjs` | 2 | `summarizeWrite` category/block counts and allowlist filtering; draft encode/decode, storage errors and corrupt cleanup |
| `tests/flasher-core.test.mjs` | 16 | LZ4 / ZIP, manifest / stamp / codec, stub protocol, backup bundle, full session flow with `FakeC7Radio`, restore never writes data flash |
| `tests/flasher-page.test.mjs` | 4 | Flash page logic: risk-dialog cadence, pre-write battery confirmation, practice-mode detection, diagnostic report |
| `tests/releases.test.mjs` | 4 | release index loading/filtering, manifest/image verification, download failure fallback |
| `tests/release-sync.test.mjs` | 1 | end-to-end `sync-releases.mjs` against a local mock GitHub API: draft/other-board filtering, manifest and image output, empty index on API failure |
| `tests/tools.test.mjs` | 16 | IDDB builder and format N/C readback, RadioID online official CSV/mirror parsing, fallback chain and mid-flight cancellation, TLE validation and bundles, AMSAT daily bulletin snapshot-first fetch with live/custom URL fallback, AMSAT bulletin coverage of built-in FM profiles and sync snapshot retention, satellite frequency catalog auto-match with built-in priority, satellite push protocol (chunks/abort/bands/version), LD-6100 satellite store mapping and maximum TLE capacity, backup unpacking, diagnostics summary, LD-6100 `SATELLITE_TLE` push gate |
| `tests/site.test.mjs` | 5 | locale paths and legacy query, per-page URLs, plural/number/UTC formatting, screenshot data vs PNG sizes, radio frame/boot SVG |
| `tests/i18n.test.mjs` | 3 | trilingual key parity and non-empty values, placeholder parity per plural branch, untranslated CJK in en/ru |

Tests import `src/lib/**/*.ts` and `src/data/*.ts` directly (via `--experimental-strip-types`), so core modules must stay pure TypeScript with no DOM dependency and `import type` for types. When protocol constants, routes/data or copy change, update or add the matching tests.

### Build and deployment

- `vite.config.ts` uses `base: '/' by default`; deploys under a sub-path pass an absolute base (`npm run build -- --base=/<repo>/`), and runtime `data/*.json` and assets resolve via `import.meta.env.BASE_URL`. The GitHub Pages workflow derives `--base` from the repository name and lets the `SITE_BASE` repository variable override it (`/` for `*.github.io` repositories).
- `npm run build` runs `npm run check:site` first (`build-data.mjs --check` verifies screen copies, data and SVGs; `check-site.mjs` checks hard-coded hex colours, local links, static internal route links, pages and trilingual meta, parseable `data/*.json`, existing `releases.json` assets and radio SVG marker elements) and fails the build on errors, then runs `vue-tsc -b` and `vite build`.
- Routing uses History mode (including `/en/` and `/ru/` prefixes); the server must fall back unknown paths to `index.html`. GitHub Pages does this by copying `index.html` to `404.html`; the app then renders a 404 page in the path's language (`noindex`).
- Web Serial only works on HTTPS or localhost; use `npm run dev` for development and `npm run preview` to verify builds.
- `vite.config.ts` injects `__BUILD_COMMIT__`, `__BUILD_TIME__` and `__BUILD_DIRTY__`; CI defaults to `dirty=false` (override with `BUILD_DIRTY=1`), and the footer shows the commit (with `-dirty`), UTC build time, firmware release and Changelog links.
- **GitHub Pages auto-deploy (`.github/workflows/deploy.yml`)**: runs on pushes to `main`, a daily 03:17 UTC sync of standalone firmware releases and the AMSAT TLE snapshot, and manual dispatch; steps are `npm ci` → `node scripts/sync-releases.mjs` (writes an empty index when there is no release or the network fails, then continues) → `node scripts/sync-amsat-tle.mjs --allow-stale` (fetches the AMSAT daily bulletin into `public/data/amsat-daily-bulletin.txt`, keeping the committed snapshot on failure) → `npm run typecheck` → `npm test` → `npm run check:site` → `npm run build -- --base=...` → copy `404.html` → upload and deploy to GitHub Pages. First-time setup: set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**; for a custom domain or path add `SITE_BASE` (e.g. `/` or `/custom-path/`) under **Settings → Secrets and variables → Actions → Variables**.
- **PR checks (`.github/workflows/ci.yml`)**: on `pull_request` and manual dispatch, runs `npm ci`, `npm run typecheck`, `npm test`, `npm run check:site` and `npm run build` (no deploy).
- **Release sync (`scripts/sync-releases.mjs`)**: queries GitHub Releases of the standalone firmware repository `icivon/RadioFoundry-LintonLd6100` (override with `--repo` or `GITHUB_REPOSITORY_RELEASES`), selects `rfoundry-release/1` manifests and images with `board=ld6100`, and writes `public/data/releases.json`, `public/data/site.json` and `public/firmware/ld6100/`; with no release it writes an empty index, the site only hides the release selector without an extra notice, while local `.bin` selection stays available. The script accepts `--repo` / `--out` / `--api`, and `tests/release-sync.test.mjs` verifies manifest/image import and failure fallback against a local mock GitHub API. Syncing a real image and the release picker still await the first release in the standalone firmware repository.
- **AMSAT TLE snapshot (`scripts/sync-amsat-tle.mjs`)**: fetches `https://www.amsat.org/tle/daily-bulletin.txt` (override with `--url` or `AMSAT_TLE_URL`), verifies at least 10 paired line-1/line-2 records, then atomically writes `public/data/amsat-daily-bulletin.txt` (`--out` overrides the target); `--allow-stale` keeps the existing snapshot and lets the build continue when the fetch fails, which suits daily GitHub Actions refreshes. In the browser the same-origin snapshot is read first, falling back to the live URL only when the snapshot is unavailable (AMSAT has no CORS headers, so direct browser fetches normally fail).

### Code and safety conventions

- Keep SPDX and copyright headers when migrating code from the RadioFoundry repository (`SPDX-License-Identifier: MIT`, `Copyright (c) 2026 The RadioFoundry Authors`).
- Protocol constants and semantics follow `site/static/js/`, `docs/spec/` in the RadioFoundry repository and the upstream specifications `https://radiofoundry.org/docs/dev/website` and `https://radiofoundry.org/docs/dev/web-flasher`; check the spec before changing behaviour.
- **Safety boundaries**: backup restore never writes the 16 MiB data flash and never touches the Boot ROM / bootloader; CPS writes are restricted to allowlisted regions; CPS supports only radios running RadioFoundry firmware and does not accept factory CPS proprietary files; images without a manifest are marked dev, and release images must pass size, SHA-256, board and range checks.
- Only specific hardware flows that have passed an LD-6100 radio smoke test may be described as verified; untested flows must not be marked verified, and the UI must never fake a connection or a successful write; practice mode must be clearly labelled as simulated.
- After changes, run `npm run typecheck`, `npm test` and `npm run build` (which includes `check:site`) and make sure they pass; after changing `src/data/` or screenshot assets, run `npm run data:build` (and `python scripts/prepare-screens.py` for screen copies).

### Known limitations and follow-up work

- Radio smoke test status (2026-12-26, Linton LD-6100, COM4 CH340, build ddfb2bef-dirty): Web Serial connect and feature detection (including `CPS_FAST` / `DEBUGLINK` / `SATELLITE_TLE`), CPS_FAST read (7 channels / 2 contacts / 2 zones / 1 APRS), codeplug backup download (1,179,648 bytes), one-channel difference summary (13 bytes / one 4 KB block), CPS_FAST differential write with read-back verification, fresh-read confirmation, restore-and-rewrite verification, empty IDDB read and immediate cancel during an empty read (cancel message, session closed, reconnect succeeded), IDDB write of one record over a `CPS_FAST` direct session (ID `1000001` / `BG2LNY TEST`, header block erased first, 1 sector written) and read-back as format N, then clearing the database (1 sector) and read-back as 0 records, read-only serial diagnostics on the tools page (board, FLASH, build, features), and the flash page opening the real serial port at 115200 and correctly detecting application firmware outside the flashing stub with a prompt to power-cycle into Boot ROM all passed. Desktop Chrome local smoke checks passed: CHIRP CSV import (2 channels / 1 zone) and export, qdmr YAML import (3 channels / 2 contacts / 2 zones / 1 RX list / 1 DTMF), undo/redo, draft autosave/restore/discard, and the full practice-mode flow (fixed the practice greeting timing bug where the async greeting sent on connect was cleared by `waitForRom`; `enterBootRom` now calls `practice.greet()`: Boot ROM greeting → 8 KiB stub → RadioFoundry firmware / FLASH ID / codec slot detection → 3.5 KB backup zip (2 MiB program flash + 8 KiB calibration page) → write synthetic image (24 sectors) → second write reports 0 sectors already identical → restore 24 sectors without touching data flash → restart). The 2026-12-26 LD-6100 hardware smoke test also passed: real-radio Boot ROM flashing / full backup / restore / restart (manual power cycle into Boot ROM); data persistence across a full power cycle; cancelling an IDDB write mid-flight; tools-page DMR ID online format C import (including cross-area-2 writes and radio lookups); tools-page satellite TLE Web Serial write / read-back / persistence after restart; and CPS multi-table writes, reload and restart persistence for contacts, zones, RX lists, DTMF, APRS, general settings, radio DMR ID and name, and RFKV settings. Older firmware without the satellite storage map still gets a dedicated refusal message. Pages never fake a connection or a successful write.
- CPS_FAST now covers codeplug reads/writes and IDDB writes (IDDB uses a direct session when available, erasing then restoring the header block, with fallback to classic CPS sectors); `data()` sends DATA frames sequentially instead of pipelining, timeouts are left to the transport, and `FastError` reasons other than `RANGE` raise errors rather than falling back to CPS. qdmr is import-only with a subset YAML parser (no anchors/aliases/multi-document) and some unmappable fields are only reported as notes; CHIRP CSV covers FM/NFM only. Codeplug channels support the regular DMR fields (colorCode/timeslot/contact/rxList/rxOnly) and recognize/write native P25/NXDN/YSF channel tags and their parameters; RX/TX tones apply to FM channels only, each digital mode edits its own parameters, and power is chosen as LD-6100 Default / Low L / High H levels.
- Standalone firmware release sync: `sync-releases.mjs` defaults to GitHub Releases of `icivon/RadioFoundry-LintonLd6100` and is verified end to end against a mock API for manifest/image import; the site hides the release selector without an extra notice, while local firmware `.bin` selection remains available. Real image sync and the release picker still await the first release from the standalone firmware repository.
- The tools page IDDB tool fetches RadioID data online (official CSV first, then CORS-friendly RadioID mirrors), lets the user pick a country/region or all, and writes format C directly to the radio over Web Serial; both the online fetch and the import can be cancelled mid-flight (cancelling an import closes the serial session immediately and reports the cancellation). Format C import and cross-area-2 writes passed LD-6100 hardware smoke testing. Read-only serial diagnostics are verified on a real LD-6100; the LD-6100 satellite storage area is now mapped in firmware (`0x90A000`, three sectors, `0x3000`), and the tools page Web Serial write, read-back and persistence after restart passed hardware smoke testing.
- The gallery now has 10 base screenshots + 12 `otherTheme` variants from the firmware UI gallery (`home_dmr` and `channels` in night/light/high_contrast/red/yellow/light_blue); other menu screens have no theme variants yet, and `screens.json` carries `otherTheme` and passes `check:site`.

### Related specs and license

- RadioFoundry repository: <https://github.com/RadioFoundry/RadioFoundry>
- Upstream specifications: website <https://radiofoundry.org/docs/dev/website> · web flasher <https://radiofoundry.org/docs/dev/web-flasher>
- Protocol specs: `docs/spec/` in the main repository (`cps-fast.md`, `cps-protocol.md`, `open-firmware-cps.md`, `iddb-compact.md`, `codeplug-settings.md`, etc.)
- License: MIT License, copyright The RadioFoundry Authors; contributor BG2LNY

---

<a id="ru"></a>

## Русский

Это руководство предназначено для разработчиков отдельного сайта **RadioFoundry · Linton LD-6100**. Оно описывает стек технологий, требования к версиям окружения, структуру проекта, основные команды, модули ядер протоколов и соглашения разработки. Назначение проекта и инструкция по использованию — в [README.md](./README.md).

### Стек технологий

| Область | Технология | Версия (package.json) | Примечание |
| --- | --- | --- | --- |
| Фреймворк | Vue 3 | `^3.5.13` | Composition API + `<script setup>` + TypeScript |
| Сборка | Vite | `^6.0.7` | `@vitejs/plugin-vue` `^5.2.1`; по умолчанию `base: '/'`, при развёртывании передаётся `--base=/<repo>/` или `SITE_BASE` |
| Маршрутизация | Vue Router | `^4.5.0` | `createWebHistory(import.meta.env.BASE_URL)`, ленивая загрузка страниц |
| Состояние | Pinia | `^2.3.1` | store `preferences`: язык интерфейса и светлая/тёмная тема |
| i18n | vue-i18n | `^11.4.14` | Composition API (`legacy: false`), `fallbackLocale: 'en'` |
| Типы | TypeScript / vue-tsc | `~5.7.2` / `^3.4.4` | Строгий режим; `vue-tsc -b` проверяет шаблоны и типы |
| Типы Node | @types/node | `^22.10.2` | Только объявления типов |
| Стили | Чистый CSS + CSS-переменные | — | Без UI-библиотек; все цветовые токены в `src/styles/tokens.css` |
| Тесты | Встроенный тест-раннер Node.js | Node 22 | `node --experimental-strip-types --test`, без сторонних зависимостей |
| Скрипты ресурсов сайта | Node + Python (опционально) | Node 22 / Python 3 + Pillow / markdown-it-py | `scripts/*.mjs` создают и проверяют данные; `prepare-screens.py` пересоздаёт копии снимков; `sync-manual.py` собирает англо- и китайскоязычную часть `public/manual/` из `docs/user` и подключает русские переводы из `scripts/manual-ru/` (нужен markdown-it-py) |

Код во время работы использует только стандартные API браузера: Web Serial (`navigator.serial`), File API, `CompressionStream`, Canvas, IndexedDB и т. п. Он только читает статические `data/*.json` с собственного пути сайта и скачивает образы релизов по действию пользователя; данные никуда не загружаются.

### Требования к окружению

| Компонент | Требование | Проверенное окружение |
| --- | --- | --- |
| Node.js | **22 LTS или новее** (рекомендуется ≥ 22.12); тесты используют `--experimental-strip-types` (нужен Node ≥ 22.6) | v22.23.2 |
| npm | 10 или новее | 10.9.8 |
| Python (опционально, только копии снимков) | 3.10+ с Pillow (`scripts/prepare-screens.py`) | 3.13 / Pillow 13.0.0 |
| Браузер (разработка / отладка) | Настольный Chromium: Chrome / Edge (только в них работает Web Serial) | — |
| Защищённый контекст | Web Serial требует **HTTPS или localhost**; обычный HTTP по локальной сети не подойдёт | — |
| Реальная рация (опционально) | Linton LD-6100 + программаторный кабель CH340 (UART0, 115200 бод); для сборки и автотестов не нужна | — |
| ОС | Windows / Linux / macOS (любая система с Node 22) | Windows |

> Примечание: сам Vite 6 допускает Node 18/20, но `vue-i18n` 11.6 объявляет `engines.node >= 22`, поэтому проект требует Node.js 22 LTS. На более старых версиях Node возможны предупреждения при установке или ошибки в работе.

### Установка и основные команды

```sh
npm install            # установить зависимости (в CI используется npm ci по package-lock.json)
npm run dev            # запустить dev-сервер Vite (по умолчанию http://localhost:5173)
npm run build          # npm run check:site + vue-tsc -b + vite build, результат в dist/
npm run preview        # локальный предпросмотр сборки dist/
npm run typecheck      # только проверка типов TypeScript / шаблонов Vue
npm test               # все 98 регрессионных теста: протоколы/форматы CPS, различия/черновики/символы APRS, страница прошивки, релизы и синхронизация, инструменты, сайт и i18n
npm run test:cps       # CPS: cps-core (14) + cps-serial (8) + kv (8) + cps-fast (6) + cps-formats (6) + cps-diff (2)
npm run test:kv        # область настроек RFKV: разбор/кодирование, сохранение записей и неизвестных ключей, версии только для чтения и слияние при записи (8)
npm run test:fast      # CPS_FAST: кадры 0x1C, INFO/SUMS/READ, блоки LZ4/пустые, приоритет patch и откат при BASE, статус staged (6)
npm run test:formats   # импорт/экспорт CHIRP CSV / qdmr YAML и крайние случаи парсера (6)
npm run test:diff      # сводка различий перед записью и кодирование/декодирование/устойчивость черновика (2)
npm run test:flasher   # прошивка: flasher-core (16) + flasher-page (4) + releases (4) + release-sync (1)
npm run test:i18n      # i18n: ключи, заполнители ветвей множественного числа и непереведённый CJK (3)
npm run test:site      # сайт: языковые пути, URL страниц, форматирование Intl, копии снимков и данные рации (5)
npm run test:tools     # инструменты: импорт RadioID и отмена, источники TLE/каталог частот/сборка/запись, проверка файлов и диагностика (16)
npm run check:site     # строгая проверка: JSON данных, копии снимков, SVG, hex-цвета, ссылки, страницы и тексты
npm run data:build     # пересоздать public/data/*.json и SVG рации из src/data и public/assets
npm run sync:releases  # синхронизировать манифесты и образы LD-6100 из GitHub Releases отдельного репозитория прошивки icivon/RadioFoundry-LintonLd6100 (--api/--out для имитации)
npm run sync:satellite-frequencies  # обновить снимок FM-частот спутников для страницы инструментов из SatNOGS DB (src/data/satellite-frequencies.ts)
npm run sync:tle       # обновить снимок TLE для страницы инструментов из ежедневного бюллетеня AMSAT (public/data/amsat-daily-bulletin.txt; --url/--out/--allow-stale)
```

Перед коммитом выполните как минимум `npm run typecheck`, `npm test` и `npm run build` (`build` уже включает `check:site`).

### Структура проекта

```text
radioFoundry-LintonLd6100-web/
├─ public/
│  ├─ assets/               Иконки, снимки, копии screens/{1x,2x,4x}/ (включая 12 вариантов otherTheme), ld6100-frame.svg, ld6100-boot.svg
│  ├─ data/                 screens.json / radios.json / releases.json / site.json и amsat-daily-bulletin.txt (данные во время работы)
│  └─ firmware/ld6100/      Синхронизированные образы и манифесты релизов LD-6100 (пока пусто)
├─ scripts/
│  ├─ prepare-screens.py    Pillow: базовые копии 1x / 2x / 4x из исходников 4x, копии тем 2x/4x из внесённых в репозиторий 1x-вариантов
│  ├─ sync-manual.py        собирает из upstream RadioFoundry docs/user индекс руководства, HTML глав и снимки в public/manual/ и подключает русские переводы из scripts/manual-ru/ (нужен markdown-it-py)
│  ├─ manual-ru/            Внесённые в репозиторий русские переводы HTML всех 23 глав руководства (объединяются через sync-manual.py)
│  ├─ build-data.mjs        Генерирует data/*.json и SVG рации; --check проверяет согласованность
│  ├─ check-site.mjs        Строгая проверка норм сайта
│  ├─ sync-releases.mjs     Синхронизация GitHub Releases отдельного репозитория прошивки (`--repo` / `--out` / `--api`)
│  ├─ sync-satellite-frequencies.mjs  Обновление каталога FM-частот спутников из SatNOGS DB (диапазоны LD-6100, по одному профилю на NORAD ID)
│  └─ sync-amsat-tle.mjs    Загрузка ежедневного бюллетеня AMSAT в одноименный TLE-снимок сайта (`--allow-stale` сохраняет прежний снимок)
├─ src/
│  ├─ pages/                8 страниц + NotFoundPage (404)
│  ├─ components/           CpsWorkspace / CpsIddbPanel / CpsKvPanel / CpsTables / RadioIllustration / StatusBadge / PageHeader / tools/ (IddbTool / TleTool / FileTool / DiagnoseTool)
│  ├─ data/                 screens.ts (единый источник снимков), radio-ld6100.ts (структура рации), satellite-frequencies.ts (снимок FM-частот SatNOGS)
│  ├─ lib/
│  │   assets.ts / locale.ts / seo.ts / format.ts
│  │   cps/                 Ядро протоколов и форматов CPS
│  │   flasher/             Ядро прошивки / копий / восстановления, manifest, stamp, кэш codec, практика, диагностика, релизы
│  │   tools/               Сборка IDDB, спутниковые TLE и запись, проверка файлов, диагностика, помощники скачивания
│  ├─ i18n/                 Сообщения на трёх языках (messages / cps-extra / cps-tables / cps-kv / cps-io / flash-extra / tools-extra)
│  ├─ router/index.ts       Маршруты с языковым префиксом (/:lang(en|ru)?) и 404
│  ├─ stores/preferences.ts Pinia: язык, тема
│  ├─ styles/tokens.css     Все цветовые токены
│  ├─ App.vue / main.ts / style.css
├─ tests/                   Встроенные тесты Node
├─ .github/workflows/       ci.yml (проверки PR), deploy.yml (публикация Pages + ежедневная синхронизация релизов и TLE AMSAT)
├─ vite.config.ts / tsconfig*.json / package.json / package-lock.json
├─ README.md                Назначение проекта (три языка)
└─ DEVELOPMENT.md            Этот файл (три языка)
```

### Модули ядер протоколов

Код протоколов и форматов отделён от UI и не зависит от DOM, поэтому регрессионные тесты запускаются прямо в Node.

**CPS (`src/lib/cps/`)**

| Модуль | Назначение |
| --- | --- |
| `codeplug.ts` | Кодирование/декодирование `.bin` codeplug (`decodeCodeplug` / `encodeCodeplug`), пустой документ, модели каналов / контактов / зон и CSV |
| `tables.ts` | Общие настройки (имя рации, локальный DMR ID, поля удержания), две строки текста загрузки, списки RX (76 × 32), DTMF (63), APRS (8); структуры, проверка и CSV |
| `aprs-symbols.ts` | Стандартные данные символов APRS: 94 основных (`/`) и 94 альтернативных (`\`) символа (ASCII 33–126) с английскими и китайскими названиями, символы наложения 0–9 / A–Z, проверка таблицы/кода и локализованные подписи |
| `iddb.ts` | База DMR ID: формат N (записи фиксированной длины, длина текста 16/24/32/48) и формат C (страницы 4 КБ + словарное сжатие), 12-байтовый заголовок, оценка ёмкости, преобразование форматов, результат записи (`IddbWriteResult`) |
| `radioid.ts` | Разбор RadioID CSV/JSON, встроенные шаблоны, ограничения длины, слияние/замена по ID, преобразование записей ↔ CSV |
| `kv.ts` | Область настроек codeplug RFKV (EEPROM `0xE000–0xEFFF`, 4 КБ): проверка заголовка и CRC-32, скалярные ключи (сервер ARS, IP-шлюз, четыре переключателя тонов) и 32-байтовые ключи записей сигнальных тонов, сохранение неизвестных ключей, версии новее v1 только для чтения и слияние `areaForWrite` |
| `fastlink.ts` | Протокол CPS_FAST (команда `0x1C`): `FastLink` / `FastError`, зонд INFO, группировка SUMS, потоковая сборка READ с проверкой CRC, BEGIN/BLOCK/DATA/END/COMMIT/STATUS/ABORT, запись LZ4/пустых блоков/patch с откатом на plain при отказе BASE, опрос статуса staged |
| `serial.ts` | Сессия Web Serial (`Ld6100CpsSession`): зонды `VERSION` / `INFO_CHIP`, чтение codeplug (блоками по 4 КБ через CPS_FAST при наличии, с откатом на сектора CPS), `previewCodeplugWrite` для сводки различий, запись отличий только в разрешённые области с проверкой чтением (белый список включает общие настройки и текст загрузки `0x7540–0x755F`; перед записью область настроек рации перечитывается и сливается; опция `keepIdentity` сохраняет только неизменённые имя рации / локальный DMR ID / две строки текста загрузки, а изменённые поля записываются; при сбое CPS_FAST — откат на CPS), команда перезагрузки C 5 после записи, чтение и запись отличий IDDB (при наличии CPS_FAST используется прямая сессия: сначала стирается header-блок, затем пишутся остальные изменённые блоки и в конце восстанавливается полный header с проверкой чтением; иначе — сектора CPS; отменяется через `close()`); запись за пределами белого списка всегда отклоняется |
| `chirp.ts` | Импорт/экспорт CHIRP CSV: каналы FM/NFM, отображение дуплекса/тона/мощности, разбиение зон по 80 каналов и примечания о пропусках; каналы DMR при экспорте пропускаются с примечанием |
| `yaml.ts` | Подмножество парсера YAML для импорта qdmr (блочные/поточные map и list, кавычки и экранирование, блочные скаляры, комментарии, локальные теги; отклоняет якоря/алиасы, многодокументные потоки, дубли ключей и т. п.) |
| `qdmr.ts` | Отображение импорта qdmr YAML: радио-ID, контакты, DTMF, группы RX, APRS, каналы (FM/DMR), зоны (разделение A/B), общие настройки и примечания об ограничениях/пропусках |
| `diff.ts` | `summarizeWrite`: сравнение базовых и записываемых байтов внутри белого списка, подсчёт общего числа байтов, адресов блоков по 4 КБ и байтов по категориям (каналы / контакты / зоны / группы RX / DTMF+APRS / общие данные и идентификатор / настройки / прочее) |
| `draft.ts` | Локальный черновик: `rf-ld6100-cps-draft-v1` (base64 исходного образа + JSON таблиц в `localStorage`), кодирование/декодирование, очистка повреждённых данных и устойчивость к ошибкам хранилища |

**Прошивка (`src/lib/flasher/`)**

| Модуль | Назначение |
| --- | --- |
| `ld6100.ts` | Константы модели: HR_C7000 + FD6818, Program Flash 2 МиБ (с `0x03000000`, вход приложения `0x0300C000`, слот codec `0x031E8000–0x03200000`), Data Flash 16 МиБ (страница калибровки 8 КиБ по `0x020000`), части архива и определение типа прошивки |
| `stub.ts` / `stub-data.ts` | Загрузка универсального stub для Boot ROM, рукопожатие и подготовка памяти; `stub-data.ts` содержит код stub и блок патча |
| `backup.ts` | Создание, разбор и проверка архива `rfoundry-backup/1` (совместим с `odr-backup/1`) с именем `LD6100_Backup_YYYY-MM-DD.zip` |
| `session.ts` | Сессия `Ld6100Flasher`: подключение / привязка, определение, резервная копия, проверка и запись прошивки, восстановление, перезагрузка и обратные вызовы прогресса |
| `bytes.ts` / `lz4.ts` / `zip.ts` | CRC и байтовые помощники, распаковка блоков LZ4, чтение/запись ZIP (без сторонних библиотек) |
| `manifest.ts` | Проверка манифеста релиза `rfoundry-release/1` / `odr-release/1`: плата, целевые диапазоны, защищённые области, профиль codec; `devManifest` для локальных сборок без манифеста, `trustImage` возвращает доверенный образ и конфигурацию платы |
| `stamp.ts` | Чтение, запись и проверка 32-байтовой метки `RFoundryStmp` и поля модели в образе |
| `codecsave.ts` | Кэш слота codec: интерфейс `CodecStore`, реализации IndexedDB (`rfoundry-flasher`) и в памяти, сохранение/загрузка по плате и профилю |
| `practice.ts` | Режим практики: разбор `#sim=ld6100` / `?sim=ld6100`; `PracticeRadio` имитирует Boot ROM, stub, флеш и потоки порта в памяти |
| `diag.ts` | Журнал диагностики с уровнями (`note` / `wire` / `error`) и экспорт отчёта `rfoundry-diag/1` |
| `releases.ts` | Загрузка `data/releases.json` / `data/site.json`, скачивание и проверка манифестов и образов релизов (размер, SHA-256, плата, версия) |

**Локальные инструменты (`src/lib/tools/`, `src/components/tools/`)**

- `iddb-build.ts`: разбирает RadioID CSV/JSON или `id,text` CSV/JSON, фильтрует по стране и слову и собирает образы IDDB LD-6100 форматов N/C (`.bin`) с длиной текста 16/24/32/48 и CSV-превью; страница инструментов также загружает данные RadioID онлайн и записывает формат C в рацию через Web Serial.
- `satellite.ts` / `satellite-radio.ts`: разбор TLE, проверка контрольных сумм и 30-дневного срока, сборка bundle schema v3; онлайн-источник — ежедневный бюллетень AMSAT (`https://www.amsat.org/tle/daily-bulletin.txt`). AMSAT не отправляет CORS-заголовки, поэтому сайт сначала читает одноимённый снимок сборки `public/data/amsat-daily-bulletin.txt`, а живой URL пробует только при его отсутствии; для своего URL нужен CORS. `matchedProfileById` сначала использует 17 встроенных профилей прошивки, а затем сопоставляет по NORAD ID со снимком FM-частот SatNOGS DB в `src/data/satellite-frequencies.ts` (обновление через `npm run sync:satellite-frequencies`), автоматически заполняя RX/TX/субтон с возможностью ручной правки; лимит выбора остаётся строго 10 спутников. Запись проверяет версию протокола прошивки (для более 4 профилей нужна v6) и диапазоны рации, передаёт TLE и профили частот частями, после фиксации сверяет список, эпохи и профили и прерывает транзакцию при ошибке. `satellite-radio.ts` также экспортирует `LD6100_SATELLITE_STORE`, соответствующую прошивке `boards/ld6100/flash_ld6100.c` (`satellite_addr = 0x90A000`, `satellite_size = 0x3000`: три сектора по 4 КиБ между журналом и образом open-firmware EEPROM, отображаются при включённом `CONFIG_SATELLITE_TLE`), и проверяет, что максимум 10 записей / 1910 байт сериализованных данных помещается в эту область; сайт пишет через debug-link `0x26` и не обращается к этому адресу Flash напрямую.
- `inspect.ts`: локальный SHA-256, распознавание образа Program Flash 2 МиБ (флаг загрузки / слот codec), проверки ограничений прошивки (`inspectFirmware`) и архивов `.zip` (`openBundle` уже проверил SHA-256 частей), распаковка любого файла.
- `diagnose.ts`: сводит результаты только для чтения VERSION / INFO_CHIP из `Ld6100CpsSession.connect()` (плата, прошивка, UID, функции) в копируемый отчёт; команды записи не отправляются.
- Компоненты интерфейса находятся в `src/components/tools/`; файловые входы — скрытый input с видимой кнопкой, ошибки выводятся через трёхъязычный `tools-extra.ts`.

**Данные сайта, маршрутизация и форматирование (`src/lib/`, `src/data/`)**

- `screens.ts` и `radio-ld6100.ts` — единые источники снимков и структуры рации; `npm run data:build` создаёт `public/data/screens.json`, `radios.json`, `public/assets/ld6100-frame.svg` и `ld6100-boot.svg`; `scripts/check-site.mjs` сверяет созданные файлы с источниками.
- `locale.ts` отвечает за языковые префиксы (китайский в корне, en/ru — префиксы), совместимость с `?lang=` и `localePath`; `seo.ts` задаёт для страницы title/description, canonical, hreflang и OG/Twitter (для 404 — `noindex`); `format.ts` оборачивает `Intl` для множественного числа, чисел, дат и времени сборки UTC.

### Соглашения UI и i18n

- Все пользовательские строки находятся в `src/i18n/`: `messages.ts` — базовые тексты (включая `meta` каждой страницы и текст 404), а `cps-extra.ts`, `cps-tables.ts`, `cps-kv.ts`, `cps-io.ts`, `flash-extra.ts` и `tools-extra.ts` разбиты по функциям и объединяются `index.ts` в наборы `zh-CN` / `en` / `ru`.
- Маршруты и языки: китайский в корне, английский в `/en/`, русский в `/ru/`; таблица маршрутов в `src/router/index.ts` (`/:lang(en|ru)?` + ленивые страницы), неизвестные пути показывают `NotFoundPage` вместо перенаправления. Глобальный guard перенаправляет старые `?lang=zh-CN|en|ru` на нужный путь, сохраняя остальные параметры и hash, `/zh/` ведёт в корень, а смена языка сохраняет текущую страницу.
- При добавлении или изменении текстов обновляйте все три языка, имена собственные не переводятся (`Linton LD-6100`, `RadioFoundry`, `CPS`, `DMR ID` и т. п.); счётчики в английском/русском используют ветви множественного числа через `|` (в русском 4 ветви) с одинаковыми заполнителями в каждой ветви; `npm run test:i18n` проверяет полноту ключей, заполнители по ветвям и непереведённый CJK.
- Числа и даты проходят через `src/lib/format.ts` (`Intl.NumberFormat` / `DateFormat` / `PluralRules`, время сборки в UTC); не склеивайте единицы и даты вручную.
- SEO/мета обновляет `applyPageHead()` из `src/lib/seo.ts` при смене маршрута: `<html lang>`, title, description, canonical, `hreflang` (zh-CN/en/ru/x-default), Open Graph и Twitter; страница 404 удаляет canonical и ставит `noindex`.
- Тема переключается через `<html data-theme="dark|light">` и CSS-переменные `src/styles/tokens.css`, по умолчанию следует системной и запоминает выбор; `style.css`, `FlashPage.vue`, `RadioIllustration.vue` и другие не должны содержать жёстко заданных hex-цветов, иконка Discord использует CSS mask, это проверяет `npm run check:site`.
- Страница снимков использует группы `SCREENS` и целочисленные копии 1x/2x/4x (`srcset`); записи `otherTheme` показываются при включении «показывать другие цвета и темы», подпись собирается через `screens.inTheme` / `screens.inColor` с темой (`light` / `high_contrast` / `night`) или цветом подсветки (`red` / `yellow` / `light_blue`); исходники 1x вариантов взяты из галереи UI прошивки `docs/ux/screens/160x128` и внесены в репозиторий, а `prepare-screens.py` получает из них 2x/4x.
- Состояние редактора CPS: `touch()` объединяет снимок для отмены раз в 500 мс (до 20 шагов, `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`, внутри полей ввода не перехватывается) и через 800 мс автосохраняет черновик; `markDocumentLoaded` / `markSaved` сбрасывают историю и черновик при загрузке/создании/открытии/сохранении/успешной записи; нажатие записи сначала вызывает `previewCodeplugWrite` и показывает диалог сводки различий, и только после подтверждения запускается `writeCodeplug`; кнопка отмены в панели IDDB сначала отправляет `cancel`, чтобы родитель сбросил ссылку на сессию, затем вызывает `close()` для прерывания ожидающей операции порта.

### Тесты

| Файл | Кол-во | Покрытие |
| --- | --- | --- |
| `tests/cps-core.test.mjs` | 13 | кодирование/декодирование codeplug, IDDB N/C, импорт/экспорт RadioID, таблицы и CSV, нативные теги режимов каналов, субтоны и уровни мощности |
| `tests/cps-serial.test.mjs` | 9 | сессия CPS через имитацию порта: зонд, чтение, запись в белом списке с перезагрузкой C 5, keepIdentity, повторное чтение и слияние области настроек, сводка перед записью, основной путь CPS_FAST блоками/patch и откат, работа с IDDB (включая прямую запись CPS_FAST) |
| `tests/kv.test.mjs` | 8 | область настроек RFKV: состояния пусто/повреждено/новее, изменение скалярных ключей и проверка диапазонов, сохранение неизвестных ключей и записей сигнальных тонов, 32-байтовая раскладка записей, приоритеты слияния при записи |
| `tests/cps-fast.test.mjs` | 6 | протокол CPS_FAST: зонд INFO с повтором busy, группировка SUMS, сборка/повторы READ, прямая запись и длины DATA, приоритет patch с откатом на plain при отказе BASE, статус staged и статус неудачной фиксации |
| `tests/cps-formats.test.mjs` | 6 | импорт/экспорт CHIRP CSV и roundtrip, подмножество парсера YAML, полное отображение qdmr и ошибочные документы |
| `tests/cps-diff.test.mjs` | 2 | подсчёт категорий/блоков `summarizeWrite` и фильтр белого списка; кодирование/декодирование черновика, ошибки хранилища и очистка повреждённых данных |
| `tests/flasher-core.test.mjs` | 16 | LZ4 / ZIP, manifest / stamp / codec, протокол stub, архив копии, полный цикл с `FakeC7Radio`, восстановление не пишет Data Flash |
| `tests/flasher-page.test.mjs` | 4 | логика страницы прошивки: ритм предупреждения, проверки копии/заряда, определение режима практики, диагностический отчёт |
| `tests/releases.test.mjs` | 4 | загрузка и фильтрация списка релизов, проверка manifest/образа, откат при ошибке загрузки |
| `tests/release-sync.test.mjs` | 1 | сквозная проверка `sync-releases.mjs` с локальным имитатором GitHub API: фильтрация черновиков/других плат, запись манифеста и образа, пустой индекс при сбое API |
| `tests/tools.test.mjs` | 16 | сборка IDDB и чтение форматов N/C, разбор онлайн-источников RadioID, цепочка резервных источников и отмена загрузки, проверка TLE и bundle, приоритет снимка ежедневного бюллетеня AMSAT с откатом на живой/свой URL, покрытие встроенных FM-частот бюллетенем AMSAT и сохранение прежнего снимка скриптом, автоподбор частот спутников с приоритетом встроенных профилей, протокол записи спутников (части/прерывание/диапазоны/версия), карта хранилища спутников LD-6100 и максимальный объём TLE, распаковка копии, диагностика, условие отправки `SATELLITE_TLE` для LD-6100 |
| `tests/site.test.mjs` | 5 | языковые пути и старый параметр, URL страниц, форматирование множественного числа/чисел/UTC, данные снимков и размеры PNG, SVG frame/boot |
| `tests/i18n.test.mjs` | 3 | полнота ключей и непустые значения, совпадение заполнителей по ветвям множественного числа, непереведённый CJK в en/ru |

Тесты импортируют `src/lib/**/*.ts` и `src/data/*.ts` напрямую (через `--experimental-strip-types`), поэтому модули ядра должны оставаться чистым TypeScript без зависимости от DOM и с `import type` для типов. При изменении протокола, маршрутов/данных или текстов обновляйте или добавляйте соответствующие тесты.

### Сборка и развёртывание

- В `vite.config.ts` по умолчанию `base: '/'`; при развёртывании в подпуть передаётся абсолютный базовый путь (`npm run build -- --base=/<repo>/`), а `data/*.json` и ресурсы во время работы разрешаются через `import.meta.env.BASE_URL`. Workflow GitHub Pages сам выводит `--base` из имени репозитория; переменная `SITE_BASE` его переопределяет (для репозиториев `*.github.io` — `/`).
- `npm run build` сначала запускает `npm run check:site` (`build-data.mjs --check` проверяет копии снимков, данные и SVG; `check-site.mjs` — жёстко заданные hex-цвета, локальные ссылки, статические внутренние ссылки, страницы и трёхъязычные meta, разбор `data/*.json`, наличие ресурсов из `releases.json` и ключевые элементы SVG рации) и при ошибке останавливает сборку, затем идут `vue-tsc -b` и `vite build`.
- Маршрутизация использует History-режим (включая префиксы `/en/`, `/ru/`); сервер должен возвращать `index.html` для неизвестных путей. На GitHub Pages для этого `index.html` копируется в `404.html`, а приложение показывает страницу 404 на языке пути (`noindex`).
- Web Serial работает только на HTTPS или localhost; для разработки используйте `npm run dev`, для проверки сборки — `npm run preview`.
- `vite.config.ts` внедряет `__BUILD_COMMIT__`, `__BUILD_TIME__` и `__BUILD_DIRTY__`; в CI `dirty=false` по умолчанию (переопределяется `BUILD_DIRTY=1`), а подвал показывает коммит (с `-dirty`), время сборки UTC, ссылки на релиз прошивки и Changelog.
- **Автопубликация на GitHub Pages (`.github/workflows/deploy.yml`)**: запускается при push в `main`, по ежедневному расписанию 03:17 UTC для синхронизации релизов отдельного репозитория прошивки и снимка TLE AMSAT, а также вручную; шаги: `npm ci` → `node scripts/sync-releases.mjs` (без релиза или при сбое сети записывает пустой индекс и продолжает) → `node scripts/sync-amsat-tle.mjs --allow-stale` (загружает ежедневный бюллетень AMSAT в `public/data/amsat-daily-bulletin.txt`, при сбое сохраняет закоммиченный снимок) → `npm run typecheck` → `npm test` → `npm run check:site` → `npm run build -- --base=...` → копирование `404.html` → загрузка и публикация на GitHub Pages. При первом запуске укажите **Settings → Pages → Build and deployment → Source** = **GitHub Actions**; для своего домена или пути добавьте переменную `SITE_BASE` (например `/` или `/custom-path/`) в **Settings → Secrets and variables → Actions → Variables**.
- **Проверки PR (`.github/workflows/ci.yml`)**: при `pull_request` и вручную запускает `npm ci`, `npm run typecheck`, `npm test`, `npm run check:site` и `npm run build` (без публикации).
- **Синхронизация релизов (`scripts/sync-releases.mjs`)**: запрашивает GitHub Releases отдельного репозитория прошивки `icivon/RadioFoundry-LintonLd6100` (переопределяется через `--repo` или `GITHUB_REPOSITORY_RELEASES`), выбирает манифесты `rfoundry-release/1` и образы с `board=ld6100`, записывает `public/data/releases.json`, `public/data/site.json` и `public/firmware/ld6100/`; без релиза записывает пустой индекс, сайт лишь скрывает выбор релиза без дополнительных уведомлений, а выбор локального `.bin` остаётся доступным. Скрипт принимает `--repo` / `--out` / `--api`; `tests/release-sync.test.mjs` проверяет импорт манифеста/образа и откат при сбое на локальном имитаторе GitHub API. Синхронизация реального образа и выбор релиза ещё ждут первого релиза в отдельном репозитории прошивки.
- **TLE-снимок AMSAT (`scripts/sync-amsat-tle.mjs`)**: загружает `https://www.amsat.org/tle/daily-bulletin.txt` (переопределяется через `--url` или `AMSAT_TLE_URL`), проверяет наличие минимум 10 пар строк 1/2 и атомарно записывает `public/data/amsat-daily-bulletin.txt` (`--out` меняет путь); `--allow-stale` при сбое загрузки сохраняет существующий снимок и позволяет сборке продолжиться, что удобно для ежедневного обновления в GitHub Actions. В браузере сначала читается этот снимок того же домена, а живой URL пробуется только при его недоступности (у AMSAT нет CORS-заголовков, поэтому прямой запрос из браузера обычно не проходит).

### Соглашения по коду и безопасности

- При переносе кода из репозитория RadioFoundry сохраняйте заголовки SPDX и авторских прав (`SPDX-License-Identifier: MIT`, `Copyright (c) 2026 The RadioFoundry Authors`).
- Константы и семантика протоколов соответствуют `site/static/js/`, `docs/spec/` в репозитории RadioFoundry и спецификациям upstream `https://radiofoundry.org/docs/dev/website` и `https://radiofoundry.org/docs/dev/web-flasher`; перед изменением сверяйтесь со спецификацией.
- **Границы безопасности**: восстановление из копии никогда не пишет Data Flash 16 МиБ и не трогает Boot ROM / загрузчик; запись CPS разрешена только в области из белого списка; CPS поддерживает только рации с прошивкой RadioFoundry и не принимает проприетарные файлы заводского CPS; образы без манифеста помечаются dev, а релизные образы должны пройти проверку размера, SHA-256, платы и диапазонов.
- Только конкретные аппаратные процессы, прошедшие проверку на реальной LD-6100, можно называть проверенными; непроверенные процессы нельзя помечать как подтверждённые, страницы не должны имитировать подключение или успешную запись; режим практики должен быть явно помечен как имитация.
- После изменений запускайте `npm run typecheck`, `npm test` и `npm run build` (включает `check:site`) и убеждайтесь, что они проходят; после изменения `src/data/` или снимков запускайте `npm run data:build` (а для копий снимков — `python scripts/prepare-screens.py`).

### Известные ограничения и дальнейшая работа

- Состояние проверки на реальной рации (26.12.2026, Linton LD-6100, COM4 CH340, сборка ddfb2bef-dirty): пройдены подключение Web Serial и определение функций (включая `CPS_FAST` / `DEBUGLINK` / `SATELLITE_TLE`), чтение CPS_FAST (7 каналов / 2 контакта / 2 зоны / 1 APRS), скачивание копии codeplug (1 179 648 байт), сводка различий при изменении одного канала (13 байт / один блок 4 КБ), дифференциальная запись CPS_FAST с проверкой чтением, повторное чтение с подтверждением, восстановление исходного значения с повторной записью и проверкой, чтение пустой IDDB и немедленная отмена во время пустого чтения (сообщение об отмене, закрытие сессии, успешное повторное подключение), запись 1 записи IDDB через прямую сессию CPS_FAST (ID `1000001` / `BG2LNY TEST`, сначала стёрт header-блок, записан 1 сектор) и обратное чтение формата N, затем очистка базы (1 сектор) и обратное чтение 0 записей, диагностика порта только для чтения на странице инструментов (плата/FLASH/build/функции), открытие реального порта на странице прошивки на 115200 и корректное определение, что прошивка не в режиме stub, с подсказкой выключить и включить рацию для входа в Boot ROM. Локальные проверки в настольном Chrome прошли: импорт CHIRP CSV (2 канала / 1 зона) и экспорт, импорт qdmr YAML (3 канала / 2 контакта / 2 зоны / 1 список RX / 1 DTMF), отмена/повтор, автосохранение/восстановление/удаление черновика, полный режим практики (исправлена ошибка тайминга приветствия: асинхронное приветствие при подключении очищалось в `waitForRom`; теперь `enterBootRom` вызывает `practice.greet()`: приветствие Boot ROM → stub 8 КиБ → определение прошивки RadioFoundry / FLASH ID / слота codec → архив копии 3,5 КБ (2 МиБ Program Flash + 8 КиБ калибровка) → запись синтетического образа 24 сектора → повторная запись показывает 0 секторов (уже совпадают) → восстановление 24 секторов без записи Data Flash → перезагрузка). Проверка на реальной LD-6100 26.12.2026 также прошла: реальная прошивка через Boot ROM / полное резервное копирование / восстановление / перезагрузка (ручное выключение и включение для входа в Boot ROM); сохранение данных после полного выключения питания; отмена записи IDDB в процессе; онлайн-импорт формата C DMR ID на странице инструментов (включая запись во вторую область и поиск на рации); запись спутниковых TLE через Web Serial, обратное чтение и сохранение после перезагрузки; запись нескольких таблиц CPS, перезагрузка и сохранение после перезапуска для контактов, зон, списков RX, DTMF, APRS, общих настроек, DMR ID и имени рации и настроек RFKV. Старая прошивка без карты хранилища спутников по-прежнему получает отдельное сообщение об отказе. Страницы не имитируют подключение и не сообщают о ложной успешной записи.
- CPS_FAST теперь охватывает чтение/запись codeplug и запись IDDB (при наличии используется прямая сессия с очисткой и восстановлением header-блока, иначе откат на сектора CPS); `data()` отправляет кадры DATA последовательно без конвейера, тайм-ауты оставлены транспорту, а `FastError` с причиной кроме `RANGE` выдаёт ошибку вместо отката на CPS. qdmr поддерживается только для импорта, парсер YAML — подмножество (без якорей/алиасов/нескольких документов), часть неподдерживаемых полей лишь отмечается в примечаниях; CHIRP CSV охватывает только FM/NFM. Каналы codeplug поддерживают обычные поля DMR (colorCode/timeslot/contact/rxList/rxOnly) и распознают/записывают нативные теги каналов P25/NXDN/YSF с их параметрами; субтоны RX/TX относятся только к FM, каждый цифровой режим редактирует свои параметры, а мощность выбирается уровнями LD-6100: по умолчанию / Low L / High H.
- Синхронизация релизов отдельного репозитория прошивки: `sync-releases.mjs` по умолчанию читает GitHub Releases `icivon/RadioFoundry-LintonLd6100` и проверен сквозным тестом с имитатором API для импорта манифеста/образа; сайт скрывает выбор релиза без дополнительных уведомлений и оставляет доступным выбор локального `.bin`. Синхронизация реального образа и выбор релиза ещё ждут первого релиза в отдельном репозитории прошивки.
- IDDB на странице инструментов загружается из RadioID онлайн и записывается в рацию напрямую; загрузку и импорт можно отменить (при отмене импорта последовательный сеанс сразу закрывается и выводится сообщение об отмене), импорт формата C и запись во вторую область прошли проверку на реальной LD-6100; диагностика порта только для чтения проверена на реальной LD-6100; область хранения спутниковых TLE отображена в прошивке (`0x90A000`, три сектора, `0x3000`), запись через Web Serial, обратное чтение и сохранение после перезагрузки прошли проверку на реальной рации.
- В галерее теперь 10 базовых снимков + 12 вариантов `otherTheme` из галереи UI прошивки (`home_dmr` и `channels` в night/light/high_contrast/red/yellow/light_blue); у остальных экранов меню вариантов тем пока нет; `screens.json` содержит поле `otherTheme` и проходит `check:site`.

### Спецификации и лицензия

- Основной репозиторий RadioFoundry: <https://github.com/RadioFoundry/RadioFoundry>
- Спецификации upstream: сайт <https://radiofoundry.org/docs/dev/website> · веб-прошивальщик <https://radiofoundry.org/docs/dev/web-flasher>
- Спецификации протоколов: `docs/spec/` в основном репозитории (`cps-fast.md`, `cps-protocol.md`, `open-firmware-cps.md`, `iddb-compact.md`, `codeplug-settings.md` и др.)
- Лицензия: MIT License, авторские права The RadioFoundry Authors; участник BG2LNY