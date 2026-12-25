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

Node.js 22.6 或更新版本可运行 CPS 模拟串口回归：

```sh
npm run test:cps
```

默认语言为简体中文，支持 English 与 Русский。Vite 使用相对资源基址，可构建后部署于 HTTPS 子路径。

## 功能阶段与安全边界

当前 CPS 支持离线编辑 RadioFoundry codeplug 的信道、联系人和区域，信道 CSV 导入/导出；Web Serial 已接入 RadioFoundry VERSION/INFO_CHIP 探测、LD-6100 open-firmware CPS 读取、受限差异写入与回读校验。自动模拟串口测试覆盖了读、写、校验和地址白名单，但尚未在 LD-6100 真机烟测，不能据此宣称真机链路已验证。DMR ID 数据库编辑、CPS_FAST 优化和其他数据表仍未迁移。

刷机、完整备份与恢复仍为界面阶段，Boot ROM stub/backup bundle 协议尚未迁移；页面会保持禁用，不会模拟连接或成功写入。

- Web Serial 需要桌面 Chromium/Edge 和 HTTPS 或 localhost；串口一次只供一个页面使用。CPS 首次读写前需对 LD-6100 真机完成 smoke test。
- 刷写前应备份程序 Flash 与校准页。16 MiB 数据 Flash 可选读取存档；恢复流程不写回数据 Flash，也不写 Boot ROM/bootloader。
- CPS 需要运行 RadioFoundry 固件并启动到主界面；不支持原厂 CPS 专有文件。LD-6100 首次读写仍需真机烟测。
- 保留原协议迁移目录 `src/lib/`，迁入现有站点模块时须同时保留其 SPDX 与版权声明，并优先抽取无 DOM 核心避免实现分叉。

## 视觉资源

`public/assets/` 内的 LD-6100 SVG、RadioFoundry 图标和 160×128 屏幕图片来自仓库 `ld6100/web-design/assets/`，用作本项目站点资源。
