// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// HR_C7000 boot ROM stub protocol for Linton LD-6100 (LD-6100 web flasher).
//
// Migrated from the RadioFoundry site's flasher/stub.js and flasher/link.js: the serial stream, the boot ROM
// handshake and stub loader, the stub's configurable request framing, CRC-checked sector dumps (LZ4 compressed or
// raw), sector sums, whole-sector writes with read-back and the boot ROM flag sector. Only the routes LD-6100 needs
// are kept: SPI NOR on both chip selects, the boot ROM route, and a stub left running by an earlier visit (attach).

import { be32, concat, crc32, le32, sleep, u16be, u32be, u32le } from './bytes.ts'
import { decodeBlock } from './lz4.ts'
import type { LD6100_STUB_BOARD } from './stub-data.ts'

export class StubError extends Error {
  code: string | null
  status?: number
  transport?: boolean
  refusal?: boolean
  constructor(message: string, code: string | null = null) {
    super(message)
    this.name = 'StubError'
    this.code = code
  }
}

export class FrameError extends StubError {}

// A cable or USB link that fails its data integrity: nothing was erased or written (stub.js checkLink).
export class CableError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'CableError'
    this.code = code
  }
}

export const refusal = (message: string): StubError => Object.assign(new StubError(message), { refusal: true })

export const SECTOR = 4096, PAGE = 256, WINDOW = 16, PACK = 16, CHUNK = 1024, ROM_BLOCK = 256
export const OK = 0x05, BADSUM = 0x0a, BADOP = 0x0b, SPITIMEOUT = 0x0c, TOOLONG = 0x0e, NOWEL = 0x0f
export const WRITE_VERSION = 7 // the stub has op 0x0E (WRITE): a sector erased, programmed and read back in one request
export const SSI_PROG = 0x04000000, SSI_DATA = 0x140a0000

export interface StubMemory { base: number; cs: number | null; size: number; name: string }
export type StubMemName = 'progmem' | 'data'

export const MEM: Record<StubMemName, StubMemory> = {
  progmem: { base: SSI_PROG, cs: null, size: 0x100000, name: 'program memory' },
  data: { base: SSI_DATA, cs: 18, size: 0x1000000, name: 'data memory' },
}

const sum8 = (b: Uint8Array): number => b.reduce((a, x) => (a + x) & 0xff, 0)
const be16 = (n: number): Uint8Array => new Uint8Array([(n >> 8) & 0xff, n & 0xff])
const romCmd = (op: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array => concat(new Uint8Array([0x02, op, sum8(payload), 0x03]), payload)
export const isBlank = (b: Uint8Array): boolean => b.every((x) => x === 0xff)
const hexBytes = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ')
const memArgs = (m: StubMemory): Uint8Array => new Uint8Array([1 | (m.cs !== null ? 2 : 0), m.cs || 0])

function find(buf: Uint8Array, pat: number[] | Uint8Array): number {
  outer: for (let i = 0; i + pat.length <= buf.length; i++) {
    for (let k = 0; k < pat.length; k++) if (buf[i + k] !== pat[k]) continue outer
    return i
  }
  return -1
}

// ---- boot ROM frames (stub.js lines 141-175)

const ROM_HELLO = [0x02, 0x24, 0x00, 0x03], ROM_ACK = [0x02, 0x05, 0x00, 0x03], ROM_REPLY = [0x02, 0x14, 0x00, 0x03]
const ROM_NAK = [0x02, 0x0a, 0x00, 0x03]
// The ack, also with bit 7 set in any byte (a sender 5 % fast against its receiver)
const romAcked = (b: Uint8Array, at: number): boolean => b.length >= at + 4 && ROM_ACK.every((x, k) => (b[at + k] & 0x7f) === x)
// The ROM's sign-off is the address it starts, little endian: any address in the program flash (0x03......) on a
// 256-byte boundary past the first; the ROM's own frames all start with 02 and never match
const signOffAt = (b: Uint8Array, i: number): boolean => b[i] === 0x00 && b[i + 3] === 0x03 && (b[i + 1] | b[i + 2]) !== 0
export const romSignOffs = (b: Uint8Array): number => {
  let n = 0
  for (let i = 0; i + 4 <= b.length; i++) n += signOffAt(b, i) ? 1 : 0
  return n
}
const gaveUp = (b: Uint8Array, sent: Uint8Array | null = null): boolean => romSignOffs(b) > (sent ? romSignOffs(sent) : 0)
const SIGN_OFF_QUIET = 30
const BURST_GAP = 15, GROUP_QUIET = 300, GARBLED_MIN = 2, GARBLED_APART = [25, 300]
export const ROM_REPEAT = 30, ROM_REPEAT_AFTER = 150
export const limits = { drain: 8000 }
const NOREPLY_DRAIN_MS = 50
const RECONNECT_MS = 20000

// The boot ROM's flag at program flash 0 on a radio it starts directly, followed by the entry address (little endian)
export const ROM_FLAG = Uint8Array.of(0x74, 0x68, 0x64, 0x0c) // "thd\x0c"
export const hasRomFlag = (sector: Uint8Array): boolean => sector.length >= 8 && ROM_FLAG.every((b, i) => sector[i] === b)

// The flag sector that names entry (stubtool.py write_rom_flag): the flag, the entry, then the rest of the current
// sector when it holds the flag already, else 0xFF
export function romFlagSector(cur: Uint8Array, entry: number): Uint8Array {
  const out = hasRomFlag(cur) ? cur.slice(0, SECTOR) : new Uint8Array(SECTOR).fill(0xff)
  out.set(ROM_FLAG, 0)
  out.set(le32(entry), 4)
  return out
}

// ---- universal stub image (data/c7000-stub.json, embedded as stub-data.ts)

export const SRAM = [0x10000, 0x58000] as const
export const DEFAULT_LED = { red: 33, green: 32 }, UCFG_LED = 0xa8
export const UCFG_UART = 0x8c, UCFG_LATCH = 0x9c, UCFG_KEY = 0xa0

export interface StubImageInfo { image: Uint8Array; sha: string; load: number; run: number; end: number }

export function stubImages(json: { load: number; run: number; end: number; sha256: string; data: string }): StubImageInfo {
  const bin = atob(json.data)
  const image = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) image[i] = bin.charCodeAt(i)
  return { image, sha: json.sha256, load: json.load, run: json.run, end: json.end }
}

// [run, end) from a universal stub's parameter block ('UCFG' at 0x80, layout 2 or later), or null
export function univLayout(image: Uint8Array): [number, number] | null {
  if (image.length < 0xc0 || String.fromCharCode(...image.subarray(0x80, 0x84)) !== 'UCFG') return null
  if ((image[0x84] | (image[0x85] << 8)) < 2) return null
  return [u32le(image, 0xb8), u32le(image, 0xbc)]
}

export interface StubBoardProfile { id: number; latch: number; key: number; nand: boolean; led: { red: number; green: number }; rom_entry?: number | null }
type StubBoardData = typeof LD6100_STUB_BOARD & { rom_entry?: number | null }

// The universal stub with the board's LED pins in its parameter block (stubtool.py univ_for_board): the stub drives
// its LED pins from its first instruction, before CONFIG. LD-6100's profile uses 255/255 (no LED lines driven).
export function univForBoard(image: Uint8Array, led: { red: number; green: number } | null, board: { pair?: boolean; uart?: number; latch?: number; key?: number } | null = null): Uint8Array {
  if (!led || !univLayout(image)) return image
  const out = image.slice()
  out.set(le32(led.red), UCFG_LED)
  out.set(le32(led.green), UCFG_LED + 4)
  if (board?.pair) for (const [off, v] of [[UCFG_UART, board.uart || 0], [UCFG_LATCH, board.latch || 0], [UCFG_KEY, board.key || 0]] as const) out.set(le32(v), off)
  return out
}

// The checks stubtool's check_univ_load makes before the stub is sent: its run area inside SRAM, the image 4-byte
// aligned inside SRAM and inside the window the firmware offers, and no overlap between the loaded copy and the run copy
export function univFits(image: Uint8Array, load: number, window: readonly [number, number] | null = null): [number, number] {
  const lay = univLayout(image)
  if (!lay) throw new StubError('this does not look like the universal stub image')
  const [run, end] = lay, n = image.length, h = (x: number) => '0x' + x.toString(16)
  if (!(SRAM[0] <= run && run + n <= end && end <= SRAM[1])) throw new StubError(`the stub's RAM ${h(run)}-${h(end)} is outside SRAM`)
  if (load % 4 || load < SRAM[0] || load + n > SRAM[1]) throw new StubError(`the stub can't be loaded at ${h(load)}`)
  if (window && (load < window[0] || load + n > window[0] + window[1])) throw new StubError(`the stub does not fit the RAM the firmware offers at ${h(window[0])}`)
  if (load !== run && load < run + n && run < load + n) throw new StubError(`loading the stub at ${h(load)} overlaps its run address ${h(run)}`)
  return lay
}

// ---- serial stream over Web Serial (from flasher/link.js SerialStream, the parts the stub route needs)

export interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: { baudRate: number; bufferSize: number }): Promise<void>
  close(): Promise<void>
}

const lineMs = (bytes: number, baudRate?: number): number => Math.ceil((bytes * 10 * 1000) / (baudRate || 115200))
const SOFT_READ_ERRORS = new Set(['FramingError', 'ParityError', 'BreakError', 'BufferOverrunError'])
const GLITCH_BURST = 20, GLITCH_PAUSE = 20
const OUT_SETTLE = 150, OUT_WAIT_MAX = 3000

export class SerialStream {
  port: SerialPortLike
  buf = new Uint8Array(0)
  baud = 115200
  closed = false
  lost = false
  fault: CableError | null = null
  lineErrors = 0
  received = 0
  outUntil = 0
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  private pumping: Promise<void> = Promise.resolve()

  constructor(port: SerialPortLike) {
    this.port = port
  }

  static async open(port: SerialPortLike, baudRate = 115200): Promise<SerialStream> {
    try {
      await port.open({ baudRate, bufferSize: 65536 })
    } catch (e) {
      if ((e as { name?: string })?.name !== 'InvalidStateError') throw e
      try { await port.close() } catch { throw e }
      await port.open({ baudRate, bufferSize: 65536 })
    }
    const s = new SerialStream(port)
    s.baud = baudRate
    s.pumping = s.pump()
    return s
  }

  private async pump(): Promise<void> {
    let glitches = 0
    while (!this.closed && this.port.readable) {
      this.reader = this.port.readable.getReader()
      try {
        for (;;) {
          const { value, done } = await this.reader.read()
          if (done) break
          if (value.length) glitches = 0
          this.buf = concat(this.buf, value)
          this.received += value.length
        }
      } catch (e) {
        const soft = SOFT_READ_ERRORS.has((e as { name?: string })?.name || '')
        if (soft) { glitches++; this.lineErrors++ }
        if (!soft) break
      } finally {
        try { this.reader.releaseLock() } catch { /* released */ }
      }
      if (glitches > GLITCH_BURST) { await sleep(GLITCH_PAUSE); glitches = 0 }
    }
    if (!this.closed) this.lost = true
  }

  async write(data: Uint8Array): Promise<void> {
    if (this.fault) throw this.fault
    if (!this.port.writable) throw new DOMException('The device has been lost.', 'NetworkError')
    const w = this.port.writable.getWriter()
    this.outUntil = Math.max(Date.now(), this.outUntil) + lineMs(data.length, this.baud)
    try {
      const ms = 5000 + lineMs(data.length, this.baud)
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), ms) })
      const first = await Promise.race([w.write(data).then(() => 'ok' as const), late])
      clearTimeout(timer)
      if (first === 'late') {
        this.fault = new CableError('stalled', `the cable took no data for ${Math.round(ms / 1000)} s`)
        Promise.resolve(w.abort?.()).catch(() => undefined)
        throw this.fault
      }
    } finally {
      try { w.releaseLock() } catch { /* a writer the abort already let go */ }
    }
  }

  clear(): void { this.buf = new Uint8Array(0) }

  take(n: number): Uint8Array {
    const out = this.buf.slice(0, n)
    this.buf = this.buf.slice(n)
    return out
  }

  async close(): Promise<void> {
    this.closed = true
    const wait = Math.min(this.outUntil + OUT_SETTLE - Date.now(), OUT_WAIT_MAX)
    if (!this.fault && wait > 0) await sleep(wait)
    try { await this.reader?.cancel() } catch { /* gone */ }
    await Promise.race([this.pumping, sleep(2000)])
    try { await this.port.close() } catch { /* gone */ }
  }
}

// ---- the stub

type Progress = (done: number, total: number) => void

export class Stub {
  s: SerialStream | { buf: Uint8Array; write(data: Uint8Array): Promise<void>; clear(): void; take(n: number): Uint8Array; baud?: number; close?: () => Promise<void> | void; lost?: boolean; closed?: boolean; fault?: unknown }
  log: (line: string) => void
  retries: number
  retried = 0
  echo = false
  acksHigh = 0
  info: { version: number; maxPayload: number } | null = null
  size: Partial<Record<StubMemName, number>> = {}
  v6: { load: number; board: number; flags: number; run: number; image: number; bssEnd: number; stackLo: number; stackTop: number; stackUsed: number } | null = null
  sectorOp = false
  configured: StubBoardProfile | null = null
  noise: { bytes: number; ms: number } | null = null
  touched = false
  linkChecked = false
  resetSent = false
  romEntry: number | null = null
  flagPlan: unknown = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(stream: Stub['s'], { log = () => {}, retries = 6 }: { log?: (line: string) => void; retries?: number } = {}) {
    this.s = stream
    this.log = log
    this.retries = retries
  }

  // ---- link check before an install's first erase

  probeLen(): number {
    return this.sectorOp ? SECTOR + 10 : this.info?.maxPayload || CHUNK + 8
  }

  // One op 09 request of `count` sectors of memory m from sa, streamed: yields each record {crc, method, data}
  // (method 1 LZ4, 0 raw, 2 blank).
  async *sectors(m: StubMemory, sa: number, count: number, compress: boolean): AsyncGenerator<{ crc: number; method: number; data: Uint8Array }> {
    this.s.clear()
    const payload = concat(be32(m.base), memArgs(m), be32(sa), new Uint8Array([count, compress ? 1 : 0]))
    await this.s.write(concat(new Uint8Array([0x02, 0x09, 0, payload.length, sum8(payload), 0x03]), payload))
    for (let i = 0; i < count; i++) {
      const [status, r] = await this.readFrame(i === 0 ? 3000 : 1500)
      if (status !== OK) {
        if (status === BADOP || status === TOOLONG) throw new StubError(`stub op 0x09 refused: status 0x${status.toString(16)}`)
        throw new FrameError(`stub op 0x09: status 0x${status.toString(16)}`)
      }
      if (r.length < 7 || r.length !== 7 + ((r[5] << 8) | r[6])) throw new FrameError('sector record malformed')
      yield { crc: u32be(r, 0), method: r[4], data: r.subarray(7) }
    }
  }

  async linkBlocks(count: number): Promise<number> {
    let moved = 0
    for await (const { crc, method, data } of this.sectors(MEM.progmem, 0x1000, Math.min(count, 11), false)) {
      if (!unpack(crc, method, data)) throw new FrameError('a sector does not match the radio\'s CRC')
      moved += data.length + 13
    }
    return moved
  }

  // Before an install's first erase: full-size frames to the radio (op 0E with a flag no stub takes, refused with
  // BADOP once its checksum checked out: nothing is written) and streamed reads back, each checked by CRC.
  async checkLink(): Promise<void> {
    const t0 = Date.now(), n = this.probeLen()
    let moved = 0, rounds = 0, lost = 0
    const bad = async (why: string, damaged: boolean): Promise<void> => {
      this.retried++
      if (damaged || lost >= 1) {
        try { await this.drain(300) } catch { /* gone */ }
        const text = `the cable or USB link to the radio is unreliable (${why}, after ${moved >> 10} KB)`
        if (this.mayBeIncomplete()) throw new StubError(text)
        throw new CableError('unreliable', `${text}: nothing was erased or written`)
      }
      lost++
      this.log(`link check: ${why}, once more`)
      await this.drain(300)
    }
    while (!rounds || ((rounds < 2 || moved < 256 * 1024) && Date.now() - t0 < 5000)) {
      rounds++
      for (let i = 0; i < 4; i++) {
        const junk = new Uint8Array(n - 10)
        crypto.getRandomValues(junk)
        try {
          await this.request(0x0e, concat(new Uint8Array(4), new Uint8Array([0x80, 0]), new Uint8Array(4), junk), { retries: 0, timeout: 2000 })
          throw new StubError(`the loader took the link check's frame${this.mayBeIncomplete() ? '' : ': nothing was erased or written'}`)
        } catch (e) {
          const err = e as StubError
          if (err.status === BADOP) moved += n + 12
          else if (err.status !== undefined || !(err instanceof StubError) || err.message.startsWith('the loader took')) throw err
          else await bad(err.message.replace(/^.*\((.*)\)$/, '$1'), !err.message.includes('no or malformed reply header'))
        }
      }
      try {
        moved += await this.linkBlocks(8)
      } catch (e) {
        if (!(e instanceof FrameError)) throw e
        await bad(e.message, !e.message.includes('no or malformed'))
      }
    }
    this.log(`link check: ${moved >> 10} KB both ways in ${((Date.now() - t0) / 1000).toFixed(1)} s, every frame intact`)
  }

  async readExact(n: number, timeout: number): Promise<Uint8Array> {
    const until = Date.now() + timeout
    while (this.s.buf.length < n && Date.now() < until) await sleep(1)
    return this.s.take(Math.min(n, this.s.buf.length))
  }

  // ---- boot ROM

  // Resolves once the boot ROM greets the host (the radio was just switched on). signal stops it. repeat (ms, slow
  // cable mode): send the answer that often all along, so one is on its way when the greeting goes out.
  async waitForRom(timeout: number, { signal, repeat = 0, greeted = false, restartsUntil = Infinity }: { signal?: AbortSignal; repeat?: number; greeted?: boolean; restartsUntil?: number } = {}): Promise<{ answered: boolean }> {
    const until = Date.now() + timeout
    if (!greeted) this.s.clear()
    let sending: Promise<void> = Promise.resolve(), next = 0, heard = greeted && repeat ? Date.now() : 0, failed: unknown = null, tail: { n: number; at: number } | null = null
    let had = 0, bursts: Array<{ at: number; end: number; n: number }> = [], seen: number[] = []
    try {
      while (Date.now() < until) {
        if (signal?.aborted) throw new StubError('stopped')
        if (repeat && Date.now() >= next) {
          next = Date.now() + repeat
          sending = sending.then(() => this.s.write(new Uint8Array(ROM_REPLY))).catch((e) => { failed ||= e })
        }
        if (failed) throw failed
        const b = this.s.buf
        const now = Date.now()
        if (b.length > had) {
          const last = bursts[bursts.length - 1]
          if (last && now - last.end < BURST_GAP) { last.n += b.length - had; last.end = now } else bursts.push({ at: now, end: now, n: b.length - had })
          seen.push(...b.subarray(had))
        }
        had = b.length
        if (!heard && bursts.length && now - bursts[bursts.length - 1].end >= GROUP_QUIET) {
          const [one, two] = bursts
          if (bursts.length === 2 && one.n >= GARBLED_MIN && two.n >= GARBLED_MIN && two.at - one.at >= GARBLED_APART[0] && two.at - one.at <= GARBLED_APART[1]) {
            this.log(`two frames that are not the boot ROM's greeting: ${hexBytes(Uint8Array.from(seen.slice(0, 16)))}`)
            this.s.take(b.length)
            throw new StubError('the radio\'s boot ROM greeted, but the bytes came through the cable wrong: the cable reads the radio\'s line at the wrong rate or badly', 'rom-garbled')
          }
          bursts = []
          seen = []
        }
        const at = find(b, ROM_HELLO)
        if (at >= 0) {
          this.s.take(at + ROM_HELLO.length)
          if (!repeat) return { answered: false }
          heard = Date.now()
          continue
        }
        if (repeat && (find(b, ROM_NAK) >= 0 || (heard && !gaveUp(b) && Date.now() - heard >= ROM_REPEAT_AFTER))) {
          this.s.take(b.length)
          return { answered: true }
        }
        if (heard && gaveUp(b)) {
          this.log(`after the boot ROM greeting: ${hexBytes(b.subarray(0, 16))}`)
          this.s.take(b.length)
          if (greeted) {
            if (Date.now() >= restartsUntil) throw new StubError('the radio restarted every time before it took the loader', 'rom-restarts')
            heard = had = 0
            bursts = []
            seen = []
            continue
          }
          throw new StubError('the radio\'s boot ROM greeted, but none of the answers sent ahead reached it and it started the firmware: the radio does not receive what the cable sends', 'rom-deaf')
        }
        if (b.length >= 4 && signOffAt(b, b.length - 4)) {
          if (tail === null || tail.n !== b.length) tail = { n: b.length, at: Date.now() }
          else if (Date.now() - (tail as { n: number; at: number }).at >= SIGN_OFF_QUIET) {
            this.s.take(b.length)
            throw new StubError(repeat ? 'the radio started its firmware without taking the loader, even with the answer sent ahead' : 'the radio started its firmware: its boot ROM\'s greeting did not come through', 'rom-booted')
          }
        } else tail = null
        if (b.length > 64 && !tail) this.s.take(b.length - 3)
        had = this.s.buf.length
        await sleep(1)
      }
    } finally {
      await sending
    }
    throw new StubError('the radio\'s boot ROM did not answer')
  }

  // The boot ROM's acknowledgement of `sent`, within timeout. A cable that echoes (some USB-serial cables loop TX
  // back to RX) puts an exact copy of the frame first: it is dropped and the reading goes on.
  async romAck(sent: Uint8Array, timeout: number): Promise<{ ok: boolean; got: Uint8Array | null; late?: boolean; restarted?: boolean }> {
    const hello = find(sent, ROM_HELLO) < 0
    const until = Date.now() + timeout
    for (;;) {
      const b = this.s.buf
      const n = Math.min(b.length, sent.length)
      let echo = n > 0
      for (let k = 0; k < n && echo; k++) echo = b[k] === sent[k]
      if (echo && b.length >= sent.length && !romAcked(b, 0)) {
        this.s.take(sent.length)
        if (!this.echo) this.log('the cable echoes what the page sends; the echo is ignored')
        this.echo = true
        continue
      }
      const ends = (pat: number[]) => b.length >= 4 && pat.every((x, k) => b[b.length - 4 + k] === x)
      if (romAcked(b, b.length - 4) && !(echo && b.length < sent.length)) {
        if (b.length > 4) this.log(`before the boot ROM's acknowledgement: ${hexBytes(b.subarray(0, Math.min(16, b.length - 4)))}`)
        const ack = b.subarray(b.length - 4)
        if (!ROM_ACK.every((x, k) => ack[k] === x)) {
          if (!this.acksHigh) this.log(`the acknowledgement came as ${hexBytes(ack)}: the other side's UART runs fast; taken as the ack`)
          this.acksHigh++
        }
        this.s.take(b.length)
        return { ok: true, got: null }
      }
      const at = hello && !echo ? find(b, ROM_HELLO) : -1
      if (at >= 0) return { ok: false, restarted: true, got: this.s.take(at + ROM_HELLO.length) }
      if (!echo && gaveUp(b, sent)) return { ok: false, late: true, got: this.s.take(Math.min(16, b.length)) }
      if (!echo && ends(ROM_NAK)) return { ok: false, got: this.s.take(Math.min(16, b.length)) }
      if (Date.now() >= until) return { ok: false, got: this.s.take(Math.min(16, b.length)) }
      await sleep(1)
    }
  }

  romError(what: string, got: Uint8Array | null): StubError {
    const bytes = got?.length ? `received ${hexBytes(got)}` : 'nothing received'
    return new StubError(`${what} (${bytes}${this.echo ? '; the cable echoes' : ''}). The radio's boot ROM did not take the loader over the programming cable. `
      + 'Check that the plug is all the way in, try a cable with a CH340, CP210x or FTDI chip, or try the slow cable mode.')
  }

  romLate(got: Uint8Array): StubError {
    return new StubError(`the radio's boot ROM stopped waiting before the page's answer reached it (received ${hexBytes(got.subarray(0, 16))}). The cable or a USB hub carries it too slowly: try the slow cable mode`, 'rom-late')
  }

  romRestarted(got: Uint8Array): StubError {
    this.log(`the boot ROM greeted again during the load (received ${hexBytes(got.subarray(Math.max(0, got.length - 16)))}): the radio restarted`)
    return new StubError('the radio restarted while the loader was being sent', 'rom-restarted')
  }

  // Answer the ROM's greeting at once (it waits only about 48 ms), load the stub at `load` and start it.
  async loadThroughRom(image: Uint8Array, load: number, progress: Progress = () => {}, { answered = false }: { answered?: boolean } = {}): Promise<void> {
    univFits(image, load)
    const hello = new Uint8Array(ROM_REPLY)
    if (!answered) await this.s.write(hello)
    await sleep(50)
    let reply = this.s.take(this.s.buf.length)
    for (let quiet = 0, until = Date.now() + 1500; answered && quiet < 100 && Date.now() < until; quiet += 10) {
      await sleep(10)
      if (this.s.buf.length) {
        reply = concat(reply, this.s.take(this.s.buf.length))
        quiet = -10
      }
    }
    const again = find(reply, ROM_HELLO)
    if (again >= 0) {
      this.s.buf = concat(reply.subarray(again + ROM_HELLO.length), this.s.buf)
      throw this.romRestarted(reply.subarray(0, again + ROM_HELLO.length))
    }
    if (gaveUp(reply)) {
      this.log(`after the boot ROM greeting: ${hexBytes(reply.subarray(0, 16))}`)
      throw this.romLate(reply)
    }
    if (find(reply, hello) >= 0) {
      this.echo = true
      this.log('the cable echoes what the page sends; the echo is ignored')
    }
    if (reply.length) this.log(`after the boot ROM greeting: ${hexBytes(reply.subarray(0, 16))}`)
    const padded = new Uint8Array(Math.ceil(image.length / ROM_BLOCK) * ROM_BLOCK).fill(0xff)
    padded.set(image)
    const blocks = padded.length / ROM_BLOCK
    this.log(`boot ROM answered; loading the ${padded.length}-byte stub (${blocks} blocks)`)
    for (let i = 0; i < blocks; i++) {
      const payload = concat(be32(load + i * ROM_BLOCK), new Uint8Array([0, 0, 0, 0x40]), padded.subarray(i * ROM_BLOCK, (i + 1) * ROM_BLOCK))
      let ok = false, got: Uint8Array | null = null
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        this.s.clear()
        const frame = romCmd(0x18, payload)
        await this.s.write(frame)
        const r = await this.romAck(frame, 1000)
        ok = r.ok
        got = r.got
        if (!ok && r.restarted) throw this.romRestarted(got!)
        if (!ok && r.late) throw this.romLate(got!)
        if (!ok) this.log(`stub block ${i} not acknowledged (${got?.length ? `received ${hexBytes(got)}` : 'nothing received'}), sending it again`)
      }
      if (!ok) throw this.romError(`stub block ${i} was not acknowledged`, got)
      progress(i + 1, blocks)
    }
    this.s.clear()
    const go = romCmd(0x1b, be32(load))
    await this.s.write(go)
    const r = await this.romAck(go, 1000)
    if (r.restarted) throw this.romRestarted(r.got!)
    if (!r.ok) {
      this.log(`start command not acknowledged (${r.got?.length ? `received ${hexBytes(r.got)}` : 'nothing received'})`)
      throw this.romError('the start command was not acknowledged', r.got)
    }
    await this.helloWithin(3000, 'the stub was started but does not answer')
  }

  // ---- stub frames: 02 op len(2) chk 03 payload -> 02 status len(2) chk 03 payload

  async request(op: number, payload: Uint8Array = new Uint8Array(0), { retries = this.retries, timeout = 1000 }: { retries?: number; timeout?: number } = {}): Promise<Uint8Array> {
    const frame = concat(new Uint8Array([0x02, op, payload.length >> 8, payload.length & 0xff, sum8(payload), 0x03]), payload)
    let why = ''
    for (let attempt = 0; attempt <= retries; attempt++) {
      this.s.clear()
      await this.s.write(frame)
      const hdr = await this.readExact(6, timeout)
      if (hdr.length !== 6 || hdr[0] !== 0x02 || hdr[5] !== 0x03) why = 'no or malformed reply header'
      else {
        const n = (hdr[2] << 8) | hdr[3]
        const body = await this.readExact(n, 500 + n * 0.2)
        if (body.length !== n) why = `reply short (${body.length} of ${n} bytes)`
        else if (sum8(body) !== hdr[4]) why = 'reply checksum'
        else if (hdr[1] === OK) return body
        else if (hdr[1] === BADSUM) why = 'the radio saw a bad request checksum'
        else throw Object.assign(new StubError(`stub op 0x${op.toString(16)} refused: status 0x${hdr[1].toString(16)}`), { status: hdr[1] })
      }
      this.retried++
      if (attempt < retries) {
        this.log(`op 0x${op.toString(16)}: ${why}, again (${attempt + 1} of ${retries})`)
        await sleep(20)
      }
    }
    throw Object.assign(new StubError(`op 0x${op.toString(16)}: no clean reply after ${retries + 1} tries (${why})`), { transport: true })
  }

  async sendNoReply(op: number, payload: Uint8Array): Promise<void> {
    this.s.clear()
    const frame = concat(new Uint8Array([0x02, op, payload.length >> 8, payload.length & 0xff, sum8(payload), 0x03]), payload)
    await this.s.write(frame)
    await sleep(NOREPLY_DRAIN_MS + Math.ceil((frame.length * 10 * 1000) / (this.s.baud || 115200)))
  }

  async hello({ retries = 0 }: { retries?: number } = {}): Promise<{ version: number; maxPayload: number }> {
    const r = await this.request(0x01, new Uint8Array(0), { retries })
    if (String.fromCharCode(...r.subarray(0, 6)) !== 'C7STUB') throw new StubError('unexpected hello')
    const info = { version: r[6], maxPayload: (r[7] << 8) | r[8] }
    this.info = info
    this.sectorOp = r[6] >= WRITE_VERSION
    const g = (o: number) => ((r[o] << 24) | (r[o + 1] << 16) | (r[o + 2] << 8) | r[o + 3]) >>> 0
    this.v6 = r.length >= 43 && r[6] >= 6 ? { load: g(9), board: r[17], flags: r[18], run: g(19), image: g(23), bssEnd: g(27),
      stackLo: g(31), stackTop: g(35), stackUsed: g(39) } : null
    return info
  }

  // Send the board's profile to the universal stub (CONFIG, op 0x0D: clock, power latch and key pins, LEDs, board id,
  // flags, the UART this request came in on) and check the echo in the next HELLO.
  async configure(profile: StubBoardData | StubBoardProfile, led: { red: number; green: number } = profile.led): Promise<void> {
    if (profile && 'rom_entry' in profile) this.romEntry = profile.rom_entry ?? null
    if (!this.v6) return
    if (this.v6.board && this.v6.board === profile.id && this.v6.flags === (profile.nand ? 1 : 0)) {
      this.configured = profile
      return
    }
    let hz = await this.timerHz(300)
    if (!(hz > 1e6 && hz < 4e8)) throw new StubError('the radio\'s timer rate can\'t be right: not configuring the loader')
    hz = Math.round(hz / 1e6) * 1e6
    await this.request(0x0d, concat(be32(hz), be32(hz), new Uint8Array([profile.latch, profile.key, led.red, led.green, profile.id, profile.nand ? 1 : 0, 3, 0])))
    await this.hello({ retries: this.retries })
    if (!this.v6 || this.v6.board !== profile.id || this.v6.flags !== (profile.nand ? 1 : 0)) throw new StubError('the loader did not take the radio\'s configuration: nothing was written')
    this.configured = profile
    this.log(`loader configured (board ${profile.id}, clock ${(hz / 1e6).toFixed(1)} MHz)`)
  }

  async helloWithin(ms: number, message: string): Promise<{ version: number; maxPayload: number }> {
    const until = Date.now() + ms
    for (;;) {
      try {
        const i = await this.hello()
        this.log(`stub v${i.version} running (max payload ${i.maxPayload})`)
        return i
      } catch (e) {
        if (Date.now() > until) throw new StubError(message)
      }
    }
  }

  // A stub left running by an earlier run (the radio still in loader mode)
  async attach(): Promise<boolean> {
    await this.drain(300)
    try {
      await this.hello()
      return true
    } catch {
      return false
    }
  }

  async drain(quiet = 400, limit = limits.drain): Promise<boolean> {
    const t0 = Date.now()
    let bytes = 0
    for (;;) {
      this.s.clear()
      await sleep(quiet)
      if (!this.s.buf.length) return true
      bytes += this.s.buf.length
      const ms = Date.now() - t0
      if (ms >= limit) {
        this.noise = { bytes, ms }
        this.log(`the line never went quiet: ${bytes} bytes in ${(ms / 1000).toFixed(1)} s that nothing asked for`)
        return false
      }
    }
  }

  peek(addr: number, n: number): Promise<Uint8Array> { return this.request(0x02, concat(be32(addr), be16(n))) }
  poke(addr: number, data: Uint8Array): Promise<Uint8Array> { return this.request(0x03, concat(be32(addr), data)) }

  async spi(mem: StubMemory, tx: Uint8Array, rxLen: number, opts: { retries?: number; timeout?: number } = {}): Promise<Uint8Array> {
    const r = await this.request(0x05, concat(be32(mem.base), memArgs(mem), be16(tx.length), be16(rxLen), tx), opts)
    if (r.length !== rxLen) throw new StubError(`SPI reply is ${r.length} bytes, wanted ${rxLen}`)
    return r
  }

  async checkId(mem: StubMemName): Promise<string> {
    const m = MEM[mem]
    const id = await this.spi(m, new Uint8Array([0x9f]), 3)
    const hexId = [...id].map((b) => b.toString(16).padStart(2, '0')).join('')
    if (/^(ff)+$|^(00)+$/.test(hexId)) throw new StubError(`the ${m.name} chip does not answer (${hexId})`)
    return hexId
  }

  // [{crc, blank}] for `count` sectors from addr, computed by the radio: no flash data crosses the cable
  async sums(mem: StubMemName, addr: number, count: number): Promise<Array<{ crc: number; blank: boolean }>> {
    const m = MEM[mem]
    const r = await this.request(0x07, concat(be32(m.base), memArgs(m), be32(addr), be16(count)), { timeout: 1000 + count * 150 })
    if (r.length !== count * 5) throw new StubError(`sector sums reply is ${r.length} bytes, wanted ${count * 5}`)
    return Array.from({ length: count }, (_, i) => ({ crc: u32be(r, i * 5), blank: r[i * 5 + 4] === 1 }))
  }

  // Sector addresses in [start, start + data.length) where the flash differs from data, by CRC.
  async verify(mem: StubMemName, data: Uint8Array, start = 0, progress: Progress = () => {}): Promise<number[]> {
    if (start % SECTOR || data.length % SECTOR) throw new StubError('verify needs whole 4 KB sectors')
    const bad: number[] = []
    const end = start + data.length
    for (let w = start; w < end; w += WINDOW * SECTOR) {
      const count = Math.min(WINDOW, (end - w) / SECTOR)
      const sums = await this.sums(mem, w, count)
      sums.forEach((sum, i) => {
        const off = w + i * SECTOR - start
        if (crc32(data.subarray(off, off + SECTOR)) !== sum.crc) bad.push(w + i * SECTOR)
      })
      progress(Math.min(w + WINDOW * SECTOR, end) - start, data.length)
    }
    return bad
  }

  async readFrame(timeout: number): Promise<[number, Uint8Array]> {
    const hdr = await this.readExact(6, timeout)
    if (hdr.length !== 6 || hdr[0] !== 0x02 || hdr[5] !== 0x03) throw new FrameError('no or malformed frame header')
    const n = (hdr[2] << 8) | hdr[3]
    const body = await this.readExact(n, 500 + n * 0.2)
    if (body.length !== n) throw new FrameError(`frame short (${body.length} of ${n} bytes)`)
    if (sum8(body) !== hdr[4]) throw new FrameError('frame checksum')
    return [hdr[1], body]
  }

  // Read [start, end) of a memory. The radio sends each sector blank (a flag), LZ4-compressed or raw with its CRC-32;
  // a sector that doesn't match is asked for again, uncompressed from the second try, and every sector is checked
  // against the radio's own CRCs (op 07) at the end.
  async dump(mem: StubMemName, start: number, end: number, { progress = () => {}, onRetry = () => {}, signal, compress = true }: { progress?: (done: number, total: number, stats: { blank: number; packed: number; wire: number }) => void; onRetry?: (fails: number, retries: number, addr: number) => void; signal?: AbortSignal; compress?: boolean } = {}): Promise<Uint8Array> {
    const m = MEM[mem]
    const size = this.size[mem] || m.size
    if (!(start >= 0 && start < end && end <= size)) throw new StubError(`${m.name} range must lie within 0..0x${size.toString(16)}`)
    await this.checkId(mem)
    const lo = Math.floor(start / SECTOR) * SECTOR, hi = Math.ceil(end / SECTOR) * SECTOR
    const full = new Uint8Array(hi - lo)
    const stats = { blank: 0, packed: 0, wire: 0 }
    await this.readSectors(m, full, lo, lo, hi, { compress, signal, stats, progress: (sa: number) => progress(Math.min(sa, end) - start, end - start, stats), onRetry })
    for (let pass = 0; ; pass++) {
      const bad = await this.verify(mem, full, lo)
      if (!bad.length) break
      if (pass >= this.retries) throw new StubError(`0x${bad[0].toString(16)}: the read does not match the radio's checksum after ${pass + 1} tries`)
      this.log(`${bad.length} sector(s) read wrong (first 0x${bad[0].toString(16)}), reading them again`)
      this.retried += bad.length
      for (const sa of bad) await this.readSectors(m, full, lo, sa, sa + SECTOR, { compress: false, signal, stats, onRetry })
    }
    return start === lo && end === hi ? full : full.slice(start - lo, end - lo)
  }

  private async readSectors(m: StubMemory, full: Uint8Array, base: number, from: number, to: number, { compress, signal, stats, progress = () => {}, onRetry = () => {} }: { compress: boolean; signal?: AbortSignal; stats: { blank: number; packed: number; wire: number }; progress?: (sa: number) => void; onRetry?: (fails: number, retries: number, addr: number) => void }): Promise<void> {
    let sa = from, fails = 0, want = compress
    while (sa < to) {
      if (signal?.aborted) throw new StubError('stopped')
      const count = Math.min(PACK, (to - sa) / SECTOR)
      try {
        for await (const { crc, method, data } of this.sectors(m, sa, count, want)) {
          const sec = unpack(crc, method, data)
          if (!sec) throw new FrameError(`0x${sa.toString(16)}: sector does not match the radio's CRC`)
          stats.blank += method === 2 ? 1 : 0
          stats.packed += method === 1 ? 1 : 0
          stats.wire += data.length
          full.set(sec, sa - base)
          sa += SECTOR
          fails = 0
          want = compress
          progress(sa)
        }
      } catch (e) {
        if (!(e instanceof FrameError)) throw e
        fails++
        this.retried++
        if (fails > this.retries) throw new StubError(`0x${sa.toString(16)}: no clean read after ${fails} tries (${e.message})`)
        this.log(`0x${sa.toString(16)}: ${e.message}, resuming here (${fails} of ${this.retries})`)
        if (fails >= 2) onRetry(fails, this.retries, sa)
        await this.drain()
        want = compress && fails < 2
      }
    }
  }

  // ---- writes (generic SPI flash ops: write enable 06, status 05, sector erase 20, page program 02)

  async status(mem: StubMemName): Promise<number> {
    return (await this.spi(MEM[mem], new Uint8Array([0x05]), 1))[0]
  }

  async waitReady(mem: StubMemName, what: string, timeout: number): Promise<number> {
    const until = Date.now() + timeout
    for (;;) {
      const st = await this.status(mem)
      if (!(st & 1)) return st
      if (Date.now() > until) throw new StubError(`${what}: flash still busy after ${timeout / 1000} s`)
    }
  }

  async writeCmd(mem: StubMemName, tx: Uint8Array, what: string, timeout: number): Promise<void> {
    await this.spi(MEM[mem], new Uint8Array([0x06]), 0)
    const st = await this.status(mem)
    if (!(st & 2)) throw new StubError(`${what}: write enable did not stick (status 0x${st.toString(16)}): chip write-protected?`)
    await this.spi(MEM[mem], tx, 0)
    await this.waitReady(mem, what, timeout)
  }

  // The application's start sector (writeProgram erased it first): all but its first page, checked by CRC, then the
  // first page alone (page program 0x02, no erase). A stop before that last page leaves the first page blank, which
  // committed() reads as not committed, and a body that went in wrong never gets the first page over it.
  async writeStartSector(addr: number, data: Uint8Array): Promise<number> {
    const rest = data.slice()
    rest.fill(0xff, 0, PAGE)
    const body = (await this.writeSector(addr, rest)) ?? (await this.sums('progmem', addr, 1))[0].crc
    if (body !== crc32(rest)) return body
    const head = data.subarray(0, PAGE)
    if (!isBlank(head)) {
      await this.writeCmd('progmem', concat(new Uint8Array([0x02, (addr >> 16) & 0xff, (addr >> 8) & 0xff, addr & 0xff]), head), `program 0x${addr.toString(16)}`, 1000)
    }
    return (await this.sums('progmem', addr, 1))[0].crc
  }

  // Erase the program flash sector at addr and program data into it. A protocol 7 stub does all of it in one request
  // (op 0x0E) and answers with the CRC-32 it reads back; an older one takes write enable, status, command and busy
  // polls as separate SPI requests.
  async writeSector(addr: number, data: Uint8Array): Promise<number | null> {
    if (this.sectorOp) {
      const m = MEM.progmem
      const payload = concat(be32(m.base), memArgs(m), be32(addr), isBlank(data) ? new Uint8Array(0) : data)
      let r: Uint8Array
      try {
        r = await this.request(0x0e, payload, { timeout: 4000 + Math.ceil((payload.length * 10 * 1000) / (this.s.baud || 115200)) })
      } catch (e) {
        const err = e as StubError
        if (err.status === NOWEL) throw new StubError(`write 0x${addr.toString(16)}: write enable did not stick: chip write-protected?`)
        if (err.status === SPITIMEOUT) throw new StubError(`write 0x${addr.toString(16)}: the flash stayed busy past its erase or program time`)
        throw e
      }
      if (r.length !== 4) throw new StubError(`write 0x${addr.toString(16)}: reply is ${r.length} bytes, wanted 4`)
      return u32be(r, 0)
    }
    const a3 = (a: number) => new Uint8Array([(a >> 16) & 0xff, (a >> 8) & 0xff, a & 0xff])
    await this.writeCmd('progmem', concat(new Uint8Array([0x20]), a3(addr)), `erase 0x${addr.toString(16)}`, 3000)
    for (let p = 0; p < SECTOR; p += PAGE) {
      const page = data.subarray(p, p + PAGE)
      if (!isBlank(page)) await this.writeCmd('progmem', concat(new Uint8Array([0x02]), a3(addr + p), page), `program 0x${(addr + p).toString(16)}`, 1000)
    }
    return null
  }

  // Erase-and-program one 4 KB sector of the data flash (the calibration page) with generic SPI commands, then check
  // its CRC by the radio's sums. Only used for the calibration page 0x20000..0x22000; callers restrict the range.
  async writeDataSector(addr: number, data: Uint8Array): Promise<void> {
    if (data.length !== SECTOR) throw new StubError('writes are whole 4 KB sectors')
    const a3 = (a: number) => new Uint8Array([(a >> 16) & 0xff, (a >> 8) & 0xff, a & 0xff])
    await this.writeCmd('data', concat(new Uint8Array([0x20]), a3(addr)), `erase data 0x${addr.toString(16)}`, 3000)
    for (let p = 0; p < SECTOR; p += PAGE) {
      const page = data.subarray(p, p + PAGE)
      if (!isBlank(page)) await this.writeCmd('data', concat(new Uint8Array([0x02]), a3(addr + p), page), `program data 0x${(addr + p).toString(16)}`, 1000)
    }
  }

  // Program `data` (whole sectors) into the program flash at `start`, which must lie in the application area
  // [appStart, appEnd). Only sectors whose CRC differs are written; each is read back by CRC at once and written
  // again (up to 3 times) when it doesn't match, the first sector of the application last, so the radio only has a
  // start address when everything else is in place. A final CRC pass over the whole range ends it.
  // romFlag: async () => the flag sector at 0 as it must be (romFlagSector, or a restore's own). It goes in while the
  // start sector is blank, which comes back last, so committed() covers both.
  // onSector(addr, state): "todo" | "same" | "writing" | "retry" | "written"
  async writeProgram(data: Uint8Array, start: number, { appStart, appEnd, onSector = () => {}, signal, romFlag = null }: { appStart: number; appEnd: number; onSector?: (addr: number, state: string) => void; signal?: AbortSignal; romFlag?: (() => Promise<Uint8Array | null>) | null }): Promise<{ written: number; same: number }> {
    if (start % SECTOR || data.length % SECTOR || !data.length) throw refusal('writes are whole 4 KB sectors')
    if (start < appStart || start + data.length > appEnd) throw refusal(`refusing to write outside the application area 0x${appStart.toString(16)}..0x${appEnd.toString(16)}`)
    await this.readState(appStart)
    if (this.v6 && !this.configured) throw refusal('the loader\'s radio configuration is not confirmed: refusing to write')
    await this.checkId('progmem')
    const todo = await this.verify('progmem', data, start)
    let flag: Uint8Array | null = romFlag ? await romFlag() : null
    if (flag && !(await this.verify('progmem', flag, 0)).length) flag = null
    const startHere = appStart >= start && appStart < start + data.length
    if ((todo.length || flag) && startHere && !todo.includes(appStart)) todo.unshift(appStart)
    if (romFlag) onSector(0, flag ? 'todo' : 'same')
    for (let a = start; a < start + data.length; a += SECTOR) onSector(a, todo.includes(a) ? 'todo' : 'same')
    const order = todo.filter((a) => a !== appStart).concat(todo.includes(appStart) ? [appStart] : flag ? [0] : [])
    if (order.length && !this.linkChecked) {
      await this.checkLink()
      this.linkChecked = true
    }
    const blank = !todo.includes(appStart) || (await this.sums('progmem', appStart, 1))[0].blank
    if (order.length) this.touched = true
    if (!blank) await this.writeSector(appStart, new Uint8Array(SECTOR).fill(0xff))
    for (const a of order) {
      if (signal?.aborted) throw new StubError('stopped')
      if ((a === appStart || a === 0) && flag) {
        onSector(0, 'writing')
        await this.writeRomFlag(null, { sector: flag })
        onSector(0, 'written')
        if (a === 0) continue
      }
      const sec = data.subarray(a - start, a - start + SECTOR)
      for (let attempt = 1; ; attempt++) {
        onSector(a, attempt === 1 ? 'writing' : 'retry')
        const crc = a === appStart ? await this.writeStartSector(a, sec) : ((await this.writeSector(a, sec)) ?? (await this.sums('progmem', a, 1))[0].crc)
        if (crc === crc32(sec)) break
        this.log(`0x${a.toString(16)}: read back differs, writing it again (${attempt} of 3)`)
        if (attempt === 3) throw new StubError(`0x${a.toString(16)}: the sector reads back wrong after 3 writes`)
      }
      onSector(a, 'written')
    }
    const bad = todo.length ? await this.verify('progmem', data, start) : []
    if (bad.length) throw new StubError(`verify after write: sectors differ at ${bad.map((x) => '0x' + x.toString(16)).join(', ')}`)
    this.flagPlan = null
    if (order.length) this.touched = false
    return { written: todo.length + (flag ? 1 : 0), same: data.length / SECTOR - todo.length }
  }

  mayBeIncomplete(): boolean {
    return this.touched
  }

  async readState(appStart: number): Promise<void> {
    this.touched = !(await this.committed(appStart))
  }

  // The application's first page holds something: an install that stopped part way leaves it blank, and so does a
  // radio whose application was erased. On a board the boot ROM starts directly (romEntry) sector 0 must hold a flag
  // naming some entry: the original firmware's counts too (a radio never installed, or restored).
  async committed(appStart: number): Promise<boolean> {
    if (isBlank(await this.spi(MEM.progmem, new Uint8Array([0x03, (appStart >> 16) & 0xff, (appStart >> 8) & 0xff, appStart & 0xff]), PAGE))) return false
    if (this.romEntry === null) return true
    const head = await this.spi(MEM.progmem, new Uint8Array([0x03, 0, 0, 0]), 8)
    return hasRomFlag(head) && u32le(head, 4) !== 0xffffffff
  }

  // Leave the loader into the radio's firmware, only once the flash shows the application's start sector in place
  // (committed). A radio whose state can't be read is not restarted either: the read's error stands (fails closed).
  async restartFirmware(appStart: number): Promise<void> {
    this.resetSent = false
    if (!(await this.committed(appStart))) this.touched = true
    if (this.mayBeIncomplete()) throw refusal('the radio has no complete firmware: an install stopped part way, so the radio was not restarted')
    this.resetSent = true
    await this.resetChip()
  }

  // The boot ROM's flag sector at program flash 0, on a board the boot ROM starts directly: made to name entry, or,
  // with sector, made that sector (a restore: the backup's own flag sector, which must start with the flag).
  async writeRomFlag(entry: number | null, { sector = null }: { sector?: Uint8Array | null } = {}): Promise<boolean> {
    if (sector ? sector.length !== SECTOR || !hasRomFlag(sector) : !Number.isInteger(entry)) throw new StubError('not a boot ROM flag sector')
    if (this.v6 && !this.configured) throw new StubError('the loader\'s radio configuration is not confirmed: refusing to write')
    const want = sector || romFlagSector(await this.dump('progmem', 0, SECTOR), entry as number)
    if (!(await this.verify('progmem', want, 0)).length) return false
    for (let attempt = 1; ; attempt++) {
      const crc = (await this.writeSector(0, want)) ?? (await this.sums('progmem', 0, 1))[0].crc
      if (crc === crc32(want)) break
      this.log(`0x0: read back differs, writing it again (${attempt} of 3)`)
      if (attempt === 3) throw new StubError('0x0: the boot ROM flag sector reads back wrong after 3 writes')
    }
    if ((await this.verify('progmem', want, 0)).length) throw new StubError('verify after write: the boot ROM flag sector differs')
    this.log(`boot ROM flag at 0 now names 0x${u32le(want, 4).toString(16)}`)
    return true
  }

  // Tick rate of timer 2 (it counts down), measured against this computer's clock
  async timerHz(span = 400): Promise<number> {
    const t0 = performance.now()
    const v0 = u32le(await this.peek(0x14000018, 4), 0)
    await sleep(span)
    const t1 = performance.now()
    const v1 = u32le(await this.peek(0x14000018, 4), 0)
    return (((v0 - v1) >>> 0) / (t1 - t0)) * 1000
  }

  // Status blink: slow while waiting (500 ms phases), fast while data moves (125 ms). Both LEDs full on make yellow.
  async setupLed(red: number, green: number): Promise<void> {
    let hz = await this.timerHz()
    if (!(hz > 1e6 && hz < 4e8)) hz = 24e6
    const ledPerMs = Math.round(hz / 1000)
    await this.request(0x08, concat(new Uint8Array([red & 0xff, green & 0xff, 3]), be32(Math.round(hz * 0.5)),
      be32(Math.round(hz * 0.125)), be32(ledPerMs)))
  }

  // Soft-reset the SoC: XIP quad off and the reset divider, then SYS_SOFT_RSTN = 0. The boot ROM runs again and
  // starts the firmware from the flag sector. The watchdog goes off first, and the restart-cause mark goes first.
  async resetChip(): Promise<void> {
    await this.poke(0x18007ef4, le32(0x54464f53))
    await this.poke(0x14010000, le32(0x5ada7200))
    await this.poke(0x14010010, le32(0))
    await this.poke(0x14010000, le32(0))
    await this.poke(0x1100005c, le32(0))
    await this.poke(0x11000030, le32(4))
    await this.sendNoReply(0x03, concat(be32(0x11000000), le32(0)))
  }

  async reconnect(): Promise<void> {
    await sleep(300)
    const end = Date.now() + RECONNECT_MS
    let pause = 300
    for (;;) {
      try {
        await this.drain(300)
        await this.hello({ retries: 1 })
        if (this.configured && this.v6 && this.v6.board !== this.configured.id) throw new StubError('the loader on this port serves another radio')
        return
      } catch (e) {
        if (Date.now() + pause > end) throw e
        await sleep(pause)
        pause = Math.min(pause * 2, 2000)
      }
    }
  }
}

// The sector's 4096 bytes if they match the radio's CRC-32, else null
export function unpack(crc: number, method: number, data: Uint8Array): Uint8Array | null {
  let sec: Uint8Array
  try {
    sec = method === 2 ? new Uint8Array(SECTOR).fill(0xff) : method === 1 ? decodeBlock(data, SECTOR) : data
  } catch {
    return null
  }
  return sec.length === SECTOR && crc32(sec) === crc ? sec : null
}

// u16 big-endian helper for the request payloads above
export { u16be }