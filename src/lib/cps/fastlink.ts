// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The fast codeplug protocol (docs/spec/cps-fast.md) over the debug link's CODEPLUG command (0x1C): 4 KB blocks
// compared by CRC-32 and moved as LZ4 streams, with optional patches against the radio's current block and optional
// staged commits. Migrated from the RadioFoundry site's codeplug/fastlink.js; framing is left to the transport so
// the same core runs over Web Serial and over a test double.

import { crc32, le32, u16le, u32le } from '../flasher/bytes.ts'
import { decodeBlock, encodeBlock } from '../flasher/lz4.ts'

export const FAST_CMD = 0x1c
export const BLOCK = 4096
export const BLANK_CRC = 0xf154670a
const WINDOW = 8
const OP = { INFO: 0, SUMS: 1, READ: 2, BEGIN: 3, BLOCK: 4, DATA: 5, END: 6, COMMIT: 7, STATUS: 8, ABORT: 9 } as const
const FORMAT_LZ4 = 1
const FORMAT_BLANK = 2
const FORMAT_PATCH = 3
export const REASON = { RANGE: 1, STORAGE: 2, NO_STAGING: 3, STAGE_FULL: 4, STAGE_BUSY: 5, STATE: 6, CRC: 7, STREAM: 8, FLASH: 9, BASE: 10 } as const

export type FastStatus = number | string

export class FastError extends Error {
  what: string
  status: FastStatus
  reason: number
  constructor(what: string, status: FastStatus, reason = 0) {
    super(`${what}: status ${status}${reason ? ` reason ${reason}` : ''}`)
    this.name = 'FastError'
    this.what = what
    this.status = status
    this.reason = reason
  }
}

export interface FastLimits {
  version: number
  staging: boolean
  writable: boolean
  patch: boolean
  block: number
  sums: number
  data: number
  read: number
  eeSize: number
  flashStart: number
  end: number
  base: number
  stageMax: number
}

export interface FastSum { addr: number; crc: number; blank: boolean }
export interface FastCommitStatus { state: number; mode: number; blocks: number; copied: number; reason: number }
export interface FastEncoded { format: number; stream: Uint8Array; plain?: Uint8Array }

// A transport carries one CODEPLUG request payload to the radio and returns its response payload, status byte first
// (the debug link frame's payload, not including the frame header).
export interface FastTransport {
  request(payload: Uint8Array): Promise<Uint8Array>
}

export interface FastOptions {
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  timeoutMs?: number
}

const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff]
const isBlank = (bytes: Uint8Array) => bytes.every((value) => value === 0xff)

export class FastLink {
  private transport: FastTransport
  private sleep: (ms: number) => Promise<void>
  private now: () => number
  limits: FastLimits | null = null
  requests = 0
  wire = 0
  patched = 0
  private encoded = new WeakMap<Uint8Array, { base: Uint8Array | null; out: FastEncoded }>()

  constructor(transport: FastTransport, options: FastOptions = {}) {
    this.transport = transport
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = options.now ?? (() => Date.now())
  }

  private async raw(payload: ArrayLike<number>): Promise<{ status: number; reason: number; data: Uint8Array }> {
    const sent = Uint8Array.from(payload)
    this.requests++
    this.wire += sent.length + 8
    const reply = await this.transport.request(sent)
    if (!reply.length) throw new FastError('request', 'no answer')
    this.wire += reply.length + 8
    const status = reply[0]
    return { status, reason: status === 7 ? reply[1] || 0 : 0, data: reply.subarray(1) }
  }

  // One request and its answer; busy (status 3) is waited out for five seconds. Any other non-OK status throws.
  async op(what: string, payload: ArrayLike<number>, options: { timeout?: number } = {}): Promise<Uint8Array> {
    const until = this.now() + 5000
    for (;;) {
      const response = await this.raw(payload)
      if (response.status === 3 && this.now() < until) {
        await this.sleep(20)
        continue
      }
      if (response.status !== 0) throw new FastError(what, response.status, response.reason)
      return response.data
    }
  }

  // INFO (spec 3.1), or null from a radio that doesn't speak the protocol
  async info(): Promise<FastLimits | null> {
    let data: Uint8Array
    try {
      data = await this.op('info', [OP.INFO])
    } catch (error) {
      if (error instanceof FastError) return null
      throw error
    }
    if (data.length < 26 || data[0] !== 1) return null
    this.limits = {
      version: data[0],
      staging: !!(data[1] & 1),
      writable: !!(data[1] & 2),
      patch: !!(data[1] & 4),
      block: u16le(data, 2),
      sums: data[4],
      data: data[5],
      read: u16le(data, 6),
      eeSize: u32le(data, 8),
      flashStart: u32le(data, 12),
      end: u32le(data, 16),
      base: u32le(data, 20),
      stageMax: u16le(data, 24),
    }
    return this.limits
  }

  // The CRC and blank flag of each block from addr: [{addr, crc, blank}]
  async sums(addr: number, count: number): Promise<FastSum[]> {
    if (!this.limits) throw new FastError('sums', 'no limits')
    const out: FastSum[] = []
    const per = Math.max(1, this.limits.sums)
    for (let index = 0; index < count;) {
      const n = Math.min(per, count - index)
      const at = addr + index * BLOCK
      const data = await this.op('sums', [OP.SUMS, ...le32(at), n])
      if (data.length < 7 + 4 * n) throw new FastError('sums', 'short', 0)
      const mask = u16le(data, 5)
      for (let k = 0; k < n; k++) out.push({ addr: at + k * BLOCK, crc: u32le(data, 7 + 4 * k), blank: !!(mask & (1 << k)) })
      index += n
    }
    return out
  }

  // One block's 4096 bytes. A block that changes while it is read (length or CRC moves) is read again.
  async read(addr: number): Promise<Uint8Array> {
    if (!this.limits) throw new FastError('read', 'no limits')
    for (let tries = 0; tries < 3; tries++) {
      let stream = new Uint8Array(0)
      let len = -1
      let crc = 0
      let changed = false
      while (len < 0 || stream.length < len) {
        const data = await this.op('read', [OP.READ, ...le32(addr), ...u16(stream.length)])
        if (data.length < 14) throw new FastError('read', 'short', 0)
        if (data[4] === FORMAT_BLANK) return new Uint8Array(BLOCK).fill(0xff)
        const nextLen = u16le(data, 5)
        const nextCrc = u32le(data, 7)
        if (len >= 0 && (nextLen !== len || nextCrc !== crc)) {
          changed = true
          break
        }
        len = nextLen
        crc = nextCrc
        const part = data.subarray(14)
        if (stream.length + part.length > len) break
        const grown = new Uint8Array(stream.length + part.length)
        grown.set(stream)
        grown.set(part, stream.length)
        stream = grown
        if (!part.length && stream.length < len) break
      }
      if (changed) continue
      try {
        if (stream.length !== len) continue
        const out = decodeBlock(stream, BLOCK)
        if (crc32(out) === crc) return out
      } catch {
        // a corrupt stream is retried, like a stream whose CRC didn't match
      }
    }
    throw new FastError('read', 'changing', 0)
  }

  async begin(staged: boolean): Promise<number> {
    const data = await this.op('begin', [OP.BEGIN, staged ? 1 : 0])
    return u16le(data, 0)
  }

  // The stream a block goes as: a patch of base (the radio's bytes of the block now) when the radio takes them and
  // it is shorter, else plain LZ4. {format, stream}
  encode(bytes: Uint8Array, base: Uint8Array | null = null): FastEncoded {
    const hit = this.encoded.get(bytes)
    if (hit && hit.base === base) return hit.out
    const plain = encodeBlock(bytes)
    let out: FastEncoded = { format: FORMAT_LZ4, stream: plain }
    if (base && this.limits?.patch) {
      const patch = encodeBlock(bytes, base)
      if (patch.length < plain.length) out = { format: FORMAT_PATCH, stream: patch, plain }
    }
    this.encoded.set(bytes, { base, out })
    return out
  }

  // One block: BLOCK, its stream in DATA windows of 8, then END. A failed window resends the block one DATA at a time.
  // A radio whose block differs from the patch's base refuses it (reason BASE); the caller resends it whole.
  async write(addr: number, bytes: Uint8Array, base: Uint8Array | null = null): Promise<number> {
    if (bytes.length !== BLOCK) throw new FastError('write', 'size', 0)
    if (!this.limits) throw new FastError('write', 'no limits')
    const crc = crc32(bytes)
    if (isBlank(bytes)) {
      await this.op('block', [OP.BLOCK, ...le32(addr), FORMAT_BLANK, 0, 0, ...le32(crc)])
      await this.op('end', [OP.END], { timeout: 5000 })
      return 0
    }
    const enc = this.encode(bytes, base)
    let format = enc.format
    let stream = enc.stream
    for (let window = WINDOW; ;) {
      const head = [OP.BLOCK, ...le32(addr), format, ...u16(stream.length), ...le32(crc)]
      try {
        await this.op('block', format === FORMAT_PATCH && base ? [...head, ...le32(crc32(base))] : head)
        if (!(await this.data(stream, window))) {
          if (window === 1) throw new FastError('data', 'refused', REASON.STREAM)
          window = 1
          continue
        }
        await this.op('end', [OP.END], { timeout: 5000 })
      } catch (error) {
        if (!(error instanceof FastError && error.reason === REASON.BASE && format === FORMAT_PATCH)) throw error
        format = FORMAT_LZ4
        stream = enc.plain || encodeBlock(bytes)
        continue
      }
      break
    }
    if (format === FORMAT_PATCH) this.patched++
    return stream.length
  }

  // The stream's DATA requests: false when an answer is missing or refused (the caller resends the block)
  private async data(stream: Uint8Array, window: number): Promise<boolean> {
    if (!this.limits) return false
    const per = Math.max(1, Math.min(BLOCK, this.limits.data))
    for (let offset = 0; offset < stream.length;) {
      for (let sent = 0; sent < window && offset < stream.length; sent++) {
        const n = Math.min(per, stream.length - offset)
        try {
          const response = await this.raw([OP.DATA, ...u16(offset), ...stream.subarray(offset, offset + n)])
          if (response.status !== 0) return false
        } catch (error) {
          if (error instanceof FastError) return false
          throw error
        }
        offset += n
      }
    }
    return true
  }

  async commit(): Promise<void> {
    await this.op('commit', [OP.COMMIT], { timeout: 5000 })
  }

  async status(): Promise<FastCommitStatus> {
    const data = await this.op('status', [OP.STATUS])
    if (data.length < 7) throw new FastError('status', 'short', 0)
    return { state: data[0], mode: data[1], blocks: u16le(data, 2), copied: u16le(data, 4), reason: data[6] }
  }

  async abort(): Promise<void> {
    try {
      await this.op('abort', [OP.ABORT])
    } catch {
      // nothing open, or the radio gone: the session times out by itself
    }
  }
}