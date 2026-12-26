// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Linton LD-6100 flasher session: Web Serial port -> boot ROM stub -> backup / firmware write / restore. DOM-free
// apart from navigator.serial so the protocol core runs in the page and in Node tests with a simulated stream.

import { UNIV, LD6100_STUB_BOARD } from './stub-data.ts'
import { SECTOR, SerialStream, Stub, StubError, romFlagSector, stubImages, univForBoard, univLayout } from './stub.ts'
import type { SerialPortLike } from './stub.ts'
import { analyzeProgram, analyzeProgramRegions, checkCalibration, codecSlotFromImage, firmwareWritePlan, LD6100, LD6100_CODEC_PROFILE, LD6100_STAMP, programRestorePlan, structuralCodecCheck, verifyCodecSlot } from './ld6100.ts'
import type { CalibrationInfo, CodecCheck, CodecProfile, FirmwareWritePlan, ProgramAnalysis, SlotInfo } from './ld6100.ts'
import { openBundle } from './backup.ts'
import type { BundleInfo, BundlePartInput, BundleMeta } from './backup.ts'
import { trustImage } from './manifest.ts'
import type { ReleaseManifest } from './manifest.ts'
import { stampFor } from './stamp.ts'
import { indexedDbCodecStore, saveCodec } from './codecsave.ts'
import type { CodecStore } from './codecsave.ts'
import { PracticeRadio } from './practice.ts'
import type { PracticeStream } from './practice.ts'

export type SerialPortHandle = SerialPortLike & { getInfo?(): { usbVendorId?: number; usbProductId?: number } }
type SerialApi = { requestPort(options?: { filters?: Array<{ usbVendorId: number }> }): Promise<SerialPortHandle> }

export const serialApi = (): SerialApi | undefined => (typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: SerialApi }).serial : undefined)

export type FlasherStage = 'rom' | 'stub' | 'config' | 'identify' | 'program' | 'calibration' | 'data' | 'writing' | 'verify' | 'restart'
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
  stream: SerialStream | PracticeStream | null = null
  stub: Stub | null = null
  log: (line: string) => void
  progId = ''
  dataId = ''
  flagHead: Uint8Array | null = null
  currentSlot: Uint8Array | null = null
  codecStore: CodecStore | null
  practice: PracticeRadio | null = null
  private closing = false
  private verifiedInstall = false

  constructor(log: (line: string) => void = () => {}, opts: { codecStore?: CodecStore | null } = {}) {
    this.log = log
    this.codecStore = opts.codecStore === undefined ? indexedDbCodecStore() : opts.codecStore
  }

  get connected(): boolean { return !!this.stub && !this.closing }

  // Open the picked port at the stub's baud rate.
  async open(port: SerialPortHandle): Promise<void> {
    await this.close()
    this.closing = false
    this.verifiedInstall = false
    this.stream = await SerialStream.open(port, LD6100.serialBaud)
    this.stub = new Stub(this.stream, { log: this.log })
  }

  // Browser practice mode (#sim=ld6100): a simulated radio in its boot ROM, no serial port opened and no codec
  // copy kept in the browser (the simulated slot is synthetic). The normal connect -> boot -> backup/write/restore
  // flow then runs against it.
  openPractice(): void {
    this.closing = false
    this.verifiedInstall = false
    this.practice = new PracticeRadio()
    this.stream = this.practice.createStream()
    this.stub = new Stub(this.stream, { log: this.log })
    this.codecStore = null
    this.progId = 'ef4014'
    this.dataId = 'ef4018'
    this.log('practice radio: simulated Linton LD-6100 in Boot ROM, no serial port')
  }

  // A stub left running by an earlier session? Check before asking the user to power-cycle the radio.
  async tryAttach(): Promise<boolean> {
    const stub = this.stub
    if (!stub) throw new StubError('Select a serial port first.')
    if (!(await stub.attach())) return false
    this.applySize(stub)
    await this.configure()
    return true
  }

  // Boot ROM route: the radio is in its boot ROM right now (just switched on in the loader window). Wait for its
  // greeting, send the universal stub with the LD-6100 board profile and start it.
  async enterBootRom({ signal, onProgress = () => {}, timeout = 60000 }: { signal?: AbortSignal; onProgress?: OnProgress; timeout?: number } = {}): Promise<void> {
    const stub = this.stub
    if (!stub) throw new StubError('Select a serial port first.')
    onProgress({ stage: 'rom', done: 0, total: 1 })
    const { image } = stubImages(UNIV)
    const profile = { ...LD6100_STUB_BOARD, rom_entry: LD6100.romEntry }
    if (!univLayout(image)) throw new StubError('The built-in universal stub image is invalid.')
    const prepared = univForBoard(image, profile.led, null)
    this.practice?.greet()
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

  // What the radio currently holds: boot flag, application start sector, codec slot (96 KiB) and the flash IDs. Only
  // those regions are read (about 104 KiB); reading the whole 1.9 MiB application just to identify it made the scan
  // look stuck at 0% for minutes over the 115200 baud cable.
  async scanRadio(onProgress: OnProgress = () => {}): Promise<RadioState> {
    const stub = this.stub
    if (!stub) throw new StubError('Select a serial port first.')
    const slotLen = LD6100.slotEnd - LD6100.slotStart
    const total = SECTOR * 2 + slotLen
    const report = (done: number): void => onProgress({ stage: 'identify', done, total })
    report(0)
    const head = await stub.dump('progmem', 0, SECTOR, {
      compress: true, progress: (done) => report(Math.min(SECTOR, done)),
    })
    const appStart = await stub.dump('progmem', LD6100.appStart, LD6100.appStart + SECTOR, {
      compress: true, progress: (done) => report(SECTOR + Math.min(SECTOR, done)),
    })
    const slot = await stub.dump('progmem', LD6100.slotStart, LD6100.slotEnd, {
      compress: true, progress: (done) => report(SECTOR * 2 + Math.min(slotLen, done)),
    })
    const a = analyzeProgramRegions({ flag: head, appStart, slotBytes: slot })
    report(total)
    this.flagHead = head.slice(0, SECTOR)
    this.currentSlot = slot.slice()
    return { progId: this.progId, dataId: this.dataId, flagPresent: a.flagPresent, flagEntry: a.flagEntry, appBlank: a.appBlank, slot: a.slot, kind: a.kind }
  }

  // Read the chosen parts. program: 2 MiB from 0x03000000; calibration: 8 KiB page at data 0x020000; data: 16 MiB.
  async readBackup(opts: BackupOptions = {}, { onProgress = () => {}, signal }: { onProgress?: OnProgress; signal?: AbortSignal } = {}): Promise<BackupResult> {
    const stub = this.stub!
    const want = { program: true, calibration: true, data: false, ...opts }
    if (!want.program) throw new StubError('Program flash is a required backup part.')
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

  // Write a local firmware .bin or a verified release image. Checks its manifest (or makes a dev manifest for a
  // local build), stamps the model when the board stamps one, verifies the codec slot against the ld6100-2307
  // profile, keeps a browser copy of the codec slot, then writes only the differing sectors, application start
  // sector last, boot ROM flag naming the application when it goes in, CRC read-back everywhere.
  async writeFirmware(bytes: Uint8Array, {
    onSector = () => {}, onProgress = () => {}, signal, plan: prebuilt, manifest = null, codecProfile = LD6100_CODEC_PROFILE as CodecProfile | null,
  }: {
    onSector?: (addr: number, state: string) => void
    onProgress?: OnProgress
    signal?: AbortSignal
    plan?: FirmwareWritePlan
    manifest?: ReleaseManifest | null
    codecProfile?: CodecProfile | null
  } = {}): Promise<{
    plan: FirmwareWritePlan
    written: number
    same: number
    manifest: ReleaseManifest
    dev: boolean
    stamped: string | null
    codec: { profile: string; saved: boolean }
  }> {
    const stub = this.stub!
    this.verifiedInstall = false
    const verified = await trustImage(bytes, manifest)
    const stamped = stampFor(LD6100_STAMP, verified.image, verified.manifest)
    const image = stamped.image
    const plan = prebuilt && stamped.model === null ? prebuilt : firmwareWritePlan(image)
    onProgress({ stage: 'verify', done: 0, total: plan.sectors })
    this.log(`image: ${verified.dev ? 'local build (dev manifest, not release-verified)' : `release manifest verified (${verified.manifest.version || verified.manifest.git || 'release'})`}`)

    // Codec: a full image carries its slot and it must match the ld6100-2307 profile; an application-only image
    // keeps the slot on the radio, which must already hold a valid codec. The slot is kept in this browser first.
    let slotToSave: Uint8Array
    if (plan.inspection.mode === 'full') {
      slotToSave = codecSlotFromImage(image)
    } else {
      slotToSave = this.currentSlot || await stub.dump('progmem', LD6100.slotStart, LD6100.slotEnd, { compress: true })
    }
    const codecCheck: CodecCheck = codecProfile === null ? structuralCodecCheck(slotToSave) : await verifyCodecSlot(slotToSave, codecProfile)
    const profileId = codecProfile === null ? 'structural-only' : codecProfile.id
    if (!codecCheck.valid) {
      throw new Error(plan.inspection.mode === 'full'
        ? `The codec slot in this firmware is not the ${profileId} codec (${codecCheck.reason}). Nothing was written.`
        : `This is an application-only image and the radio's codec slot is not a valid ${profileId} codec (${codecCheck.reason}). Write a full image with the codec merged, or restore a backup with the codec. Nothing was written.`)
    }
    const codecSaved = await saveCodec(this.codecStore, LD6100.id, profileId, slotToSave)
    this.log(`codec: ${profileId} verified${codecSaved ? ', copy saved in this browser' : codecProfile === null ? ' (practice mode)' : ', browser copy not kept'}`)

    const cur = this.flagHead || await stub.dump('progmem', 0, LD6100.sector, { compress: true })
    const res = await stub.writeProgram(plan.data, plan.start, {
      appStart: LD6100.appStart, appEnd: plan.appEnd, onSector, signal,
      romFlag: async () => romFlagSector(cur, LD6100.romEntry),
    })
    if (plan.inspection.mode === 'full') this.currentSlot = slotToSave.slice()
    this.verifiedInstall = true
    onProgress({ stage: 'verify', done: plan.sectors, total: plan.sectors })
    this.log(`flash: ${res.written} sector(s) written, ${res.same} already identical`)
    return { plan, ...res, manifest: verified.manifest, dev: verified.dev, stamped: stamped.model, codec: { profile: profileId, saved: codecSaved } }
  }

  // Restore a backup bundle: only the program flash (application + codec slot, boot flag sector from the bundle last).
  // The data flash is never written: its calibration page is read-only and it also holds the codeplug, ID database and
  // more; the bundle keeps a calibration or data flash part as a reference copy only.
  async restoreBundle(bytes: Uint8Array, { onSector = () => {}, onProgress = () => {}, signal, bundle: prebuilt }: { onSector?: (addr: number, state: string) => void; onProgress?: OnProgress; signal?: AbortSignal; bundle?: BundleInfo } = {}): Promise<{ bundle: BundleInfo; written: number; same: number }> {
    const stub = this.stub!
    this.verifiedInstall = false
    const bundle = prebuilt || await openBundle(bytes)
    const prog = bundle.parts.get('c7000-progmem')
    if (!prog) throw new Error('Backup bundle has no program flash (c7000-progmem).')
    if (prog.addr !== LD6100.progBase) throw new Error('Backup bundle program flash address is not the LD-6100 0x03000000.')
    const plan = programRestorePlan(prog.data)
    const total = plan.sectors + 1
    let done = 0
    const wrapped = (addr: number, state: string) => {
      if (addr === 0) return
      onSector(addr, state)
      if (state === 'written') { done = Math.min(total, done + 1); onProgress({ stage: 'writing', done, total }) }
    }
    const cal = bundle.parts.get('c7000-calibration')
    if (cal && cal.addr !== LD6100.calAddress) throw new Error('Backup bundle calibration page address is not the LD-6100 0x020000.')
    onProgress({ stage: 'writing', done: 0, total })
    const res = await stub.writeProgram(plan.data, plan.start, {
      appStart: LD6100.appStart, appEnd: plan.appEnd, onSector: wrapped, signal, romFlag: async () => plan.flagSector,
    })
    onProgress({ stage: 'verify', done: total, total })
    this.currentSlot = plan.data.slice(LD6100.slotStart - LD6100.appStart, LD6100.slotEnd - LD6100.appStart)
    this.verifiedInstall = true
    this.log(`restore: program flash ${res.written} written, ${res.same} already identical; data flash not written`)
    return { bundle, ...res }
  }

  // Leave the loader into the radio's firmware. A short HELLO first tells a live stub from a radio that already
  // left loader mode (for example booted into its firmware), so a dead link returns 'loader-gone' without 7 retries.
  // After a firmware write/restore verified in this connection, the redundant SPI read-back before reset is skipped.
  async restart(): Promise<'restarted' | 'loader-gone'> {
    const stub = this.stub
    if (!stub) return 'loader-gone'
    const alive = await stub.hello().then(() => true, () => false)
    if (!alive) {
      this.log('restart: the loader did not answer; the radio has probably already left loader mode')
      await this.close()
      return 'loader-gone'
    }
    await stub.restartFirmware(LD6100.appStart, { trusted: this.verifiedInstall })
    this.log(this.verifiedInstall
      ? 'radio restarted into its firmware (install verified in this connection; no extra read-back)'
      : 'radio restarted into its firmware')
    await this.close()
    return 'restarted'
  }

  async close(): Promise<void> {
    this.closing = true
    this.verifiedInstall = false
    const s = this.stream
    this.stream = null
    this.stub = null
    this.currentSlot = null
    this.practice = null
    if (s) await s.close()
  }
}