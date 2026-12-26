// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// LD-6100 Web Serial CPS transport. Uses the RadioFoundry debug-link VERSION probe and the
// open-firmware CPS R/X protocol; all writes are constrained to the channel editor allowlist below.

import type { CodeplugDocument } from './codeplug.ts'
import { decodeCodeplug, encodeCodeplug } from './codeplug.ts'
import { AREA1, AREA1_SIZE, AREA2, C_HEADER, HEADER, IDDB_END, iddbExtent, iddbImageOf, readHeader, readIddb, writeIddb } from './iddb.ts'
import type { IddbHeader, IddbRecord, IddbWriteResult } from './iddb.ts'
import { KV_ADDR, KV_SIZE, areaForWrite } from './kv.ts'
import { BOOT_TEXT, GENERAL, readGeneral } from './tables.ts'
import { BLOCK, FastError, FastLink, REASON } from './fastlink.ts'
import type { FastSum } from './fastlink.ts'
import { crc32 } from '../flasher/bytes.ts'
import { summarizeWrite } from './diff.ts'
import type { WritePreview } from './diff.ts'

// Identity bytes that belong to the radio itself: radio name + DMR ID in the general settings block, and the two
// boot text lines. keepIdentity copies them from the connected radio's baseline into the image being written.
const IDENTITY_FIELDS = [
  ['radioName', GENERAL, GENERAL + 8], ['dmrId', GENERAL + 8, GENERAL + 12],
  ['bootLine1', BOOT_TEXT, BOOT_TEXT + 16], ['bootLine2', BOOT_TEXT + 16, BOOT_TEXT + 32],
] as const
export const IDENTITY_RANGES: ReadonlyArray<readonly [number, number]> = IDENTITY_FIELDS.map(([, start, end]) => [start, end])

const EEPROM_BASE = 0x910000
const READ_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00080, 0x06060], [0x07500, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60],
]
// Never writes the VFO overlay, calibration, or whole data flash. General settings (0xE0..0x108: callsign, DMR ID,
// hang times), boot text (0x7540..0x755F) and the codeplug settings area (0xE000-0xEFFF, RFKV, only when edited;
// merged against a fresh read of the radio's area first) are written; the ID database has its own allowlist and flow
// (writeIddb).
const WRITE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00080, 0x0604b], [0x07500, 0x07524], [0x07538, 0x07590], [0x07600, 0x0b000],
  [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60],
]
// The ID database areas in the 0x910000-based image: area 1 (header + first records) and area 2 to openfw_end
const IDDB_WRITE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [AREA1, AREA1 + AREA1_SIZE], [AREA2, IDDB_END],
]
const SECTOR_SIZE = 0x1000
const REQUEST_TIMEOUT_MS = 6000
const READ_CHUNK = 4096
const WRITE_CHUNK = 1024

type SerialReader = ReadableStreamDefaultReader<Uint8Array>
type SerialWriter = WritableStreamDefaultWriter<Uint8Array>
export type CpsSerialPort = {
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  open(options: { baudRate: number; bufferSize: number }): Promise<void>
  close(): Promise<void>
  getInfo(): { usbVendorId?: number; usbProductId?: number }
}
type WebSerialApi = { requestPort(options?: { filters?: Array<{ usbVendorId: number }> }): Promise<CpsSerialPort> }
export type RadioProbe = { board: string; features: string; git: string; uid: string }

const serialApi = () => (navigator as Navigator & { serial?: WebSerialApi }).serial
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.length }
  return out
}
const u16le = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8)
const u16be = (bytes: Uint8Array, offset: number) => bytes[offset] << 8 | bytes[offset + 1]
const be32 = (value: number) => Uint8Array.of(value >>> 24, value >>> 16 & 0xff, value >>> 8 & 0xff, value & 0xff)
const le32 = (value: number) => Uint8Array.of(value & 0xff, value >>> 8 & 0xff, value >>> 16 & 0xff, value >>> 24 & 0xff)

function crc16(bytes: Uint8Array): number {
  let crc = 0xffff
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? (crc << 1 ^ 0x1021) & 0xffff : crc << 1 & 0xffff
  }
  return crc
}

function debugFrame(command: number, sequence: number, payload = new Uint8Array()): Uint8Array {
  const body = join(Uint8Array.of(command, sequence, payload.length & 0xff, payload.length >>> 8), payload)
  const crc = crc16(body)
  return join(Uint8Array.of(0xa5, 0x5a), body, Uint8Array.of(crc & 0xff, crc >>> 8))
}

function findDebugFrame(buffer: Uint8Array, command: number, sequence: number) {
  for (let start = 0; start + 8 <= buffer.length; start++) {
    if (buffer[start] !== 0xa5 || buffer[start + 1] !== 0x5a) continue
    const length = u16le(buffer, start + 4)
    const end = start + 8 + length
    if (end > buffer.length) continue
    if (buffer[start + 2] !== (command | 0x80) && buffer[start + 2] !== 0xff) continue
    const body = buffer.subarray(start + 2, start + 6 + length)
    if (u16le(buffer, start + 6 + length) !== crc16(body)) throw new Error('debug-link frame CRC check failed.')
    return buffer.slice(start + 6, start + 6 + length)
  }
  return null
}

function concatBuffer(a: Uint8Array, b: Uint8Array) { return join(a, b) }

function blockGroups(ranges: ReadonlyArray<readonly [number, number]>, imageSize: number) {
  const starts = new Set<number>()
  for (const [start, end] of ranges) {
    const from = Math.max(0, Math.floor(start / BLOCK) * BLOCK)
    const to = Math.min(imageSize, end)
    for (let addr = from; addr < to; addr += BLOCK) starts.add(addr)
  }
  const sorted = [...starts].sort((a, b) => a - b)
  const groups: Array<{ addr: number; count: number; bytes: number }> = []
  for (const addr of sorted) {
    const last = groups[groups.length - 1]
    if (last && last.addr + last.count * BLOCK === addr) last.count++
    else groups.push({ addr, count: 1, bytes: 0 })
  }
  for (const group of groups) {
    let bytes = 0
    for (let k = 0; k < group.count; k++) bytes += Math.min(BLOCK, imageSize - (group.addr + k * BLOCK))
    group.bytes = bytes
  }
  return groups
}

export class Ld6100CpsSession {
  private port: CpsSerialPort
  private reader: SerialReader
  private writer: SerialWriter
  private buffer = new Uint8Array()
  private pumping = false
  private sequence = 0x40
  private closed = false
  private baseline: Uint8Array | null = null
  private iddbBaseline: Uint8Array | null = null
  private radioUid = ''
  private features = ''
  private fast: FastLink | null = null
  private fastProbed = false
  private lastTransport: 'CPS_FAST' | 'CPS' = 'CPS'
  get transport(): 'CPS_FAST' | 'CPS' { return this.lastTransport }
  private constructor(port: CpsSerialPort, reader: SerialReader, writer: SerialWriter) {
    this.port = port; this.reader = reader; this.writer = writer
  }

  static async connect(portOverride?: CpsSerialPort): Promise<{ session: Ld6100CpsSession; radio: RadioProbe }> {
    const api = serialApi()
    if (!portOverride && !api) throw new Error('Web Serial is not available in this browser. Use desktop Chrome or Edge over HTTPS or localhost.')
    const port = portOverride ?? await api!.requestPort({ filters: [{ usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }, { usbVendorId: 0x10c4 }, { usbVendorId: 0x067b }, { usbVendorId: 0x1fc9 }] })
    await port.open({ baudRate: 115200, bufferSize: 65536 })
    if (!port.readable || !port.writable) {
      await port.close().catch(() => undefined)
      throw new Error('The selected serial port has no readable/writable streams.')
    }
    const session = new Ld6100CpsSession(port, port.readable.getReader(), port.writable.getWriter())
    session.startPump()
    try {
      const radio = await session.identify()
      const boardName = radio.board.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (boardName !== 'ld6100' && boardName !== 'lintonld6100') throw new Error(`Detected device board is ${radio.board || 'unknown'}, not LD-6100; nothing was read or written.`)
      if (!radio.features.split(',').includes('DEBUGLINK')) throw new Error('The device did not report the DEBUGLINK feature.')
      session.radioUid = radio.uid
      session.features = radio.features
      return { session, radio }
    } catch (error) {
      await session.close()
      throw error
    }
  }

  private startPump() {
    if (this.pumping) return
    this.pumping = true
    void (async () => {
      try {
        while (!this.closed) {
          const { value, done } = await this.reader.read()
          if (done) break
          if (value?.length) this.buffer = concatBuffer(this.buffer, value)
        }
      } catch (error) {
        if (!this.closed) this.buffer = concatBuffer(this.buffer, new TextEncoder().encode(`\nSERIAL_ERROR:${error instanceof Error ? error.message : String(error)}`))
      } finally { this.pumping = false }
    })()
  }

  private async waitFor<T>(parse: (buffer: Uint8Array) => T | null, timeout = REQUEST_TIMEOUT_MS): Promise<T> {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (this.closed) throw new Error('Serial session is closed.')
      const result = parse(this.buffer)
      if (result !== null) return result
      const text = new TextDecoder().decode(this.buffer)
      const error = /SERIAL_ERROR:([^\n]+)/.exec(text)
      if (error) throw new Error(`Serial read failed: ${error[1]}`)
      await pause(2)
    }
    throw new Error('The radio did not respond. Make sure it runs RadioFoundry firmware, is on its main screen, and the serial port is not in use by another program.')
  }

  private async requestDebug(command: number, payload = new Uint8Array()): Promise<Uint8Array> {
    this.buffer = new Uint8Array()
    this.sequence = (this.sequence + 1) & 0xff
    const sequence = this.sequence
    await this.writer.write(debugFrame(command, sequence, payload))
    const response = await this.waitFor((buffer) => findDebugFrame(buffer, command, sequence))
    if (!response.length || response[0] !== 0) {
      const status = response.length ? response[0] : -1
      const reason = status === 1 ? 'unknown command' : status === 2 ? 'bad argument' : status === 3 ? 'busy'
        : status === 4 ? 'unavailable' : status === 7 ? 'refused' : 'no reply'
      throw new Error(`debug-link command 0x${command.toString(16)} was rejected (${reason}, status ${status}).`)
    }
    return response.subarray(1)
  }

  private async identify(): Promise<RadioProbe> {
    const reply = await this.requestDebug(0x02)
    const values: Record<string, string> = {}
    for (const line of new TextDecoder().decode(reply).split('\n')) {
      const split = line.indexOf('=')
      if (split > 0) values[line.slice(0, split).trim()] = line.slice(split + 1).trim()
    }
    if (!values.board) throw new Error('RadioFoundry VERSION response has no device board.')
    const chip = await this.requestDebug(0x0b)
    if (chip.length < 18) throw new Error('INFO_CHIP response is incomplete; cannot confirm the radio identity.')
    const uid = [...chip.subarray(6, 18)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    return { board: values.board, features: values.features || '', git: values.git || '', uid }
  }

  // Raw debug-link request for tools (read-only diagnostics and satellite bundles): returns the reply payload
  // without the status byte, matching the upstream Link.request() contract.
  async request(command: number, payload = new Uint8Array()): Promise<Uint8Array> {
    return this.requestDebug(command, payload)
  }

  private async readRequest(address: number, length: number): Promise<Uint8Array> {
    this.buffer = new Uint8Array()
    await this.writer.write(join(Uint8Array.of(0x52, 1), be32(address), Uint8Array.of(length >>> 8, length & 0xff)))
    const response = await this.waitFor((buffer) => {
      if (buffer[0] === 0x2d) return Uint8Array.of(0x2d)
      if (buffer.length >= 3 && buffer[0] === 0x52 && buffer.length >= 3 + u16be(buffer, 1)) return buffer.slice(3, 3 + u16be(buffer, 1))
      return null
    })
    if (response[0] === 0x2d) throw new Error(`The radio refused to read data address 0x${address.toString(16)}.`)
    return response
  }

  private async readRange(image: Uint8Array, start: number, end: number, progress: (done: number, total: number) => void) {
    let done = 0
    const total = end - start
    while (done < total) {
      const count = Math.min(READ_CHUNK, total - done)
      let answer: Uint8Array | null = null
      let failure: unknown
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          answer = await this.readRequest(EEPROM_BASE + start + done, count)
          if (answer.length) break
          throw new Error('The radio returned empty data.')
        } catch (error) {
          failure = error
          if (attempt < 3) await pause([300, 1000, 2000][attempt])
        }
      }
      if (!answer?.length) throw failure instanceof Error ? failure : new Error('Codeplug read failed.')
      const take = Math.min(answer.length, count)
      image.set(answer.subarray(0, take), start + done)
      done += take
      progress(done, total)
    }
  }

  // Debug-link request returning the whole response payload, status byte included (used by the CPS_FAST protocol,
  // whose status and refusal reason live in that first byte).
  private async requestDebugRaw(command: number, payload = new Uint8Array()): Promise<Uint8Array> {
    this.buffer = new Uint8Array()
    this.sequence = (this.sequence + 1) & 0xff
    const sequence = this.sequence
    await this.writer.write(debugFrame(command, sequence, payload))
    return this.waitFor((buffer) => {
      const frame = findDebugFrame(buffer, command, sequence)
      return frame && frame.length ? frame : null
    })
  }

  // The fast codeplug protocol is optional: the radio announces CPS_FAST in its VERSION features and answers INFO
  // command 0x1C with version 1. Any refusal or timeout here falls back to the open-firmware CPS path.
  private async ensureFast(): Promise<FastLink | null> {
    if (!this.features.split(',').includes('CPS_FAST')) return null
    if (this.fastProbed) return this.fast
    this.fastProbed = true
    const link = new FastLink({ request: (payload) => this.requestDebugRaw(0x1c, payload) })
    try {
      const info = await link.info()
      if (info && info.version === 1 && info.block === 4096) this.fast = link
    } catch {
      this.fast = null
    }
    return this.fast
  }

  private async reloadCodeplug(): Promise<void> {
    this.buffer = new Uint8Array()
    await this.writer.write(Uint8Array.of(0x43, 5))
    await this.waitFor((buffer) => buffer.length ? true : null, 1000).catch(() => undefined)
  }

  async readCodeplug(progress: (done: number, total: number) => void = () => {}): Promise<CodeplugDocument> {
    const bytes = new Uint8Array(0x120000).fill(0xff)
    this.lastTransport = 'CPS'
    const fast = await this.ensureFast()
    if (fast) {
      try {
        const groups = blockGroups(READ_RANGES, 0x120000)
        const total = groups.reduce((sum, group) => sum + group.bytes, 0)
        let completed = 0
        for (const group of groups) {
          const sums = await fast.sums(group.addr, group.count)
          for (const sum of sums) {
            const span = Math.min(BLOCK, bytes.length - sum.addr)
            if (span <= 0) continue
            if (!sum.blank) {
              const block = await fast.read(sum.addr)
              bytes.set(block.subarray(0, span), sum.addr)
            }
            completed += span
            progress(completed, total)
          }
        }
        this.baseline = bytes.slice()
        this.lastTransport = 'CPS_FAST'
        return decodeCodeplug(bytes)
      } catch (error) {
        // A block the fast protocol refuses (or can't read consistently) is read through the open-firmware CPS path.
        if (!(error instanceof FastError)) throw error
      }
    }
    const total = READ_RANGES.reduce((sum, [start, end]) => sum + end - start, 0)
    let completed = 0
    await this.writer.write(Uint8Array.of(0x43, 0))
    for (const [start, end] of READ_RANGES) {
      await this.readRange(bytes, start, end, (done) => progress(completed + done, total))
      completed += end - start
    }
    this.baseline = bytes.slice()
    return decodeCodeplug(bytes)
  }

  private async writeRequest(bytes: Uint8Array, label: string) {
    this.buffer = new Uint8Array()
    await this.writer.write(bytes)
    const result = await this.waitFor((buffer) => {
      if (buffer[0] === 0x2d) return false
      if (buffer.length >= 2) return true
      return null
    }, Math.max(3000, REQUEST_TIMEOUT_MS))
    if (!result) throw new Error(`The radio rejected ${label}. Writing stopped; keep the radio on and read again to confirm its current contents.`)
  }

  // Write changed codeplug bytes with the fast protocol (0x1C): only blocks that differ are sent, each carrying the
  // radio's current bytes outside the allowlisted edit positions and as a patch of its current block when that is
  // shorter. Returns {fallback:true} when the radio refuses the fast protocol before/while writing (the CPS path runs
  // then), {noWrite:true} when the radio already matches, or the verified image.
  private async tryFastWrite(
    fast: FastLink,
    baseline: Uint8Array,
    wanted: Uint8Array,
    progress: (done: number, total: number) => void,
  ): Promise<{ fallback: boolean; noWrite?: boolean; verified?: Uint8Array }> {
    const limits = fast.limits
    if (!limits || !limits.writable || limits.block !== BLOCK) return { fallback: true }
    const changed = new Map<number, number[]>()
    for (const [start, end] of WRITE_RANGES) {
      for (let offset = start; offset < end; offset++) {
        if (wanted[offset] === baseline[offset]) continue
        const addr = Math.floor(offset / BLOCK) * BLOCK
        const list = changed.get(addr)
        if (list) list.push(offset)
        else changed.set(addr, [offset])
      }
    }
    if (!changed.size) return { fallback: false, noWrite: true }

    const sums = new Map<number, FastSum>()
    try {
      const groups = blockGroups([...changed.keys()].map((addr) => [addr, addr + 1] as const), baseline.length)
      for (const group of groups) {
        for (const sum of await fast.sums(group.addr, group.count)) sums.set(sum.addr, sum)
      }
    } catch (error) {
      if (error instanceof FastError) return { fallback: true }
      throw error
    }

    const blocks = new Map<number, Uint8Array>()
    const plans: Array<{ addr: number; block: Uint8Array; base: Uint8Array | null }> = []
    for (const [addr, offsets] of [...changed.entries()].sort(([a], [b]) => a - b)) {
      const sum = sums.get(addr)
      if (!sum) return { fallback: true }
      let current: Uint8Array
      if (sum.blank) current = new Uint8Array(BLOCK).fill(0xff)
      else {
        const snapshot = baseline.subarray(addr, addr + BLOCK)
        if (snapshot.length === BLOCK && crc32(snapshot) === sum.crc) current = snapshot.slice()
        else {
          try {
            current = await fast.read(addr)
          } catch (error) {
            if (error instanceof FastError) return { fallback: true }
            throw error
          }
        }
      }
      const merged = current.slice()
      for (const offset of offsets) merged[offset - addr] = wanted[offset]
      blocks.set(addr, merged)
      if (crc32(merged) !== sum.crc) plans.push({ addr, block: merged, base: sum.blank ? null : current })
    }
    if (!plans.length) return { fallback: false, noWrite: true }

    const staged = limits.staging && plans.length <= limits.stageMax
    try {
      await fast.begin(staged)
      let finished = 0
      for (const plan of plans) {
        await fast.write(plan.addr, plan.block, plan.base)
        progress(++finished, plans.length)
      }
      await fast.commit()
      if (staged) {
        const until = Date.now() + 5000 + plans.length * 2000
        for (;;) {
          const state = await fast.status()
          if (state.state === 4) break
          if (state.state === 5) throw new FastError('commit', 'failed', state.reason)
          if (Date.now() > until) throw new Error('Timed out waiting for the radio to apply the staged codeplug.')
          await pause(50)
        }
      }
    } catch (error) {
      await fast.abort()
      if (error instanceof FastError && error.reason === REASON.RANGE) return { fallback: true }
      if (error instanceof FastError) throw new Error(`Fast codeplug write failed (${error.what}): status ${error.status}${error.reason ? `, reason ${error.reason}` : ''}. Keep the radio on; read it again to check its contents.`)
      throw error
    }

    try {
      const groups = blockGroups([...blocks.keys()].map((addr) => [addr, addr + 1] as const), baseline.length)
      const check = new Map<number, FastSum>()
      for (const group of groups) {
        for (const sum of await fast.sums(group.addr, group.count)) check.set(sum.addr, sum)
      }
      for (const [addr, merged] of blocks) {
        const sum = check.get(addr)
        if (!sum || sum.crc !== crc32(merged)) throw new Error(`Fast read-back verification failed at block 0x${addr.toString(16)}. Keep the power on; read again and check the radio data.`)
      }
    } catch (error) {
      if (error instanceof FastError) throw new Error(`Fast read-back verification failed: ${error.message}. Keep the power on; read again and check the radio data.`)
      throw error
    }
    const verified = baseline.slice()
    for (const [addr, merged] of blocks) verified.set(merged, addr)
    return { fallback: false, verified }
  }

  // The bytes a codeplug write would program: encodeCodeplug, merge the settings area against a fresh read of the
// radio (so keys changed on the radio menu survive), and optionally copy the radio's identity fields back.
  private async prepareWrite(document: CodeplugDocument, options: { keepIdentity?: boolean } = {}): Promise<{ wanted: Uint8Array; baseline: Uint8Array }> {
    if (!this.baseline) throw new Error('Read the codeplug from the connected radio before a differential write.')
    const radio = await this.identify()
    if (radio.uid !== this.radioUid) throw new Error('The connected radio differs from the read baseline; write aborted to avoid targeting the wrong device. Reconnect and read again.')
    const wanted = encodeCodeplug(document)
    const base = this.baseline
    // Re-read the settings area so keys changed on the radio's own menu since the codeplug read are kept.
    const baseline = base.slice()
    await this.readRange(baseline, KV_ADDR, KV_ADDR + KV_SIZE, () => undefined)
    try {
      areaForWrite(wanted, baseline, base)
    } catch (error) {
      throw new Error(`Settings area merge failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (options.keepIdentity) {
      // Fields the user edited in this document since it was opened, read, saved or last written are the user's and
      // must be programmed; only unedited identity fields keep the connected radio's own bytes. Compare decoded
      // values so re-encoding itself (for example 0x00 vs 0xff name padding) never counts as a user edit.
      const before = readGeneral(document.bytes)
      const after = readGeneral(wanted)
      for (const [field, start, end] of IDENTITY_FIELDS) {
        if (after[field] !== before[field]) continue
        wanted.set(baseline.subarray(start, end), start)
      }
    }
    return { wanted, baseline }
  }

  // Difference summary shown before the user confirms a radio write. Reads the fresh settings area and checks the
  // radio UID like writeCodeplug, but writes nothing.
  async previewCodeplugWrite(document: CodeplugDocument, options: { keepIdentity?: boolean } = {}): Promise<WritePreview> {
    const { wanted, baseline } = await this.prepareWrite(document, options)
    return summarizeWrite(baseline, wanted, options)
  }

  async writeCodeplug(document: CodeplugDocument, progress: (done: number, total: number) => void = () => {}, options: { keepIdentity?: boolean } = {}): Promise<void> {
    const { wanted, baseline } = await this.prepareWrite(document, options)
    this.lastTransport = 'CPS'
    const fast = await this.ensureFast()
    if (fast) {
      const result = await this.tryFastWrite(fast, baseline, wanted, progress)
      if (!result.fallback) {
        this.lastTransport = 'CPS_FAST'
        if (result.noWrite || !result.verified) return
        const verified = result.verified
        if (options.keepIdentity) {
          const kept = readGeneral(verified)
          document.general.radioName = kept.radioName
          document.general.dmrId = kept.dmrId
          document.general.bootLine1 = kept.bootLine1
          document.general.bootLine2 = kept.bootLine2
        }
        document.bytes = verified.slice()
        this.baseline = verified.slice()
        await this.reloadCodeplug()
        return
      }
    }
    const bySector = new Map<number, Array<[number, Uint8Array]>>()
    for (const [rangeStart, rangeEnd] of WRITE_RANGES) {
      for (let offset = rangeStart; offset < rangeEnd;) {
        if (wanted[offset] === baseline[offset]) { offset++; continue }
        const sector = Math.floor(offset / SECTOR_SIZE) * SECTOR_SIZE
        let end = offset + 1
        while (end < rangeEnd && Math.floor(end / SECTOR_SIZE) * SECTOR_SIZE === sector && wanted[end] !== baseline[end]) end++
        const parts = bySector.get(sector) ?? []
        parts.push([offset, wanted.slice(offset, end)])
        bySector.set(sector, parts)
        offset = end
      }
    }
    const sectors = [...bySector.entries()].sort(([a], [b]) => a - b)
    if (!sectors.length) return
    let finished = 0
    for (const [sector, parts] of sectors) {
      const address = EEPROM_BASE + sector
      const sectorIndex = address >>> 12
      await this.writeRequest(Uint8Array.of(0x58, 1, sectorIndex >>> 16 & 0xff, sectorIndex >>> 8 & 0xff, sectorIndex & 0xff), `prepare sector 0x${address.toString(16)}`)
      for (const [offset, bytes] of parts) {
        for (let at = 0; at < bytes.length; at += WRITE_CHUNK) {
          const chunk = bytes.subarray(at, Math.min(bytes.length, at + WRITE_CHUNK))
          await this.writeRequest(join(Uint8Array.of(0x58, 2), be32(EEPROM_BASE + offset + at), Uint8Array.of(chunk.length >>> 8, chunk.length & 0xff), chunk), `write address 0x${(EEPROM_BASE + offset + at).toString(16)}`)
        }
      }
      await this.writeRequest(Uint8Array.of(0x58, 3), `commit sector 0x${address.toString(16)}`)
      progress(++finished, sectors.length)
    }
    // Keep the read baseline outside the write allowlist (boot text, etc.) instead of 0xFF padding,
    // so the document and any kept identity stay intact after verification.
    const verified = this.baseline!.slice()
    for (const [start, end] of WRITE_RANGES) await this.readRange(verified, start, end, () => undefined)
    for (const [start, end] of WRITE_RANGES) {
      for (let offset = start; offset < end; offset++) {
        if (verified[offset] !== wanted[offset]) throw new Error(`Read-back verification failed at codeplug address 0x${offset.toString(16)}. Keep the power on; read again and check the radio data.`)
      }
    }
    this.buffer = new Uint8Array()
    await this.writer.write(Uint8Array.of(0x43, 5))
    await this.waitFor((buffer) => buffer.length ? true : null, 1000).catch(() => undefined)
    if (options.keepIdentity) {
      const kept = readGeneral(verified)
      document.general.radioName = kept.radioName
      document.general.dmrId = kept.dmrId
      document.general.bootLine1 = kept.bootLine1
      document.general.bootLine2 = kept.bootLine2
    }
    document.bytes = verified.slice()
    this.baseline = verified.slice()
  }

  // Read the DMR ID database into an image of the data flash top from 0x910000: only the header and the used extent
  // cross the cable. Returns the whole IDDB_END image (0xFF outside what was read) as the baseline for writeIddb.
  async readIddb(progress: (done: number, total: number) => void = () => {}): Promise<IddbSnapshot> {
    const image = new Uint8Array(IDDB_END).fill(0xff)
    this.buffer = new Uint8Array()
    await this.writer.write(Uint8Array.of(0x43, 0))
    let head: Uint8Array | null = null
    let failure: unknown
    const headLength = Math.max(HEADER, C_HEADER)
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        head = await this.readRequest(EEPROM_BASE + AREA1, headLength)
        if (head.length >= headLength) break
        throw new Error('The radio returned an incomplete ID database header.')
      } catch (error) {
        failure = error
        if (attempt < 3) await pause([300, 1000, 2000][attempt])
      }
    }
    if (!head || head.length < headLength) throw failure instanceof Error ? failure : new Error('Reading the ID database header failed.')
    image.set(head.subarray(0, headLength), AREA1)
    const h = readHeader(image)
    if (!h) {
      this.iddbBaseline = image.slice()
      this.buffer = new Uint8Array()
      await this.writer.write(Uint8Array.of(0x43, 5))
      await this.waitFor((buffer) => buffer.length ? true : null, 1000).catch(() => undefined)
      return { image, header: null, records: [], format: null, count: 0, extent: AREA1 + HEADER }
    }
    const extent = iddbExtent(image)
    if (extent > IDDB_END) throw new Error(`ID database header extent 0x${extent.toString(16)} exceeds the available radio space 0x${IDDB_END.toString(16)}.`)
    const part1End = Math.min(extent, AREA1 + AREA1_SIZE)
    const total = Math.max(0, part1End - AREA1) + Math.max(0, extent - AREA2)
    let completed = 0
    // the header is read again with the rest (readRange) so the progress total stays exact and one code path reads
    await this.readRange(image, AREA1, Math.max(AREA1 + HEADER, part1End), (done) => progress(Math.min(done, total), total))
    completed = Math.max(0, part1End - AREA1)
    if (extent > AREA2) await this.readRange(image, AREA2, extent, (done) => progress(completed + done, total))
    const full = readHeader(image)
    const records = readIddb(image)
    this.iddbBaseline = image.slice()
    this.buffer = new Uint8Array()
    await this.writer.write(Uint8Array.of(0x43, 5))
    await this.waitFor((buffer) => buffer.length ? true : null, 1000).catch(() => undefined)
    return { image, header: full, records, format: full ? full.format : null, count: records.length, extent }
  }

  // Write the ID database on radios with CPS_FAST: direct 4 KB blocks in one session, the header block erased first
  // and written last (as tools/iddb_write.py does), so a cut session never leaves a readable mix of old and new pages.
  // Only bytes that differ from the baseline are overlaid on each block read from the radio; every written block is
  // read back and compared byte for byte.
  private async writeIddbFast(
    fast: FastLink,
    changed: Map<number, Array<[number, Uint8Array]>>,
    wanted: Uint8Array,
    progress: (done: number, total: number) => void,
  ): Promise<number> {
    const headerSector = Math.floor(AREA1 / SECTOR_SIZE) * SECTOR_SIZE
    const current = new Map<number, Uint8Array>()
    const blocks = new Map<number, Uint8Array>()
    for (const sector of [...changed.keys()].sort((a, b) => a - b)) {
      const before = await fast.read(sector)
      current.set(sector, before)
      const merged = before.slice()
      for (const [offset, bytes] of changed.get(sector)!) merged.set(bytes, offset - sector)
      blocks.set(sector, merged)
    }
    if (!blocks.has(headerSector)) {
      const before = await fast.read(headerSector)
      current.set(headerSector, before)
      blocks.set(headerSector, before.slice())
    }
    const header = blocks.get(headerSector)!
    const headerBase = current.get(headerSector)!
    const erased = header.slice()
    erased.fill(0xff, 0, 32)
    const sameBlock = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index])
    const steps: Array<{ addr: number; data: Uint8Array; base: Uint8Array }> = [
      { addr: headerSector, data: erased, base: headerBase },
    ]
    for (const sector of [...changed.keys()].sort((a, b) => a - b)) {
      if (sector !== headerSector) steps.push({ addr: sector, data: blocks.get(sector)!, base: current.get(sector)! })
    }
    if (!sameBlock(erased, header)) steps.push({ addr: headerSector, data: header, base: erased })
    try {
      try {
        await fast.begin(false)
      } catch (error) {
        // A session left open by an interrupted attempt: abort and begin a fresh direct session.
        if (!(error instanceof FastError && error.reason === REASON.STATE)) throw error
        await fast.abort()
        await fast.begin(false)
      }
      let finished = 0
      for (const step of steps) {
        await fast.write(step.addr, step.data, step.base)
        progress(++finished, steps.length)
      }
      await fast.commit()
    } catch (error) {
      await fast.abort()
      if (error instanceof FastError) throw new Error(`Fast ID database write failed (${error.what}): status ${error.status}${error.reason ? `, reason ${error.reason}` : ''}. Keep the radio on; read again to check its contents.`)
      throw error
    }
    try {
      for (const [sector, expected] of blocks) {
        const back = await fast.read(sector)
        for (let at = 0; at < BLOCK; at++) {
          if (back[at] !== expected[at]) throw new Error(`ID database read-back verification failed at address 0x${(sector + at).toString(16)}. Keep the power on; read again and check the radio data.`)
        }
      }
    } catch (error) {
      if (error instanceof FastError) throw new Error(`ID database read-back verification failed: ${error.message}. Keep the power on; read again and check the radio data.`)
      throw error
    }
    this.iddbBaseline = wanted.slice()
    return blocks.size
  }

  // Write a DMR ID database (format N or C), diffing against the image read by readIddb: only sectors whose bytes
  // change are erased, programmed and committed, and every changed sector is read back and compared byte for byte.
  async writeIddb(records: IddbRecord[], options: { format?: 'N' | 'C'; textLen?: number; fresh?: boolean } = {}, progress: (done: number, total: number) => void = () => {}): Promise<IddbWriteResult & { sectors: number }> {
    if (!this.iddbBaseline) throw new Error('Read the ID database from the connected radio before a differential write.')
    const radio = await this.identify()
    if (radio.uid !== this.radioUid) throw new Error('The connected radio differs from the read baseline; write aborted to avoid targeting the wrong device. Reconnect and read again.')
    const baseline = this.iddbBaseline
    const wanted = baseline.slice()
    const result = writeIddb(iddbImageOf(wanted), records, {
      format: options.format ?? 'N', textLen: options.textLen ?? 32, end: IDDB_END, fresh: options.fresh ?? false,
    })
    const bySector = new Map<number, Array<[number, Uint8Array]>>()
    for (const [rangeStart, rangeEnd] of IDDB_WRITE_RANGES) {
      for (let offset = rangeStart; offset < rangeEnd;) {
        if (wanted[offset] === baseline[offset]) { offset++; continue }
        const sector = Math.floor(offset / SECTOR_SIZE) * SECTOR_SIZE
        let end = offset + 1
        while (end < rangeEnd && Math.floor(end / SECTOR_SIZE) * SECTOR_SIZE === sector && wanted[end] !== baseline[end]) end++
        const parts = bySector.get(sector) ?? []
        parts.push([offset, wanted.slice(offset, end)])
        bySector.set(sector, parts)
        offset = end
      }
    }
    const fast = await this.ensureFast()
    if (fast && fast.limits?.writable && bySector.size) {
      const written = await this.writeIddbFast(fast, bySector, wanted, progress)
      this.buffer = new Uint8Array()
      await this.writer.write(Uint8Array.of(0x43, 5))
      await this.waitFor((buffer) => buffer.length ? true : null, 1000).catch(() => undefined)
      return { ...result, sectors: written }
    }
    const sectors = [...bySector.entries()].sort(([a], [b]) => a - b)
    let finished = 0
    this.buffer = new Uint8Array()
    await this.writer.write(Uint8Array.of(0x43, 0))
    for (const [sector, parts] of sectors) {
      const address = EEPROM_BASE + sector
      const sectorIndex = address >>> 12
      await this.writeRequest(Uint8Array.of(0x58, 1, sectorIndex >>> 16 & 0xff, sectorIndex >>> 8 & 0xff, sectorIndex & 0xff), `prepare ID database sector 0x${address.toString(16)}`)
      for (const [offset, bytes] of parts) {
        for (let at = 0; at < bytes.length; at += WRITE_CHUNK) {
          const chunk = bytes.subarray(at, Math.min(bytes.length, at + WRITE_CHUNK))
          await this.writeRequest(join(Uint8Array.of(0x58, 2), be32(EEPROM_BASE + offset + at), Uint8Array.of(chunk.length >>> 8, chunk.length & 0xff), chunk), `write ID database address 0x${(EEPROM_BASE + offset + at).toString(16)}`)
        }
      }
      await this.writeRequest(Uint8Array.of(0x58, 3), `commit ID database sector 0x${address.toString(16)}`)
      progress(++finished, sectors.length)
    }
    for (const [sector, parts] of sectors) {
      const back = await this.readRequest(EEPROM_BASE + sector, SECTOR_SIZE)
      if (back.length < SECTOR_SIZE) throw new Error(`ID database read-back is incomplete after writing: sector 0x${sector.toString(16)}. Read again and check the radio data.`)
      for (const [offset] of parts) {
        for (let at = 0; at < SECTOR_SIZE; at++) {
          if (back[at] !== wanted[sector + at]) throw new Error(`ID database read-back verification failed at address 0x${(sector + at).toString(16)}. Keep the power on; read again and check the radio data.`)
        }
      }
    }
    this.buffer = new Uint8Array()
    await this.writer.write(Uint8Array.of(0x43, 5))
    await this.waitFor((buffer) => buffer.length ? true : null, 1000).catch(() => undefined)
    this.iddbBaseline = wanted.slice()
    return { ...result, sectors: sectors.length }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    try { await this.reader.cancel() } catch { /* the port may have disconnected */ }
    try { this.reader.releaseLock() } catch { /* already released */ }
    try { this.writer.releaseLock() } catch { /* already released */ }
    try { await this.port.close() } catch { /* disconnected device */ }
  }
}

export interface IddbSnapshot {
  image: Uint8Array
  header: IddbHeader | null
  records: IddbRecord[]
  format: 'N' | 'C' | 'n' | string | null
  count: number
  extent: number
}

export function writeEligibleRanges() { return WRITE_RANGES.map(([start, end]) => [start, end] as const) }
