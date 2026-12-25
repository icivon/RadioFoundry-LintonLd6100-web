// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Linton LD-6100 flasher session: Web Serial port -> boot ROM stub -> backup / firmware write / restore. DOM-free
// apart from navigator.serial so the protocol core runs in the page and in Node tests with a simulated stream.

import { UNIV, LD6100_STUB_BOARD } from './stub-data.ts'
import { SerialStream, Stub, StubError, romFlagSector, stubImages, univForBoard, univLayout } from './stub.ts'
import type { SerialPortLike } from './stub.ts'
import { analyzeProgram, checkCalibration, firmwareWritePlan, LD6100, programRestorePlan } from './ld6100.ts'
import type { CalibrationInfo, FirmwareWritePlan, ProgramAnalysis, SlotInfo } from './ld6100.ts'
import { openBundle } from './backup.ts'
import type { BundleInfo, BundlePartInput, BundleMeta } from './backup.ts'
import { crc32 } from './bytes.ts'

export type SerialPortHandle = SerialPortLike & { getInfo?(): { usbVendorId?: number; usbProductId?: number } }
type SerialApi = { requestPort(options?: { filters?: Array<{ usbVendorId: number }> }): Promise<SerialPortHandle> }

export const serialApi = (): SerialApi | undefined => (typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: SerialApi }).serial : undefined)

export type FlasherStage = 'rom' | 'stub' | 'config' | 'program' | 'calibration' | 'data' | 'writing' | 'verify' | 'restart'
export interface FlasherProgress { stage: FlasherStage; done: number; total: number; detail?: string; rate?: number; eta?: number }
export type OnProgress = (p: FlasherProgress) => void

export interface RadioState {
  progId: string
  dataId: string
  flagPresent: boolean
  flagEntry: number | null
  appBlank: boolean
  slot: SlotInfo
  kind: ProgramAnalysis['kind']
}

export interface BackupOptions { program?: boolean; calibration?: boolean; data?: boolean }

export interface BackupResult {
  parts: BundlePartInput[]
  meta: BundleMeta
  program?: ProgramAnalysis
  calibration?: CalibrationInfo
}

const kb = (n: number): string => `${(n / 1024).toFixed(0)} KB`

export class Ld6100Flasher {
  stream: SerialStream | null = null
  stub: Stub | null = null
  log: (line: string) => void
  progId = ''
  dataId = ''
  flagHead: Uint8Array | null = null
  private closing = false

  constructor(log: (line: string) => void = () => {}) {
    this.log = log
  }

  get connected(): boolean { return !!this.stub && !this.closing }

  // Open the picked port at the stub's baud rate.
  async open(port: SerialPortHandle): Promise<void> {
    await this.close()
    this.closing = false
    this.stream = await SerialStream.open(port, LD6100.serialBaud)
    this.stub = new Stub(this.stream, { log: this.log })
  }

  // A stub left running by an earlier session? Check before asking the user to power-cycle the radio.
  async tryAttach(): Promise<boolean> {
    const stub = this.stub
    if (!stub) throw new StubError('先选择串口。')
    if (!(await stub.attach())) return false
    this.applySize(stub)
    await this.configure()
    return true
  }

  // Boot ROM route: the radio is in its boot ROM right now (just switched on in the loader window). Wait for its
  // greeting, send the universal stub with the LD-6100 board profile and start it.
  async enterBootRom({ signal, onProgress = () => {}, timeout = 60000 }: { signal?: AbortSignal; onProgress?: OnProgress; timeout?: number } = {}): Promise<void> {
    const stub = this.stub
    if (!stub) throw new StubError('先选择串口。')
    onProgress({ stage: 'rom', done: 0, total: 1 })
    const { image } = stubImages(UNIV)
    const profile = { ...LD6100_STUB_BOARD, rom_entry: LD6100.romEntry }
    if (!univLayout(image)) throw new StubError('内置的通用 stub 镜像无效。')
    const prepared = univForBoard(image, profile.led, null)
    const heard = await stub.waitForRom(timeout, { signal })
    onProgress({ stage: 'stub', done: 0, total: 1 })
    await stub.loadThroughRom(prepared, UNIV.load, (done, total) => onProgress({ stage: 'stub', done, total }), { answered: heard.answered })
    this.applySize(stub)
    await this.configure()
  }

  private applySize(stub: Stub): void {
    stub.size.progmem = LD6100.progSize
    stub.size.data = LD6100.dataSize
  }

  private async configure(): Promise<void> {
    const stub = this.stub!
    const profile = { ...LD6100_STUB_BOARD, rom_entry: LD6100.romEntry }
    this.log(`stub configured: board ${profile.id}`)
    await stub.configure(profile)
    await stub.setupLed(profile.led.red, profile.led.green).catch((e) => this.log(`LED setup skipped: ${(e as Error).message}`))
    this.progId = await stub.checkId('progmem')
    this.dataId = await stub.checkId('data')
    this.log(`program flash JEDEC ${this.progId}, data flash JEDEC ${this.dataId}`)
  }

  // What the radio currently holds: boot flag, application start sector, codec slot (96 KiB) and the flash IDs.
  async scanRadio(onProgress: OnProgress = () => {}): Promise<RadioState> {
    const stub = this.stub!
    onProgress({ stage: 'program', done: 0, total: 3 })
    const head = await stub.dump('progmem', 0, LD6100.slotStart, { compress: true })
    const slot = await stub.dump('progmem', LD6100.slotStart, LD6100.slotEnd, { compress: true })
    const prog = new Uint8Array(LD6100.progSize).fill(0xff)
    prog.set(head, 0)
    prog.set(slot, LD6100.slotStart)
    const a = analyzeProgram(prog)
    onProgress({ stage: 'program', done: 3, total: 3 })
    this.flagHead = head.slice(0, LD6100.sector)
    return { progId: this.progId, dataId: this.dataId, flagPresent: a.flagPresent, flagEntry: a.flagEntry, appBlank: a.appBlank, slot: a.slot, kind: a.kind }
  }

  // Read the chosen parts. program: 2 MiB from 0x03000000; calibration: 8 KiB page at data 0x020000; data: 16 MiB.
  async readBackup(opts: BackupOptions = {}, { onProgress = () => {}, signal }: { onProgress?: OnProgress; signal?: AbortSignal } = {}): Promise<BackupResult> {
    const stub = this.stub!
    const want = { program: true, calibration: true, data: false, ...opts }
    if (!want.program) throw new StubError('程序 Flash 是必选备份项。')
    const parts: BundlePartInput[] = []
    const t0 = Date.now()
    const report = (stage: FlasherStage, done: number, total: number, extra: Partial<FlasherProgress> = {}) => {
      const rate = done / Math.max(0.001, (Date.now() - t0) / 1000)
      onProgress({ stage, done, total, rate, eta: rate > 0 ? (total - done) / rate : undefined, ...extra })
    }
    report('program', 0, LD6100.progSize)
    const program = await stub.dump('progmem', 0, LD6100.slotEnd, {
      signal, compress: true,
      progress: (done, total, stats) => report('program', done, total, { detail: stats.packed ? `LZ4 ${stats.packed}` : undefined }),
    })
    parts.push({ file: 'program-memory.bin', what: 'c7000-progmem', addr: LD6100.progBase, data: program, complete: program.length === LD6100.progSize })
    const analysis = analyzeProgram(program)
    let calibration: CalibrationInfo | undefined
    if (want.calibration) {
      report('calibration', 0, LD6100.calSize)
      const cal = await stub.dump('data', LD6100.calAddress, LD6100.calAddress + LD6100.calSize, {
        signal, compress: true, progress: (done, total) => report('calibration', done, total),
      })
      calibration = checkCalibration(cal)
      parts.push({ file: 'calibration.bin', what: 'c7000-calibration', addr: LD6100.calAddress, data: cal, complete: cal.length === LD6100.calSize })
    }
    if (want.data) {
      report('data', 0, LD6100.dataSize)
      const data = await stub.dump('data', 0, LD6100.dataSize, {
        signal, compress: true, progress: (done, total, stats) => report('data', done, total, { detail: stats.packed ? `LZ4 ${stats.packed}` : undefined }),
      })
      parts.push({ file: 'data-memory.bin', what: 'c7000-data', addr: 0, data, complete: data.length === LD6100.dataSize })
    }
    const meta: BundleMeta = {
      radio: { board: LD6100.id, model: 'LD6100', name: LD6100.name, firmware: analysis.kind },
      firmware_now: { kind: analysis.kind === 'rfoundry' ? 'rfoundry' : analysis.kind === 'stock' ? 'stock' : 'unknown' },
      notes: [`Read by the RadioFoundry LD-6100 web flasher; ${kb(program.length)} program flash${want.data ? ', full data flash' : ''}.`],
    }
    this.log(`backup read: ${parts.map((p) => `${p.file} ${kb(p.data.length)}`).join(', ')} in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
    return { parts, meta, program: analysis, calibration }
  }

  // Write a local firmware .bin. Validates first (ld6100.inspectFirmware), then writes only the differing sectors,
  // application start sector last, boot ROM flag naming the application when it goes in, CRC read-back everywhere.
  async writeFirmware(bytes: Uint8Array, { onSector = () => {}, onProgress = () => {}, signal, plan: prebuilt }: { onSector?: (addr: number, state: string) => void; onProgress?: OnProgress; signal?: AbortSignal; plan?: FirmwareWritePlan } = {}): Promise<{ plan: FirmwareWritePlan; written: number; same: number }> {
    const stub = this.stub!
    const plan = prebuilt || firmwareWritePlan(bytes)
    onProgress({ stage: 'verify', done: 0, total: plan.sectors })
    const cur = this.flagHead || await stub.dump('progmem', 0, LD6100.sector, { compress: true })
    const res = await stub.writeProgram(plan.data, plan.start, {
      appStart: LD6100.appStart, appEnd: plan.appEnd, onSector, signal,
      romFlag: async () => romFlagSector(cur, LD6100.romEntry),
    })
    onProgress({ stage: 'verify', done: plan.sectors, total: plan.sectors })
    this.log(`flash: ${res.written} sector(s) written, ${res.same} already identical`)
    return { plan, ...res }
  }

  // Restore a backup bundle: program flash (application + codec slot, flag sector from the bundle last) and, when the
  // bundle has it and calibration is wanted, the 8 KiB calibration page at data 0x020000. The data flash backup is
  // never written: it holds the codeplug, ID database and more, and the bundle only keeps it as a reference copy.
  async restoreBundle(bytes: Uint8Array, { calibration = true, onSector = () => {}, onProgress = () => {}, signal, bundle: prebuilt }: { calibration?: boolean; onSector?: (addr: number, state: string) => void; onProgress?: OnProgress; signal?: AbortSignal; bundle?: BundleInfo } = {}): Promise<{ bundle: BundleInfo; written: number; same: number; calibration: 'written' | 'same' | 'absent' | 'skipped' }> {
    const stub = this.stub!
    const bundle = prebuilt || await openBundle(bytes)
    const prog = bundle.parts.get('c7000-progmem')
    if (!prog) throw new Error('备份包中没有程序 Flash（c7000-progmem）。')
    if (prog.addr !== LD6100.progBase) throw new Error('备份包的程序 Flash 地址不是 LD-6100 的 0x03000000。')
    const plan = programRestorePlan(prog.data)
    const total = plan.sectors + 1
    let done = 0
    const wrapped = (addr: number, state: string) => {
      if (addr === 0) return
      onSector(addr, state)
      if (state === 'written') { done = Math.min(total, done + 1); onProgress({ stage: 'writing', done, total }) }
    }
    onProgress({ stage: 'writing', done: 0, total })
    const res = await stub.writeProgram(plan.data, plan.start, {
      appStart: LD6100.appStart, appEnd: plan.appEnd, onSector: wrapped, signal, romFlag: async () => plan.flagSector,
    })
    let calState: 'written' | 'same' | 'absent' | 'skipped' = 'absent'
    const cal = bundle.parts.get('c7000-calibration')
    if (cal && cal.addr !== LD6100.calAddress) throw new Error('备份包的校准页地址不是 LD-6100 的 0x020000。')
    if (!cal) calState = 'absent'
    else if (!calibration) calState = 'skipped'
    else {
      if (cal.data.length !== LD6100.calSize) throw new Error(`备份包的校准页应为 ${LD6100.calSize} 字节（当前 ${cal.data.length}）。`)
      let wrote = false
      for (let i = 0; i < 2; i++) {
        if (signal?.aborted) throw new StubError('stopped')
        const addr = LD6100.calAddress + i * 4096
        const sector = cal.data.subarray(i * 4096, (i + 1) * 4096)
        const have = (await stub.sums('data', addr, 1))[0]
        if (have.crc !== crc32(sector)) {
          wrote = true
          stub.touched = true
          for (let attempt = 1; attempt <= 3; attempt++) {
            onProgress({ stage: 'calibration', done: i, total: 2, detail: attempt > 1 ? `重试 ${attempt}` : undefined })
            await stub.writeDataSector(addr, sector)
            const got = (await stub.sums('data', addr, 1))[0]
            if (got.crc === crc32(sector)) break
            if (attempt === 3) throw new Error(`校准页 0x${addr.toString(16)} 写入后校验不一致。`)
          }
        }
        onProgress({ stage: 'calibration', done: i + 1, total: 2 })
      }
      if (wrote) {
        stub.touched = false
        calState = 'written'
      } else calState = 'same'
    }
    onProgress({ stage: 'verify', done: total, total })
    this.log(`restore: program flash ${res.written} written, ${res.same} already identical; calibration ${calState}`)
    return { bundle, ...res, calibration: calState }
  }

  // Leave the loader into the radio's firmware (refused unless the radio shows a complete application).
  async restart(): Promise<void> {
    const stub = this.stub
    if (!stub) return
    await stub.restartFirmware(LD6100.appStart)
    this.log('radio restarted into its firmware')
    await this.close()
  }

  async close(): Promise<void> {
    this.closing = true
    const s = this.stream
    this.stream = null
    this.stub = null
    if (s) await s.close()
  }
}