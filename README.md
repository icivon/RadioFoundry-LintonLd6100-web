<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# RadioFoundry · Linton LD-6100

独立 LD-6100 支持站，技术栈为 Vue 3、Vite、TypeScript、Vue Router、Pinia 与 vue-i18n。

## 开发

需要 Node.js 18.18 或更新版本（推荐当前 LTS）与 npm。

```sh
npm install
npm run dev
```

## 检查与构建

```sh
npm run typecheck
npm run build
npm run preview
```

Node.js 22.6 或更新版本可运行协议核心回归（无需浏览器与真机）：

```sh
npm test            # 全部 24 项：cps-core、cps-serial（模拟串口）、flasher-core（模拟 HR_C7000 电台）
npm run test:cps    # 仅 CPS：IDDB N/C、RadioID、表格、codeplug 与串口读写
npm run test:flasher # 仅刷机：LZ4/zip、固件校验、stub 协议、备份包、会话全流程
```

默认语言为简体中文，支持 English 与 Русский。Vite 使用相对资源基址，可构建后部署于 HTTPS 子路径。

## CPS 工作区

- 离线编辑 RadioFoundry `.bin` codeplug：常规设置（电台名称、本机 DMR ID、组呼/个呼保持字段）、两行开机文字、信道、联系人、区域、RX 组（76 组 × 32 个联系人）、DTMF（63 条）、APRS（8 条）；未识别字节保持原样。自带 `.bin` 内的 IDDB 在「DMR ID」页加载。
- CSV 导入导出：信道、联系人、区域、RX 组、DTMF、APRS；联系人/区域导入为追加，RX 组/DTMF/APRS 导入为整表替换。
- DMR ID 数据库（IDDB，`src/lib/cps/iddb.ts`）：支持格式 N（12 字节头 + 定长记录，文本长度 16/24/32/48）与格式 C（4 KB 页 + 字典压缩，约为 N 的 40%），位于 data flash 偏移 0x50000–0x4F0000。可从 RadioID CSV/JSON（模板、大写、最大长度、替换或按 ID 合并）或 `id,text` 列表导入，导出 CSV；「应用到 Codeplug」写入本地镜像，「写入 IDDB 到电台」只写差异 4 KB 扇区并逐字节回读校验（写入前需先从当前电台读取 IDDB 作为基线）。
- Web Serial（`src/lib/cps/serial.ts`）：RadioFoundry VERSION/INFO_CHIP 探测、读取 codeplug、受限地址白名单内的差异写入与回读校验（常规设置 0x00E0–0x0108、开机文字 0x7540、信道、联系人、区域、RX 组、DTMF、APRS）；IDDB 由独立命令读写，不在 codeplug 白名单内。
- 不支持原厂 CPS 专有文件；CPS 需要电台运行 RadioFoundry 固件并启动到主界面。CPS_FAST 优化未迁移。

## 刷机、备份与恢复

- 连接与识别：`src/lib/flasher/session.ts` 通过 CPS 调试链路附着到已运行的 stub，或从 Boot ROM 装载 HR_C7000 通用 stub；握手后读取固件类型（RadioFoundry / 原厂 / 空白 / 未知）、启动标志、应用区是否空白、slot 表与两颗 SPI NOR 的 JEDEC ID。协议核心位于 `src/lib/flasher/`：`ld6100.ts`（LD-6100 地址、slot、固件校验与写入计划、校准块检查）、`stub.ts` / `stub-data.ts`（HR_C7000 Boot ROM 与 stub 命令）、`lz4.ts`、`zip.ts`、`backup.ts`、`bytes.ts`。
- 备份：程序 Flash 2 MiB、校准页 8 KiB（数据 Flash 0x20000），可选 16 MiB 数据 Flash（仅存档）；打包为 `LD6100_Backup_YYYY-MM-DD.zip`（`rfoundry-backup/1`，含 CRC 与 SHA-256，可读旧 `odr-backup/1`）。
- 固件写入：`inspectFirmware` 拒绝空文件、非固件镜像、缺少 RadioFoundry / Linton LD-6100 标识、超过 0x1F4000 且非完整 2 MiB 转储、slot 无效的镜像；仅应用镜像不动 slot。写入先落启动标志、最后写应用区起始，逐扇区校验并按扇区重试。
- 恢复：校验备份包及分区 CRC，只写与电台不同的扇区（可跳过校准页），完整备份写 500 个扇区（应用区 + slot），完成后重启固件。
- 安全边界：仅适用于 HR_C7000 + FD6818 的 LD-6100（2 MiB 程序 SPI NOR + 16 MiB 数据 SPI NOR）。不写 Boot ROM/bootloader，恢复不整体写回数据 Flash。以上流程目前只通过 `FakeC7Radio` 模拟电台回归，尚未在 LD-6100 真机烟测，不能据此宣称真机链路已验证。

- Web Serial 需要桌面 Chromium/Edge 和 HTTPS 或 localhost；串口一次只供一个页面使用。首次 CPS 读写、IDDB 写入与刷机/恢复前应完成真机 smoke test。
- 保留原协议迁移目录 `src/lib/`，迁入现有站点模块时须同时保留其 SPDX 与版权声明，并优先抽取无 DOM 核心避免实现分叉。

## 视觉资源

`public/assets/` 内的 LD-6100 SVG、RadioFoundry 图标和 160×128 屏幕图片来自仓库 `ld6100/web-design/assets/`，用作本项目站点资源。
