# LD-6100 卫星 TLE 存储区与网站对接信息

本文档记录 Linton LD-6100 固件的卫星 TLE 存储区映射、与其它数据 Flash 区域的关系，以及网站工具页的对接方式和验证状态。

适用对象：

- 网站：`RadioFoundry-LintonLd6100-web`
- 固件：`RadioFoundry-LintonLd6100`（`boards/ld6100`）
- 目标机型：Linton LD-6100（HR_C7000 + FD6818，16 MiB 数据 SPI NOR，4 KiB 扇区）

## 1. 固件存储区映射

固件在 `boards/ld6100/flash_ld6100.c` 的 `flash_map` 中定义了卫星存储区：

| 项目 | 值 | 说明 |
|---|---|---|
| `satellite_addr` | `0x90A000`（开启时） | 数据 Flash 绝对地址 |
| `satellite_size` | `0x003000`（开启时） | 3 个 4 KiB 扇区，共 12 KiB，范围 `0x90A000–0x90CFFF` |
| 条件开关 | `CONFIG_SATELLITE_TLE` | 开启时映射上述值；关闭时 `satellite_addr = 0`、`satellite_size = 0` |

该区域取自 journal（`0x908000–0x90A000`）与 open-firmware EEPROM 镜像（`0x910000`）之间的空白，与下列区域均不重叠：

- `settings_addr = 0x900000`，大小 `0x008000`（8 个扇区）
- `journal_addr = 0x908000`，2 个扇区（`0x908000–0x909FFF`）
- `openfw_eeprom = 0x910000`
- `openfw_flash = 0x930000`
- `openfw_end = 0xE00000`
- `native_addr = 0xE00000`，大小 `0x200000`

3 个扇区的用途与固件 `core/satellite/store.c` 一致：1 个当前有效快照、1 个接收中的事务、1 个下一次提交目标；掉电或传输中断时仍保留上一份完整快照。

## 2. 网站如何使用该区域

网站**不直接读写** `0x90A000`，而是通过 debug-link 命令 `0x26`（`SATELLITE`）与固件存储层交互：

1. 连接电台后检查特性列表包含 `SATELLITE_TLE`。
2. 发送 `INFO`（操作码 0）确认卫星存储区可用，并读取协议版本、容量（10 条）和已安装数量；旧固件未映射存储区时该命令返回不可用，页面显示专用的旧固件提示并停止写入。
3. 使用 `REPLACE_BEGIN`（操作码 9）、`DATA`（3）、`PROFILE_STAGE_CHUNK`（12，协议 v6+）或 `PROFILE_STAGE`（10，协议 v5）写入完整 TLE 与频率配置，`COMMIT`（4）提交；失败时发送 `ABORT`（5）。
4. 提交后回读 `LIST`（1）与 `PROFILE_VALUES_GET`（11），核对目录号、历元与收发频率/亚音，全部一致才显示成功。

网站侧常量位于 `src/lib/tools/satellite-radio.ts` 的 `LD6100_SATELLITE_STORE`，并由 `tests/tools.test.mjs` 校验：

- `addr = 0x90A000`、`size = 0x3000`、`sectorSize = 0x1000`、`sectors = 3`
- `journalAddr + journalSize = addr`，`addr + size <= openfwEeprom`
- 最多 10 条记录；单条记录最大 `5 + 48 + 69 × 2 = 191` 字节；最大序列化数据 `1910` 字节，小于 3 扇区容量 `12288` 字节。

## 3. 容量与协议约束

- 最大卫星条目数：10（`SATELLITE_STORE_MAX_RECORDS = 10`），网站选择上限同为 10。
- 单条记录：`catalog_id`（u32 小端）+ 名称长度（u8，1–48 字节 UTF-8）+ 名称 + 两条 69 字符 TLE 行（无换行）。
- 最大序列化长度：1910 字节。
- 频率配置：每条 14 字节（`catalog_id` u32、`rx_hz` u32、`tx_hz` u32、`tx_tone_tenths` u16），最多 10 条。
- `DATA` 每帧最多携带 59 字节；请求总长不超过 debug-link 的 64 字节负载上限。
- 当前网站按协议 v5/v6+ 实现：频率配置超过 4 条时需要 v6，固件当前协议版本为 v7，兼容。

## 4. 与备份、恢复、CPS 的边界

- 刷机页“完整”数据 Flash 备份（`data-memory.bin`）会原样包含 `0x90A000–0x90CFFF` 的卫星数据；网站不会解析或修改其中的 TLE 内容。
- 刷机页恢复只写程序 Flash（应用、codec 槽与启动标志扇区），不写数据 Flash，因此不会覆盖卫星 TLE 区。
- CPS 写入范围为 IDDB 等区域，起点在绝对 `0x960000`（镜像 `0x50000`），不会触碰 `0x90A000` 的卫星区。
- 不要在刷写卫星 TLE 过程中断电；若传输中断，固件保留上一代完整快照。

## 5. 当前验证状态

- 固件侧（据固件仓库 2026-12-26 记录）：已通过 host 测试（`ld6100FlashMapTest` / `ld6100FlashMapOffTest`）和 `satelliteStoreTest` 等；刷入 LD-6100 后 debug-link `0x26` 可用，`tools/satellite_tle.py install` 写入 ISS(25544) 回读校验通过，重启后仍为 1/10。
- 网站侧：工具页 TLE 写入协议、存储区常量对齐与容量校验已有单元测试覆盖；**工具页通过 Web Serial 向真机写入 TLE、回读校验、重启后保留及覆盖写入已于 2026-12-26 通过 LD-6100 真机烟测**。

## 6. 最小交接清单

- [x] 固件映射 `satellite_addr = 0x90A000`、`satellite_size = 0x003000`，由 `CONFIG_SATELLITE_TLE` 控制，关闭时为 0
- [x] 与 settings、journal、open-firmware、native、IDDB 区域不重叠
- [x] 3 个 4 KiB 扇区，支持 10 条 TLE，最大序列化 1910 字节
- [x] 网站通过 debug-link `0x26` 写入并回读校验，不直接访问 Flash 地址
- [x] 工具页 Web Serial 写入真机烟测（写入、回读、重启后保留、清空或覆盖）