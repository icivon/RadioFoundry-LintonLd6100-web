// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BLANK_CRC, BLOCK, FastError, FastLink, REASON } from '../src/lib/cps/fastlink.ts'
import { crc32 } from '../src/lib/flasher/bytes.ts'
import { decodeBlock, encodeBlock } from '../src/lib/flasher/lz4.ts'

const put16 = (bytes, offset, value) => { bytes[offset] = value & 0xff; bytes[offset + 1] = (value >>> 8) & 0xff }
const put32 = (bytes, offset, value) => { bytes[offset] = value & 0xff; bytes[offset + 1] = (value >>> 8) & 0xff; bytes[offset + 2] = (value >>> 16) & 0xff; bytes[offset + 3] = (value >>> 24) & 0xff }
const get32 = (bytes, offset) => (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
const get16 = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8)

function patternBlock(seed = 1) {
  let x = seed >>> 0
  const out = new Uint8Array(BLOCK)
  for (let i = 0; i < BLOCK; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5
    out[i] = x & 0xff
  }
  return out
}

// A small simulated radio implementing the CPS_FAST wire protocol (docs/spec/cps-fast.md) for the protocol tests.
class FakeFastRadio {
  constructor(options = {}) {
    this.options = { flags: 7, sums: 16, data: 61, read: 64, stageMax: 4, ...options }
    this.memory = new Uint8Array(options.size ?? 0x40000).fill(0xff)
    this.session = null
    this.state = 0
    this.mode = 0
    this.blocks = 0
    this.copied = 0
    this.reason = 0
    this.pollsLeft = 0
    this.busy = options.busy ?? 0
    this.rejectPatchOnce = !!options.rejectPatchAlways
    this.rejectPatchAlways = !!options.rejectPatchAlways
    this.badReadOnce = options.badReadOnce ?? 0
    this.datas = []
    this.formats = []
    this.sumsRequests = []
    this.statusPolls = 0
    this.transport = { request: async (payload) => this.handle(payload) }
  }

  infoPayload() {
    const info = new Uint8Array(26)
    info[0] = 1
    info[1] = this.options.flags
    put16(info, 2, BLOCK)
    info[4] = this.options.sums
    info[5] = this.options.data
    put16(info, 6, this.options.read)
    put32(info, 8, 0x10000)
    put32(info, 12, 0x20000)
    put32(info, 16, this.memory.length)
    put32(info, 20, 0x910000)
    put16(info, 24, this.options.stageMax)
    return info
  }

  blockAt(addr) {
    if (addr < 0 || addr + BLOCK > this.memory.length) return null
    return this.memory.subarray(addr, addr + BLOCK)
  }

  handle(payload) {
    const op = payload[0]
    if (op === 0) {
      if (this.busy > 0) { this.busy--; return Uint8Array.of(3) }
      return Uint8Array.of(0, ...this.infoPayload())
    }
    if (op === 1) {
      const addr = get32(payload, 1), count = payload[5]
      this.sumsRequests.push([addr, count])
      const data = new Uint8Array(7 + 4 * count)
      put32(data, 0, addr); data[4] = count
      let mask = 0
      for (let k = 0; k < count; k++) {
        const at = addr + k * BLOCK
        const block = this.blockAt(at)
        if (!block || (this.options.refuse && this.options.refuse.has(at))) return Uint8Array.of(7, REASON.RANGE)
        if (block.every((b) => b === 0xff)) mask |= 1 << k
        put32(data, 7 + 4 * k, crc32(block))
      }
      put16(data, 5, mask)
      return Uint8Array.of(0, ...data)
    }
    if (op === 2) {
      const addr = get32(payload, 1), offset = get16(payload, 5)
      const block = this.blockAt(addr)
      if (!block || (this.options.refuse && this.options.refuse.has(addr))) return Uint8Array.of(7, REASON.RANGE)
      const blank = block.every((b) => b === 0xff)
      const head = new Uint8Array(14)
      put32(head, 0, addr)
      if (blank) {
        head[4] = 2
        put32(head, 7, BLANK_CRC)
        head[11] = offset
        put16(head, 11, offset)
        return Uint8Array.of(0, ...head)
      }
      const stream = encodeBlock(block)
      let crc = crc32(block)
      if (this.badReadOnce > 0 && offset === 0) { this.badReadOnce--; crc = (crc + 1) >>> 0 }
      head[4] = 1
      put16(head, 5, stream.length)
      put32(head, 7, crc)
      put16(head, 11, offset)
      head[13] = 0
      const part = stream.subarray(offset, offset + this.options.read)
      return Uint8Array.of(0, ...head, ...part)
    }
    if (op === 3) {
      this.session = { staged: payload[1] === 1, blocks: new Map(), pending: null }
      this.datas = []
      return Uint8Array.of(0, this.options.stageMax & 0xff, this.options.stageMax >>> 8)
    }
    if (op === 4) {
      const addr = get32(payload, 1), format = payload[5], length = get16(payload, 6), crc = get32(payload, 8)
      if (!this.session) return Uint8Array.of(7, REASON.STATE)
      if (this.options.refuse && this.options.refuse.has(addr)) return Uint8Array.of(7, REASON.RANGE)
      this.session.pending = { addr, format, length, crc, baseCrc: format === 3 ? get32(payload, 12) : 0, data: new Uint8Array(0) }
      this.formats.push(format)
      return Uint8Array.of(0)
    }
    if (op === 5) {
      const offset = get16(payload, 1)
      const pending = this.session?.pending
      if (!pending) return Uint8Array.of(7, REASON.STATE)
      if (offset !== pending.data.length) return Uint8Array.of(7, REASON.STREAM)
      const part = payload.subarray(3)
      const grown = new Uint8Array(pending.data.length + part.length)
      grown.set(pending.data); grown.set(part, pending.data.length)
      pending.data = grown
      this.datas.push(part.length)
      return Uint8Array.of(0, pending.data.length & 0xff, pending.data.length >>> 8)
    }
    if (op === 6) {
      const pending = this.session?.pending
      if (!pending) return Uint8Array.of(7, REASON.STATE)
      let block
      try {
        if (pending.format === 2) block = new Uint8Array(BLOCK).fill(0xff)
        else if (pending.format === 3) {
          const base = this.blockAt(pending.addr)
          if (this.rejectPatchAlways) return Uint8Array.of(7, REASON.BASE)
          if (this.rejectPatchOnce) { this.rejectPatchOnce = false; return Uint8Array.of(7, REASON.BASE) }
          if (!base || crc32(base) !== pending.baseCrc) return Uint8Array.of(7, REASON.BASE)
          block = decodeBlock(pending.data, BLOCK, base)
        } else block = decodeBlock(pending.data, BLOCK)
      } catch {
        return Uint8Array.of(7, REASON.STREAM)
      }
      if (crc32(block) !== pending.crc) return Uint8Array.of(7, REASON.CRC)
      if (this.session.staged) this.session.blocks.set(pending.addr, block)
      else this.memory.set(block, pending.addr)
      this.session.pending = null
      return Uint8Array.of(0)
    }
    if (op === 7) {
      if (!this.session) return Uint8Array.of(7, REASON.STATE)
      this.mode = this.session.staged ? 1 : 0
      this.blocks = this.session.blocks.size
      this.pendingBlocks = this.session.blocks
      this.copied = 0
      if (this.session.staged) {
        this.pollsLeft = this.options.commitPolls ?? 0
        this.state = this.pollsLeft ? 3 : 4
        if (!this.pollsLeft) {
          for (const [addr, block] of this.pendingBlocks) this.memory.set(block, addr)
          this.copied = this.blocks
        }
      } else {
        this.state = 4
      }
      this.session = null
      return Uint8Array.of(0)
    }
    if (op === 8) {
      this.statusPolls++
      if (this.state === 3 && this.pollsLeft > 0) {
        this.pollsLeft--
        this.copied = Math.min(this.blocks, this.copied + 1)
        if (this.pollsLeft === 0) {
          this.state = 4
          this.copied = this.blocks
          for (const [addr, block] of this.pendingBlocks) this.memory.set(block, addr)
        }
      }
      return Uint8Array.of(0, this.state, this.mode, this.blocks & 0xff, this.blocks >>> 8, this.copied & 0xff, this.copied >>> 8, this.reason)
    }
    if (op === 9) {
      this.session = null
      return Uint8Array.of(0)
    }
    return Uint8Array.of(7, REASON.STATE)
  }
}

test('CPS_FAST INFO parses limits, treats a refusal as unsupported and waits out busy replies', async () => {
  const radio = new FakeFastRadio({ busy: 2, flags: 5, stageMax: 12 })
  const link = new FastLink(radio.transport)
  const info = await link.info()
  assert.equal(radio.busy, 0)
  assert.deepEqual(info, {
    version: 1, staging: true, writable: false, patch: true, block: 4096, sums: 16, data: 61, read: 64,
    eeSize: 0x10000, flashStart: 0x20000, end: 0x40000, base: 0x910000, stageMax: 12,
  })

  const refused = new FastLink({ request: async () => Uint8Array.of(7, 4) })
  assert.equal(await refused.info(), null)
  const short = new FastLink({ request: async () => Uint8Array.of(0, 1, 0) })
  assert.equal(await short.info(), null)
})

test('CPS_FAST SUMS parses blank masks and CRCs, groups chunks and reports RANGE refusals', async () => {
  const radio = new FakeFastRadio({ sums: 2 })
  const block = patternBlock(7)
  radio.memory.set(block, 0x2000)
  radio.memory.set(patternBlock(8), 0x4000)
  const link = new FastLink(radio.transport)
  await link.info()
  const sums = await link.sums(0x1000, 4)
  assert.deepEqual(radio.sumsRequests, [[0x1000, 2], [0x3000, 2]])
  assert.deepEqual(sums.map((s) => s.addr), [0x1000, 0x2000, 0x3000, 0x4000])
  assert.deepEqual(sums.map((s) => s.blank), [true, false, true, false])
  assert.equal(sums[1].crc, crc32(block))
  assert.equal(sums[0].crc, BLANK_CRC)

  const refused = new FakeFastRadio({ refuse: new Set([0x4000]) })
  const link2 = new FastLink(refused.transport)
  await link2.info()
  await assert.rejects(link2.sums(0x3000, 2), (error) => error instanceof FastError && error.status === 7 && error.reason === REASON.RANGE)
})

test('CPS_FAST READ reassembles multi-chunk LZ4 streams, handles blank blocks and retries a bad CRC', async () => {
  const radio = new FakeFastRadio({ read: 64, badReadOnce: 1 })
  const block = patternBlock(3)
  radio.memory.set(block, 0x5000)
  const link = new FastLink(radio.transport)
  await link.info()
  const read = await link.read(0x5000)
  assert.deepEqual(read, block)
  assert.ok(radio.memory.subarray(0x5000, 0x6000).every((b) => b === 0xff) === false)
  assert.deepEqual(await link.read(0x3000), new Uint8Array(BLOCK).fill(0xff))

  const broken = new FakeFastRadio({ read: 64 })
  broken.transport.request = async (payload) => {
    if (payload[0] === 2) {
      const head = new Uint8Array(15)
      head[4] = 1; put16(head, 5, 3); put32(head, 7, 0x12345678)
      return Uint8Array.of(0, ...head, 9, 9, 9)
    }
    return broken.handle(payload)
  }
  const link2 = new FastLink(broken.transport)
  await link2.info()
  await assert.rejects(link2.read(0), (error) => error instanceof FastError && error.what === 'read')
})

test('CPS_FAST direct write sends LZ4 blocks and blank blocks, and verifies the radio memory', async () => {
  const radio = new FakeFastRadio()
  const link = new FastLink(radio.transport)
  await link.info()
  const block = Uint8Array.from({ length: BLOCK }, (_, index) => index % 16)
  await link.begin(false)
  const sent = await link.write(0x1000, block, null)
  await link.write(0x2000, new Uint8Array(BLOCK).fill(0xff), null)
  await link.commit()
  assert.ok(sent > 0 && sent < BLOCK)
  assert.deepEqual(radio.memory.slice(0x1000, 0x2000), block)
  assert.deepEqual(radio.memory.slice(0x2000, 0x3000), new Uint8Array(BLOCK).fill(0xff))
  assert.deepEqual(radio.formats, [1, 2])
  assert.ok(radio.datas.every((n) => n <= 61), 'every DATA chunk stays inside the radio limit')
})

test('CPS_FAST write sends a shorter patch against the radio block and falls back to plain LZ4 when refused', async () => {
  const original = patternBlock(23)
  const edited = original.slice()
  edited[100] ^= 0x55; edited[2000] ^= 0xaa; edited[3000] ^= 0x0f

  const radio = new FakeFastRadio()
  radio.memory.set(original, 0x1000)
  const link = new FastLink(radio.transport)
  await link.info()
  await link.begin(false)
  const sent = await link.write(0x1000, edited, original)
  await link.commit()
  assert.deepEqual(radio.formats, [3])
  assert.equal(link.patched, 1)
  assert.ok(sent < 128, `patch stream is short (${sent} bytes)`)
  assert.deepEqual(radio.memory.slice(0x1000, 0x2000), edited)

  const refusing = new FakeFastRadio()
  refusing.memory.set(original, 0x1000)
  refusing.rejectPatchOnce = true
  const link2 = new FastLink(refusing.transport)
  await link2.info()
  await link2.begin(false)
  await link2.write(0x1000, edited, original)
  await link2.commit()
  assert.deepEqual(refusing.formats, [3, 1], 'the radio first saw a patch, then the whole block')
  assert.equal(link2.patched, 0)
  assert.deepEqual(refusing.memory.slice(0x1000, 0x2000), edited)
})

test('CPS_FAST staged writes wait for STATUS to reach done and report a failed commit', async () => {
  const radio = new FakeFastRadio({ commitPolls: 3 })
  const link = new FastLink(radio.transport)
  const info = await link.info()
  assert.equal(info.staging, true)
  const block = patternBlock(31)
  const stageMax = await link.begin(true)
  assert.equal(stageMax, 4)
  await link.write(0x1000, block, null)
  await link.commit()
  let state
  for (;;) {
    state = await link.status()
    if (state.state === 4 || state.state === 5) break
  }
  assert.equal(state.state, 4)
  assert.equal(state.mode, 1)
  assert.equal(state.blocks, 1)
  assert.equal(state.copied, 1)
  assert.ok(radio.statusPolls >= 2)
  assert.deepEqual(radio.memory.slice(0x1000, 0x2000), block)

  const failing = new FakeFastRadio()
  failing.handle = ((original) => (payload) => {
    if (payload[0] === 8) return Uint8Array.of(0, 5, 1, 1, 0, 0, 0, 9)
    return original(payload)
  })(failing.handle.bind(failing))
  const link2 = new FastLink(failing.transport)
  await link2.info()
  await link2.begin(true)
  await link2.write(0x1000, block, null)
  await link2.commit()
  const failedState = await link2.status()
  assert.equal(failedState.state, 5)
  assert.equal(failedState.reason, 9)
})