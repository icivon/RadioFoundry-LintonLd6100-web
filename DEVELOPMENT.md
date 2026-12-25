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
| 构建工具 | Vite | `^6.0.7` | `@vitejs/plugin-vue` `^5.2.1`，`base: './'` 相对基址 |
| 路由 | Vue Router | `^4.5.0` | `createWebHistory(import.meta.env.BASE_URL)`，页面懒加载 |
| 状态管理 | Pinia | `^2.3.1` | `preferences` store：界面语言与明暗主题 |
| 国际化 | vue-i18n | `^11.4.14` | Composition API（`legacy: false`），`fallbackLocale: 'en'` |
| 类型系统 | TypeScript / vue-tsc | `~5.7.2` / `^3.4.4` | 严格模式，`vue-tsc -b` 做模板与类型检查 |
| Node 类型 | @types/node | `^22.10.2` | 仅类型声明 |
| 样式 | 原生 CSS + CSS 变量 | — | 无 UI 组件库；规范与视觉 token 见 `src/style.css` |
| 测试 | Node.js 内置测试运行器 | Node 22 | `node --experimental-strip-types --test`，无第三方测试依赖 |

运行时代码只依赖浏览器标准 API：Web Serial（`navigator.serial`）、File API、`CompressionStream`/Canvas 等，不发起任何网络请求。

### 环境版本要求

| 项目 | 要求 | 当前验证环境 |
| --- | --- | --- |
| Node.js | **22 LTS 或更新**（建议 ≥ 22.12）；测试脚本依赖 Node ≥ 22.6 的 `--experimental-strip-types` | v22.23.2 |
| npm | 10 或更新 | 10.9.8 |
| 浏览器（开发/调试） | 桌面版 Chromium 内核：Chrome / Edge（Web Serial 仅在此类浏览器可用） | — |
| 浏览器安全上下文 | Web Serial 需要 **HTTPS 或 localhost**；普通 HTTP 局域网地址不可用 | — |
| 真机（可选） | Linton LD-6100 + K 头 CH340 编程线（UART0，115200 baud）；构建与自动化测试不需要 | — |
| 操作系统 | Windows / Linux / macOS（任意可运行 Node 22 的系统） | Windows |

> 注意：Vite 6 本身允许 Node 18/20，但 `vue-i18n` 11.6 声明 `engines.node >= 22`，因此统一要求 Node.js 22 LTS；使用更低的 Node 版本可能出现安装警告或运行异常。

### 安装与常用命令

```sh
npm install            # 安装依赖（也可用 npm ci 按 package-lock.json 锁定安装）
npm run dev            # 启动 Vite 开发服务器（默认 http://localhost:5173）
npm run build          # vue-tsc -b 类型检查 + vite build，产物输出到 dist/
npm run preview        # 本地预览 dist/ 构建产物
npm run typecheck      # 仅做 TypeScript / Vue 模板类型检查
npm test               # 全部 29 项回归：协议核心 + 三语 i18n 一致性（无需浏览器与真机）
npm run test:cps       # 仅 CPS：cps-core（10）+ cps-serial（4）
npm run test:flasher   # 仅刷机：flasher-core（12）
npm run test:i18n      # 仅 i18n：三语键集合、占位符与未翻译 CJK 检查（3）
```

提交改动前至少运行 `npm run typecheck`、`npm test` 与 `npm run build`。

### 目录结构

```text
radioFoundry-LintonLd6100-web/
├─ public/assets/            静态图片、图标与站点资源
├─ src/
│  ├─ pages/                 8 个路由页面
│  │   HomePage / FeaturesPage / ManualPage / FlashPage /
│  │   CpsPage / ToolsPage / ScreensPage / AboutPage
│  ├─ components/            通用与 CPS 组件
│  │   CpsWorkspace / CpsIddbPanel / CpsTables / StatusBadge / PageHeader
│  ├─ lib/
│  │   assets.ts             资源路径辅助
│  │   locale.ts             语言检测、?lang= 参数与语言提示条状态
│  │   cps/                  CPS 协议与文件格式核心
│  │   flasher/              刷机 / 备份 / 恢复协议核心
│  ├─ i18n/                  三语消息（messages / cps-extra / cps-tables / flash-extra）
│  ├─ router/index.ts        Vue Router 路由表
│  ├─ stores/preferences.ts  Pinia：语言、主题
│  ├─ App.vue / main.ts / style.css
├─ tests/                    Node 内置测试（协议核心回归）
├─ .github/copilot-instructions.md
├─ vite.config.ts / tsconfig.json / tsconfig.app.json / tsconfig.node.json
├─ package.json / package-lock.json
├─ README.md                 项目用途介绍（三语）
└─ DEVELOPMENT.md            本文件（三语）
```

### 协议核心模块

所有协议与格式代码与 UI 解耦，不依赖 DOM，因此可以直接在 Node 中运行回归测试。

**CPS（`src/lib/cps/`）**

| 模块 | 职责 |
| --- | --- |
| `codeplug.ts` | `.bin` codeplug 编解码（`decodeCodeplug` / `encodeCodeplug`）、空白文档、信道 / 联系人 / 区域模型与 CSV |
| `tables.ts` | 常规设置（电台名称、本机 DMR ID、保持字段）、两行开机文字、RX 组（76 组 × 32）、DTMF（63）、APRS（8）结构、校验与 CSV |
| `iddb.ts` | DMR ID 数据库：格式 N（定长记录，文本长度 16/24/32/48）与格式 C（4 KB 页 + 字典压缩），12 字节头、容量估算、格式转换、写入结果（`IddbWriteResult`） |
| `radioid.ts` | RadioID CSV/JSON 解析、内置模板、长度上限、按 ID 合并/替换、记录与 CSV 互转 |
| `serial.ts` | Web Serial 会话（`Ld6100CpsSession`）：`VERSION` / `INFO_CHIP` 探测、读取 codeplug、白名单区域差异写入与回读校验（可选 `keepIdentity` 保留电台名称 / 本机 DMR ID / 开机文字）、写入后发送 C 5 重载、IDDB 独立读取与差异写入；白名单外地址一律拒绝写入 |

**刷机（`src/lib/flasher/`）**

| 模块 | 职责 |
| --- | --- |
| `ld6100.ts` | 机型常量：HR_C7000 + FD6818、程序 Flash 2 MiB（`0x03000000` 起，应用入口 `0x0300C000`，codec 槽 `0x031E8000–0x03200000`）、数据 Flash 16 MiB（校准页 8 KiB 位于 `0x020000`）、备份分件与固件类型判定 |
| `stub.ts` / `stub-data.ts` | 通用 Boot ROM stub 的加载、握手与内存准备；`stub-data.ts` 为内嵌 stub 代码与补丁块 |
| `backup.ts` | 备份包 `rfoundry-backup/1`（兼容 `odr-backup/1`）的生成、解析与校验，文件名 `LD6100_Backup_YYYY-MM-DD.zip` |
| `session.ts` | `Ld6100Flasher` 会话：连接 / 附着、识别、备份、固件校验与写入、恢复、重启及进度回调 |
| `bytes.ts` / `lz4.ts` / `zip.ts` | CRC / 字节辅助、LZ4 块解压、ZIP 读写（不依赖第三方库） |

### 界面与国际化约定

- 所有用户可见文案放在 `src/i18n/`：`messages.ts` 为基础页面文案，`cps-extra.ts`、`cps-tables.ts`、`flash-extra.ts` 按功能分文件，由 `index.ts` 合并进 `zh-CN` / `en` / `ru` 三套消息。
- 默认语言为简体中文（`zh-CN`）；`?lang=zh-CN|en|ru` 优先，其次为 `localStorage` 的 `rf-ld6100-locale`，都没有时固定 `zh-CN`，仅对非中文浏览器显示可关闭的语言建议条（逻辑在 `src/lib/locale.ts`）。
- 新增或修改文案时必须同步维护三种语言，专名保持不译（`Linton LD-6100`、`RadioFoundry`、`CPS`、`DMR ID` 等）；`npm run test:i18n` 会检查三语键集合、占位符一致性与未翻译 CJK。
- 主题切换通过 `<html data-theme="dark|light">` 与 `src/styles/tokens.css` 的 CSS 变量实现，默认跟随系统并记住手动选择；保留 RadioFoundry 视觉 token 与现有资源出处。
- 页面路由表见 `src/router/index.ts`，新增路由使用懒加载，未知路径重定向到 `/`。

### 测试

| 文件 | 数量 | 覆盖范围 |
| --- | --- | --- |
| `tests/cps-core.test.mjs` | 10 | codeplug 编解码、IDDB N/C、RadioID 导入导出、表格与 CSV |
| `tests/cps-serial.test.mjs` | 4 | 模拟串口下的 CPS 会话：探测、读取、白名单写入与 C 5 重载、保留身份、IDDB 流程 |
| `tests/flasher-core.test.mjs` | 12 | LZ4 / ZIP、固件校验、stub 协议、备份包、`FakeC7Radio` 模拟电台的会话全流程、恢复不写数据 Flash |
| `tests/i18n.test.mjs` | 3 | 三语键集合与空值、占位符一致性、en/ru 未翻译 CJK |

测试直接导入 `src/lib/**/*.ts`（依赖 Node 的 `--experimental-strip-types`），因此核心模块应保持纯 TypeScript、无 DOM 依赖、仅使用 `import type` 引入类型。若修改了协议常量或行为，请同步更新或新增对应测试。

### 构建与部署

- `vite.config.ts` 使用 `base: './'`，`dist/` 可部署在任意 HTTPS 子路径下。
- 路由使用 History 模式，部署时需配置服务器将未知路径回退到 `index.html`（SPA fallback）。
- Web Serial 只在 HTTPS 或 localhost 生效；本地开发用 `npm run dev`，验收构建用 `npm run preview`。
- **GitHub Pages 自动发布**：仓库内置 `.github/workflows/deploy.yml`，push 到 `main` 或在 Actions 页手动触发后，依次执行 `npm ci`、`npm run typecheck`、`npm test`、带 `--base=/<仓库名>/` 的 `npm run build`，复制 `index.html` 为 `404.html` 作为 History 路由回退，再上传并部署到 GitHub Pages。首次使用需在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**；若使用自定义域名或特殊路径，可在 **Settings → Secrets and variables → Actions → Variables** 添加 `SITE_BASE`（如 `/` 或 `/custom-path/`）覆盖自动推导的基址。

### 代码与安全约定

- 从 RadioFoundry 仓库迁移代码时保留 SPDX 与版权头（`SPDX-License-Identifier: MIT`、`Copyright (c) 2026 The RadioFoundry Authors`）。
- 协议常量与语义以 RadioFoundry 仓库 `site/static/js/` 与 `docs/spec/` 为准；修改前先核对规范。
- **安全边界**：备份恢复绝不写 16 MiB 数据 Flash、绝不写 Boot ROM / bootloader；CPS 写入只允许白名单区域；CPS 仅支持运行 RadioFoundry 固件的电台，不支持原厂 CPS 专有文件。
- 在完成 LD-6100 真机烟测之前，不得把硬件操作描述为"已验证"，页面不得伪造连接或写入成功状态。
- 修改后运行 `npm run typecheck`、`npm test`、`npm run build` 并确认通过。

### 已知限制与后续工作

- 尚未迁移 CPS_FAST 主协议（`0x1C` 块 CRC / LZ4 / patch / staging 与回退）；当前串口路径为 open-firmware CPS 协议。
- CPS 写入前差异摘要、IDDB 读写取消、YAML（qdmr）导入、设置区 `kv`（`0xE000–0xF000`）编辑尚未迁移。
- 刷机页写入 / 恢复前的"已保存备份 + 电量充足"门禁与 Boot 提示文案待补齐。
- 工具页（DMR ID 导入、卫星 TLE、固件校验 / 备份包解包、串口诊断）为 Phase 4 占位页。
- 待完成真机烟测。

### 相关规范与许可

- RadioFoundry 主仓库：<https://github.com/RadioFoundry/RadioFoundry>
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
| Build | Vite | `^6.0.7` | `@vitejs/plugin-vue` `^5.2.1`, relative `base: './'` |
| Routing | Vue Router | `^4.5.0` | `createWebHistory(import.meta.env.BASE_URL)`, lazy-loaded pages |
| State | Pinia | `^2.3.1` | `preferences` store: locale and light/dark theme |
| i18n | vue-i18n | `^11.4.14` | Composition API (`legacy: false`), `fallbackLocale: 'en'` |
| Types | TypeScript / vue-tsc | `~5.7.2` / `^3.4.4` | Strict mode; `vue-tsc -b` checks templates and types |
| Node types | @types/node | `^22.10.2` | Type declarations only |
| Styling | Plain CSS + CSS variables | — | No UI component library; tokens live in `src/style.css` |
| Tests | Node.js built-in test runner | Node 22 | `node --experimental-strip-types --test`, no third-party test dependencies |

Runtime code relies only on standard browser APIs: Web Serial (`navigator.serial`), File API, `CompressionStream`, Canvas and so on. It makes no network requests.

### Environment requirements

| Item | Requirement | Verified environment |
| --- | --- | --- |
| Node.js | **22 LTS or newer** (≥ 22.12 recommended); tests rely on `--experimental-strip-types` (Node ≥ 22.6) | v22.23.2 |
| npm | 10 or newer | 10.9.8 |
| Browser (dev / debugging) | Desktop Chromium-based: Chrome / Edge (Web Serial works only there) | — |
| Secure context | Web Serial requires **HTTPS or localhost**; plain HTTP on a LAN will not work | — |
| Real hardware (optional) | Linton LD-6100 + K-plug CH340 programming cable (UART0, 115200 baud); not needed for builds or automated tests | — |
| OS | Windows / Linux / macOS (any system that runs Node 22) | Windows |

> Note: Vite 6 itself allows Node 18/20, but `vue-i18n` 11.6 declares `engines.node >= 22`, so the project requires Node.js 22 LTS. Older Node versions may emit install warnings or misbehave.

### Install and common commands

```sh
npm install            # install dependencies (or npm ci for a lockfile-exact install)
npm run dev            # start the Vite dev server (default http://localhost:5173)
npm run build          # vue-tsc -b type check + vite build, output in dist/
npm run preview        # preview the dist/ build locally
npm run typecheck      # TypeScript / Vue template type check only
npm test               # all 29 regression tests: protocol core + trilingual i18n consistency (no browser or radio)
npm run test:cps       # CPS only: cps-core (10) + cps-serial (4)
npm run test:flasher   # flasher only: flasher-core (12)
npm run test:i18n      # i18n only: trilingual keys, placeholders and untranslated CJK checks (3)
```

Before committing, run at least `npm run typecheck`, `npm test` and `npm run build`.

### Project layout

```text
radioFoundry-LintonLd6100-web/
├─ public/assets/            Static images, icons and site assets
├─ src/
│  ├─ pages/                 8 route pages
│  │   HomePage / FeaturesPage / ManualPage / FlashPage /
│  │   CpsPage / ToolsPage / ScreensPage / AboutPage
│  ├─ components/            Shared and CPS components
│  │   CpsWorkspace / CpsIddbPanel / CpsTables / StatusBadge / PageHeader
│  ├─ lib/
│  │   assets.ts             Asset path helper
│  │   locale.ts             Locale detection, ?lang= parameter and language hint state
│  │   cps/                  CPS protocol and file-format core
│  │   flasher/              Flash / backup / restore protocol core
│  ├─ i18n/                  Trilingual messages (messages / cps-extra / cps-tables / flash-extra)
│  ├─ router/index.ts        Vue Router route table
│  ├─ stores/preferences.ts  Pinia: locale, theme
│  ├─ App.vue / main.ts / style.css
├─ tests/                    Node built-in tests (protocol-core regression)
├─ .github/copilot-instructions.md
├─ vite.config.ts / tsconfig.json / tsconfig.app.json / tsconfig.node.json
├─ package.json / package-lock.json
├─ README.md                 Project purpose (trilingual)
└─ DEVELOPMENT.md            This file (trilingual)
```

### Protocol core modules

All protocol and format code is decoupled from the UI and has no DOM dependency, so the regression tests run directly in Node.

**CPS (`src/lib/cps/`)**

| Module | Responsibility |
| --- | --- |
| `codeplug.ts` | `.bin` codeplug encoding/decoding (`decodeCodeplug` / `encodeCodeplug`), blank documents, channel / contact / zone models and CSV |
| `tables.ts` | General settings (radio name, local DMR ID, hang fields), two boot text lines, RX group lists (76 × 32), DTMF (63), APRS (8); structures, validation and CSV |
| `iddb.ts` | DMR ID database: format N (fixed-size records, text length 16/24/32/48) and format C (4 KB pages + dictionary compression), 12-byte header, capacity estimate, format conversion, write result (`IddbWriteResult`) |
| `radioid.ts` | RadioID CSV/JSON parsing, built-in templates, length limits, merge/replace by ID, record ↔ CSV conversion |
| `serial.ts` | Web Serial session (`Ld6100CpsSession`): `VERSION` / `INFO_CHIP` probes, codeplug read, differential write inside allowlisted regions with read-back verification (optional `keepIdentity` preserves radio name / local DMR ID / boot text), a C 5 reload command after writes, standalone IDDB read and differential write; writes outside the allowlist are always rejected |

**Flasher (`src/lib/flasher/`)**

| Module | Responsibility |
| --- | --- |
| `ld6100.ts` | Model constants: HR_C7000 + FD6818, 2 MiB program flash (from `0x03000000`, app entry `0x0300C000`, codec slot `0x031E8000–0x03200000`), 16 MiB data flash (8 KiB calibration page at `0x020000`), backup parts and firmware-kind detection |
| `stub.ts` / `stub-data.ts` | Generic Boot ROM stub loading, handshake and memory preparation; `stub-data.ts` embeds the stub code and patch block |
| `backup.ts` | Build, parse and validate `rfoundry-backup/1` (also accepts `odr-backup/1`) bundles named `LD6100_Backup_YYYY-MM-DD.zip` |
| `session.ts` | `Ld6100Flasher` session: connect / attach, identify, backup, firmware check and write, restore, restart and progress callbacks |
| `bytes.ts` / `lz4.ts` / `zip.ts` | CRC / byte helpers, LZ4 block decompression, ZIP read/write (no third-party libraries) |

### UI and i18n conventions

- All user-facing strings live in `src/i18n/`: `messages.ts` holds the base page copy, while `cps-extra.ts`, `cps-tables.ts` and `flash-extra.ts` are split by feature and merged into `zh-CN` / `en` / `ru` message sets by `index.ts`.
- The default locale is Simplified Chinese (`zh-CN`); `?lang=zh-CN|en|ru` wins first, then `rf-ld6100-locale` in `localStorage`, otherwise `zh-CN`; non-Chinese browsers only see a dismissible language hint bar (logic in `src/lib/locale.ts`).
- When adding or changing copy, update all three languages; keep proper nouns untranslated (`Linton LD-6100`, `RadioFoundry`, `CPS`, `DMR ID`, etc.); `npm run test:i18n` checks key parity, placeholders and untranslated CJK.
- Theme switching uses `<html data-theme="dark|light">` and the CSS variables in `src/styles/tokens.css`; it follows the system by default and remembers a manual choice; keep the RadioFoundry visual tokens and existing asset provenance.
- The route table lives in `src/router/index.ts`; add routes as lazy-loaded components and redirect unknown paths to `/`.

### Tests

| File | Count | Coverage |
| --- | --- | --- |
| `tests/cps-core.test.mjs` | 10 | codeplug encode/decode, IDDB N/C, RadioID import/export, tables and CSV |
| `tests/cps-serial.test.mjs` | 4 | CPS session over a simulated serial port: probe, read, allowlisted write with C 5 reload, keepIdentity, IDDB flow |
| `tests/flasher-core.test.mjs` | 12 | LZ4 / ZIP, firmware validation, stub protocol, backup bundle, full session flow with `FakeC7Radio`, restore never writes data flash |
| `tests/i18n.test.mjs` | 3 | trilingual key parity and non-empty values, placeholder parity, untranslated CJK in en/ru |

Tests import `src/lib/**/*.ts` directly (via `--experimental-strip-types`), so core modules must stay pure TypeScript: no DOM dependency and `import type` for types. When protocol constants or behaviour change, update or add the matching tests.

### Build and deployment

- `vite.config.ts` sets `base: './'`, so `dist/` can be deployed under any HTTPS sub-path.
- Routing uses History mode; configure the server to fall back unknown paths to `index.html` (SPA fallback).
- Web Serial only works on HTTPS or localhost; use `npm run dev` for development and `npm run preview` to verify the build.
- **GitHub Pages auto-deploy**: the repository ships `.github/workflows/deploy.yml`. On every push to `main` (or a manual run from the Actions tab) it runs `npm ci`, `npm run typecheck`, `npm test`, builds with `--base=/<repo-name>/`, copies `index.html` to `404.html` as the History-mode fallback, then uploads and deploys to GitHub Pages. For the first run, set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. To use a custom domain or a special path, add a repository variable `SITE_BASE` (e.g. `/` or `/custom-path/`) under **Settings → Secrets and variables → Actions → Variables** to override the derived base.

### Code and safety conventions

- Keep SPDX and copyright headers when migrating code from the RadioFoundry repository (`SPDX-License-Identifier: MIT`, `Copyright (c) 2026 The RadioFoundry Authors`).
- Protocol constants and semantics follow `site/static/js/` and `docs/spec/` in the RadioFoundry repository; check the spec before changing behaviour.
- **Safety boundaries**: backup restore never writes the 16 MiB data flash and never touches the Boot ROM / bootloader; CPS writes are restricted to allowlisted regions; CPS supports only radios running RadioFoundry firmware and does not accept factory CPS proprietary files.
- Until the LD-6100 smoke test has been completed on real hardware, never describe hardware operations as verified, and never fake a connection or a successful write in the UI.
- After changes, run `npm run typecheck`, `npm test` and `npm run build` and make sure they pass.

### Known limitations and follow-up work

- The CPS_FAST primary protocol (`0x1C` block CRC / LZ4 / patch / staging and fallback) is not migrated yet; the current serial path uses the open-firmware CPS protocol.
- Pre-write diff summary, IDDB read/write cancel, YAML (qdmr) import and `kv` settings-area (`0xE000–0xF000`) editing are not migrated yet.
- Flash page gates ("backup saved + sufficient battery") before write/restore and Boot hint copy still need to be completed.
- The tools page (DMR ID import, satellite TLE, firmware checksum / backup unpack, serial diagnostics) is a Phase 4 placeholder.
- Real-radio smoke test pending.

### Related specs and license

- RadioFoundry repository: <https://github.com/RadioFoundry/RadioFoundry>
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
| Сборка | Vite | `^6.0.7` | `@vitejs/plugin-vue` `^5.2.1`, относительный `base: './'` |
| Маршрутизация | Vue Router | `^4.5.0` | `createWebHistory(import.meta.env.BASE_URL)`, ленивая загрузка страниц |
| Состояние | Pinia | `^2.3.1` | store `preferences`: язык интерфейса и светлая/тёмная тема |
| i18n | vue-i18n | `^11.4.14` | Composition API (`legacy: false`), `fallbackLocale: 'en'` |
| Типы | TypeScript / vue-tsc | `~5.7.2` / `^3.4.4` | Строгий режим; `vue-tsc -b` проверяет шаблоны и типы |
| Типы Node | @types/node | `^22.10.2` | Только объявления типов |
| Стили | Чистый CSS + CSS-переменные | — | Без UI-библиотек; токены в `src/style.css` |
| Тесты | Встроенный тест-раннер Node.js | Node 22 | `node --experimental-strip-types --test`, без сторонних зависимостей |

Код во время работы использует только стандартные API браузера: Web Serial (`navigator.serial`), File API, `CompressionStream`, Canvas и т. п. Сетевые запросы не выполняются.

### Требования к окружению

| Компонент | Требование | Проверенное окружение |
| --- | --- | --- |
| Node.js | **22 LTS или новее** (рекомендуется ≥ 22.12); тесты используют `--experimental-strip-types` (нужен Node ≥ 22.6) | v22.23.2 |
| npm | 10 или новее | 10.9.8 |
| Браузер (разработка / отладка) | Настольный Chromium: Chrome / Edge (только в них работает Web Serial) | — |
| Защищённый контекст | Web Serial требует **HTTPS или localhost**; обычный HTTP по локальной сети не подойдёт | — |
| Реальная рация (опционально) | Linton LD-6100 + программаторный кабель CH340 (UART0, 115200 бод); для сборки и автотестов не нужна | — |
| ОС | Windows / Linux / macOS (любая система с Node 22) | Windows |

> Примечание: сам Vite 6 допускает Node 18/20, но `vue-i18n` 11.6 объявляет `engines.node >= 22`, поэтому проект требует Node.js 22 LTS. На более старых версиях Node возможны предупреждения при установке или ошибки в работе.

### Установка и основные команды

```sh
npm install            # установить зависимости (или npm ci — строго по package-lock.json)
npm run dev            # запустить dev-сервер Vite (по умолчанию http://localhost:5173)
npm run build          # проверка типов vue-tsc -b + vite build, результат в dist/
npm run preview        # локальный предпросмотр сборки dist/
npm run typecheck      # только проверка типов TypeScript / шаблонов Vue
npm test               # все 29 регрессионных теста: ядра протоколов + согласованность трёх языков (без браузера и рации)
npm run test:cps       # только CPS: cps-core (10) + cps-serial (4)
npm run test:flasher   # только прошивка: flasher-core (12)
npm run test:i18n      # только i18n: ключи, заполнители и непереведённый CJK (3)
```

Перед коммитом выполните как минимум `npm run typecheck`, `npm test` и `npm run build`.

### Структура проекта

```text
radioFoundry-LintonLd6100-web/
├─ public/assets/            Статические изображения, иконки и ресурсы сайта
├─ src/
│  ├─ pages/                 8 страниц маршрутов
│  │   HomePage / FeaturesPage / ManualPage / FlashPage /
│  │   CpsPage / ToolsPage / ScreensPage / AboutPage
│  ├─ components/            Общие компоненты и компоненты CPS
│  │   CpsWorkspace / CpsIddbPanel / CpsTables / StatusBadge / PageHeader
│  ├─ lib/
│  │   assets.ts             Помощник путей к ресурсам
│  │   locale.ts             Определение языка, параметр ?lang= и подсказка о языке
│  │   cps/                  Ядро протоколов и форматов CPS
│  │   flasher/              Ядро протоколов прошивки / резервных копий / восстановления
│  ├─ i18n/                  Сообщения на трёх языках (messages / cps-extra / cps-tables / flash-extra)
│  ├─ router/index.ts        Таблица маршрутов Vue Router
│  ├─ stores/preferences.ts  Pinia: язык, тема
│  ├─ App.vue / main.ts / style.css
├─ tests/                    Встроенные тесты Node (регрессия ядер протоколов)
├─ .github/copilot-instructions.md
├─ vite.config.ts / tsconfig.json / tsconfig.app.json / tsconfig.node.json
├─ package.json / package-lock.json
├─ README.md                 Назначение проекта (три языка)
└─ DEVELOPMENT.md            Этот файл (три языка)
```

### Модули ядер протоколов

Код протоколов и форматов отделён от UI и не зависит от DOM, поэтому регрессионные тесты запускаются прямо в Node.

**CPS (`src/lib/cps/`)**

| Модуль | Назначение |
| --- | --- |
| `codeplug.ts` | Кодирование/декодирование `.bin` codeplug (`decodeCodeplug` / `encodeCodeplug`), пустой документ, модели каналов / контактов / зон и CSV |
| `tables.ts` | Общие настройки (имя рации, локальный DMR ID, поля удержания), две строки текста загрузки, списки RX (76 × 32), DTMF (63), APRS (8); структуры, проверка и CSV |
| `iddb.ts` | База DMR ID: формат N (записи фиксированной длины, длина текста 16/24/32/48) и формат C (страницы 4 КБ + словарное сжатие), 12-байтовый заголовок, оценка ёмкости, преобразование форматов, результат записи (`IddbWriteResult`) |
| `radioid.ts` | Разбор RadioID CSV/JSON, встроенные шаблоны, ограничения длины, слияние/замена по ID, преобразование записей ↔ CSV |
| `serial.ts` | Сессия Web Serial (`Ld6100CpsSession`): зонды `VERSION` / `INFO_CHIP`, чтение codeplug, запись отличий только в разрешённые области с проверкой чтением (опция `keepIdentity` сохраняет имя рации / локальный DMR ID / текст загрузки), команда перезагрузки C 5 после записи, отдельные чтение и запись отличий IDDB; запись за пределами белого списка всегда отклоняется |

**Прошивка (`src/lib/flasher/`)**

| Модуль | Назначение |
| --- | --- |
| `ld6100.ts` | Константы модели: HR_C7000 + FD6818, Program Flash 2 МиБ (с `0x03000000`, вход приложения `0x0300C000`, слот codec `0x031E8000–0x03200000`), Data Flash 16 МиБ (страница калибровки 8 КиБ по `0x020000`), части архива и определение типа прошивки |
| `stub.ts` / `stub-data.ts` | Загрузка универсального stub для Boot ROM, рукопожатие и подготовка памяти; `stub-data.ts` содержит код stub и блок патча |
| `backup.ts` | Создание, разбор и проверка архива `rfoundry-backup/1` (совместим с `odr-backup/1`) с именем `LD6100_Backup_YYYY-MM-DD.zip` |
| `session.ts` | Сессия `Ld6100Flasher`: подключение / привязка, определение, резервная копия, проверка и запись прошивки, восстановление, перезагрузка и обратные вызовы прогресса |
| `bytes.ts` / `lz4.ts` / `zip.ts` | CRC и байтовые помощники, распаковка блоков LZ4, чтение/запись ZIP (без сторонних библиотек) |

### Соглашения UI и i18n

- Все пользовательские строки находятся в `src/i18n/`: `messages.ts` — базовые тексты страниц, а `cps-extra.ts`, `cps-tables.ts`, `flash-extra.ts` разбиты по функциям и объединяются `index.ts` в наборы `zh-CN` / `en` / `ru`.
- Язык по умолчанию — упрощённый китайский (`zh-CN`); `?lang=zh-CN|en|ru` имеет приоритет, затем `rf-ld6100-locale` в `localStorage`, иначе `zh-CN`; для браузеров не на китайском показывается только закрываемая подсказка о языке (логика в `src/lib/locale.ts`).
- При добавлении или изменении текстов обновляйте все три языка; имена собственные не переводятся (`Linton LD-6100`, `RadioFoundry`, `CPS`, `DMR ID` и т. п.); `npm run test:i18n` проверяет полноту ключей, заполнители и непереведённый CJK.
- Переключение темы выполняется через `<html data-theme="dark|light">` и CSS-переменные из `src/styles/tokens.css`; по умолчанию тема следует системной и запоминает ручной выбор; сохраняйте визуальные токены RadioFoundry и происхождение ресурсов.
- Таблица маршрутов находится в `src/router/index.ts`; новые маршруты подключайте лениво, неизвестные пути перенаправляйте на `/`.

### Тесты

| Файл | Кол-во | Покрытие |
| --- | --- | --- |
| `tests/cps-core.test.mjs` | 10 | кодирование/декодирование codeplug, IDDB N/C, импорт/экспорт RadioID, таблицы и CSV |
| `tests/cps-serial.test.mjs` | 4 | сессия CPS через имитацию последовательного порта: зонд, чтение, запись в белом списке с перезагрузкой C 5, keepIdentity, работа с IDDB |
| `tests/flasher-core.test.mjs` | 12 | LZ4 / ZIP, проверка прошивки, протокол stub, архив резервной копии, полный цикл сессии с `FakeC7Radio`, восстановление не пишет Data Flash |
| `tests/i18n.test.mjs` | 3 | полнота ключей и непустые значения, совпадение заполнителей, непереведённый CJK в en/ru |

Тесты импортируют `src/lib/**/*.ts` напрямую (через `--experimental-strip-types`), поэтому модули ядра должны оставаться чистым TypeScript: без зависимости от DOM и с `import type` для типов. При изменении констант или поведения протокола обновляйте или добавляйте соответствующие тесты.

### Сборка и развёртывание

- В `vite.config.ts` задан `base: './'`, поэтому `dist/` можно размещать по любому HTTPS-подпути.
- Маршрутизация использует History-режим; настройте сервер так, чтобы неизвестные пути возвращали `index.html` (SPA fallback).
- Web Serial работает только на HTTPS или localhost; для разработки используйте `npm run dev`, для проверки сборки — `npm run preview`.
- **Автопубликация на GitHub Pages**: в репозитории есть `.github/workflows/deploy.yml`. При push в `main` (или ручном запуске на вкладке Actions) выполняются `npm ci`, `npm run typecheck`, `npm test`, сборка с `--base=/<имя-репозитория>/`, копирование `index.html` в `404.html` для History-маршрутов, затем загрузка и публикация на GitHub Pages. Перед первым запуском укажите **Settings → Pages → Build and deployment → Source** = **GitHub Actions**. Для своего домена или особого пути добавьте переменную репозитория `SITE_BASE` (например `/` или `/custom-path/`) в **Settings → Secrets and variables → Actions → Variables** — она переопределит вычисляемый базовый путь.

### Соглашения по коду и безопасности

- При переносе кода из репозитория RadioFoundry сохраняйте заголовки SPDX и авторских прав (`SPDX-License-Identifier: MIT`, `Copyright (c) 2026 The RadioFoundry Authors`).
- Константы и семантика протоколов соответствуют `site/static/js/` и `docs/spec/` в репозитории RadioFoundry; перед изменением сверяйтесь со спецификацией.
- **Границы безопасности**: восстановление из резервной копии никогда не пишет Data Flash 16 МиБ и не трогает Boot ROM / загрузчик; запись CPS разрешена только в области из белого списка; CPS поддерживает только рации с прошивкой RadioFoundry и не принимает проприетарные файлы заводского CPS.
- До завершения проверки LD-6100 на реальной рации нельзя называть аппаратные операции проверенными, а страницы не должны имитировать подключение или успешную запись.
- После изменений запускайте `npm run typecheck`, `npm test` и `npm run build` и убеждайтесь, что они проходят.

### Известные ограничения и дальнейшая работа

- Основной протокол CPS_FAST (блоки `0x1C` с CRC / LZ4 / patch / staging и откатом) пока не перенесён; текущий путь через порт использует протокол open-firmware CPS.
- Не перенесены: сводка отличий перед записью CPS, отмена чтения/записи IDDB, импорт YAML (qdmr) и редактирование области настроек `kv` (`0xE000–0xF000`).
- На странице прошивки ещё нужно дополнить проверки перед записью/восстановлением («копия сохранена + достаточный заряд») и подсказки Boot.
- Страница инструментов (импорт DMR ID, спутниковые TLE, проверка прошивки / распаковка архива, диагностика порта) — заглушка этапа Phase 4.
- Проверка на реальной рации ожидается.

### Спецификации и лицензия

- Основной репозиторий RadioFoundry: <https://github.com/RadioFoundry/RadioFoundry>
- Спецификации протоколов: `docs/spec/` в основном репозитории (`cps-fast.md`, `cps-protocol.md`, `open-firmware-cps.md`, `iddb-compact.md`, `codeplug-settings.md` и др.)
- Лицензия: MIT License, авторские права The RadioFoundry Authors; участник BG2LNY