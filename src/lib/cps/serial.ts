// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// LD-6100 Web Serial CPS transport. Uses the RadioFoundry debug-link VERSION probe and the
// open-firmware CPS R/X protocol; all writes are constrained to the channel editor allowlist below.

import type { CodeplugDocument } from './codeplug.ts'
import { decodeCodeplug, encodeCodeplug } from './codeplug.ts'
import { AREA1, AREA1_SIZE, AREA2, HEADER, IDDB_END, iddbExtent, iddbImageOf, readHeader, readIddb, writeIddb } from './iddb.ts'
import type { IddbHeader, IddbRecord, IddbWriteResult } from './iddb.ts'
import { KV_ADDR, KV_SIZE, areaForWrite } from './kv.ts'
import { BOOT_TEXT, GENERAL, readGeneral } from './tables.ts'

// Identity bytes that belong to the radio itself: radio name + DMR ID in the general settings block, and the two
// boot text lines. keepIdentity copies them from the connected radio's baseline into the image being written.
export const IDENTITY_RANGES: ReadonlyArray<readonly [number, number]> = [
  [GENERAL, GENERAL + 12], [BOOT_TEXT, BOOT_TEXT + 32],
]

const EEPROM_BASE = 0x910000
const READ_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00080, 0x06060], [0x07500, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60],
]
// Never writes the VFO overlay, calibration, or whole data flash. General settings (0xE0..0x108: callsign, DMR ID,
// hang times since the codeplug table migration) and the codeplug settings area (0xE000-0xEFFF, RFKV, only when
// edited; merged against a fresh read of the radio's area first) are written; the ID database has its own allowlist
// and flow (writeIddb).
const WRITE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00080, 0x0604b], [0x07500, 0x07524], [0x07538, 0x07540],
  [0x07560, 0x07590], [0x07600, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60],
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
    if (buffer[start + 2] !== (command | 0x80) || buffer[start + 3] !== sequence) continue
    const body = buffer.subarray(start + 2, start + 6 + length)
    if (u16le(buffer, start + 6 + length) !== crc16(body)) throw new Error('debug-link frame CRC check failed.')
    return buffer.slice(start + 6, start + 6 + length)
  }
  return null
}

function concatBuffer(a: Uint8Array, b: Uint8Array) { return join(a, b) }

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
    if (!response.length || response[0] !== 0) throw new Error(`debug-link command 0x${command.toString(16)} was rejected.`)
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

  async readCodeplug(progress: (done: number, total: number) => void = () => {}): Promise<CodeplugDocument> {
    const bytes = new Uint8Array(0x120000).fill(0xff)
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

  async writeCodeplug(document: CodeplugDocument, progress: (done: number, total: number) => void = () => {}, options: { keepIdentity?: boolean } = {}): Promise<void> {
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
      for (const [start, end] of IDENTITY_RANGES) wanted.set(baseline.subarray(start, end), start)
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
    const verified = this.baseline.slice()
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
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        head = await this.readRequest(EEPROM_BASE + AREA1, HEADER)
        if (head.length >= HEADER) break
        throw new Error('The radio returned an incomplete ID database header.')
      } catch (error) {
        failure = error
        if (attempt < 3) await pause([300, 1000, 2000][attempt])
      }
    }
    if (!head || head.length < HEADER) throw failure instanceof Error ? failure : new Error('Reading the ID database header failed.')
    image.set(head.subarray(0, HEADER), AREA1)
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
