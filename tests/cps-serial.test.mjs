// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blankCodeplug, decodeCodeplug, encodeCodeplug } from '../src/lib/cps/codeplug.ts'
import { AREA1, AREA2, IDDB_END, createIddbImage, readIddb, writeIddb } from '../src/lib/cps/iddb.ts'
import { KV_ADDR, KV_SIZE, KEYS, decodeArea, getKey, getValue, putArea, putKeys, setValue } from '../src/lib/cps/kv.ts'
import { Ld6100CpsSession } from '../src/lib/cps/serial.ts'
import { crc32 } from '../src/lib/flasher/bytes.ts'
import { decodeBlock, encodeBlock } from '../src/lib/flasher/lz4.ts'

const EEPROM_BASE = 0x910000
const READ_RANGES = [[0x00080, 0x06060], [0x07500, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60]]
// the write allowlist: general settings (0xE0..0x108), boot text (0x7540..0x755F) and the RFKV settings area
// (0xE000..0xEFFF) are included
const WRITE_RANGES = [[0x00080, 0x0604b], [0x07500, 0x07524], [0x07538, 0x07590], [0x07600, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60]]

function crc16(bytes) {
  let crc = 0xffff
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? (crc << 1 ^ 0x1021) & 0xffff : crc << 1 & 0xffff
  }
  return crc
}

function debugReply(command, sequence, payload) {
  const body = Uint8Array.of(command, sequence, payload.length & 0xff, payload.length >>> 8, ...payload)
  const crc = crc16(body)
  return Uint8Array.of(0xa5, 0x5a, ...body, crc & 0xff, crc >>> 8)
}

function fakeRadioPort({ board = 'ld6100', fast = false } = {}) {
  const memory = new Uint8Array(0x1000000).fill(0xff)
  memory[EEPROM_BASE + 0x7000] = 0x33
  const fastWrites = []
  const fastSessions = []
  const fastFormats = []
  let fastSession = null
  let fastPending = null
  const fastEnabled = fast === true || fast === 'unsupported'
  const image = blankCodeplug()
  image.channels.push({ number: 1, name: 'Radio Channel', rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', power: 0, rxTone: '', txTone: '' })
  const packed = encodeCodeplug(image)
  for (const [start, end] of READ_RANGES) memory.set(packed.subarray(start, end), EEPROM_BASE + start)

  const writes = []
  let controller
  let pendingSector = -1
  let sectorBytes = null
  let uidMarker = 1
  let reloads = 0
  const successful = (request) => controller.enqueue(request.slice(0, 2))
  const u16at = (bytes, offset) => bytes[offset] | (bytes[offset + 1] << 8)
  const u32at = (bytes, offset) => (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
  const put16at = (bytes, offset, value) => { bytes[offset] = value & 0xff; bytes[offset + 1] = (value >>> 8) & 0xff }
  const put32at = (bytes, offset, value) => { bytes[offset] = value & 0xff; bytes[offset + 1] = (value >>> 8) & 0xff; bytes[offset + 2] = (value >>> 16) & 0xff; bytes[offset + 3] = (value >>> 24) & 0xff }
  const fastBlock = (addr) => memory.subarray(EEPROM_BASE + addr, EEPROM_BASE + addr + 4096)
  const fastReply = (...parts) => {
    const arrays = parts.map((part) => (part instanceof Uint8Array ? part : Uint8Array.from(part)))
    const out = new Uint8Array(arrays.reduce((size, part) => size + part.length, 0))
    let at = 0
    for (const part of arrays) { out.set(part, at); at += part.length }
    return out
  }
  function handleFast(p) {
    if (fast === 'unsupported') return fastReply([7, 4])
    const op = p[0]
    if (op === 0) { // INFO
      const info = new Uint8Array(26)
      info[0] = 1; info[1] = 7
      put16at(info, 2, 4096); info[4] = 16; info[5] = 61; put16at(info, 6, 1000)
      put32at(info, 8, 0x10000); put32at(info, 12, 0x20000); put32at(info, 16, 0x120000); put32at(info, 20, EEPROM_BASE); put16at(info, 24, 64)
      return fastReply([0], info)
    }
    if (op === 1) { // SUMS
      const addr = u32at(p, 1), count = p[5]
      const data = new Uint8Array(7 + 4 * count)
      put32at(data, 0, addr); data[4] = count
      let mask = 0
      for (let k = 0; k < count; k++) {
        const at = addr + k * 4096
        if (at < 0 || at + 4096 > 0x120000) return fastReply([7, 1])
        const block = fastBlock(at)
        if (block.every((x) => x === 0xff)) mask |= 1 << k
        put32at(data, 7 + 4 * k, crc32(block))
      }
      put16at(data, 5, mask)
      return fastReply([0], data)
    }
    if (op === 2) { // READ
      const addr = u32at(p, 1), offset = u16at(p, 5)
      if (addr < 0 || addr + 4096 > 0x120000) return fastReply([7, 1])
      const block = fastBlock(addr)
      const head = new Uint8Array(14)
      put32at(head, 0, addr)
      if (block.every((x) => x === 0xff)) {
        head[4] = 2; put32at(head, 7, 0xf154670a); put16at(head, 11, offset)
        return fastReply([0], head)
      }
      const stream = encodeBlock(block)
      head[4] = 1; put16at(head, 5, stream.length); put32at(head, 7, crc32(block)); put16at(head, 11, offset)
      return fastReply([0], head, stream.subarray(offset, offset + 1000))
    }
    if (op === 3) { // BEGIN
      fastSession = { staged: p[1] === 1, blocks: new Map() }
      fastSessions.push(p[1] === 1)
      return fastReply([0, 64, 0])
    }
    if (op === 4) { // BLOCK
      const addr = u32at(p, 1), format = p[5]
      if (!fastSession) return fastReply([7, 6])
      if (addr < 0 || addr + 4096 > 0x120000) return fastReply([7, 1])
      fastPending = { addr, format, crc: u32at(p, 8), baseCrc: format === 3 ? u32at(p, 12) : 0, data: new Uint8Array(0) }
      fastFormats.push(format)
      return fastReply([0])
    }
    if (op === 5) { // DATA
      if (!fastPending) return fastReply([7, 6])
      const offset = u16at(p, 1), part = p.subarray(3)
      if (offset !== fastPending.data.length) return fastReply([7, 8])
      const grown = new Uint8Array(fastPending.data.length + part.length)
      grown.set(fastPending.data); grown.set(part, fastPending.data.length)
      fastPending.data = grown
      return fastReply([0, grown.length & 0xff, grown.length >>> 8])
    }
    if (op === 6) { // END
      if (!fastPending) return fastReply([7, 6])
      let block
      try {
        if (fastPending.format === 2) block = new Uint8Array(4096).fill(0xff)
        else if (fastPending.format === 3) {
          const base = fastBlock(fastPending.addr)
          if (crc32(base) !== fastPending.baseCrc) return fastReply([7, 10])
          block = decodeBlock(fastPending.data, 4096, base)
        } else block = decodeBlock(fastPending.data, 4096)
      } catch { return fastReply([7, 8]) }
      if (crc32(block) !== fastPending.crc) return fastReply([7, 7])
      if (fastSession.staged) fastSession.blocks.set(fastPending.addr, block)
      else { memory.set(block, EEPROM_BASE + fastPending.addr); fastWrites.push(fastPending.addr) }
      fastPending = null
      return fastReply([0])
    }
    if (op === 7) { // COMMIT
      if (!fastSession) return fastReply([7, 6])
      if (fastSession.staged) for (const [addr, block] of fastSession.blocks) { memory.set(block, EEPROM_BASE + addr); fastWrites.push(addr) }
      fastSession = null
      return fastReply([0])
    }
    if (op === 8) { // STATUS
      return fastReply([0, 4, 1, 0, 0, 0, 0, 0])
    }
    if (op === 9) { fastSession = null; fastPending = null; return fastReply([0]) }
    return fastReply([7, 6])
  }
  const port = {
    readable: new ReadableStream({ start(value) { controller = value } }),
    writable: new WritableStream({
      write(request) {
        if (request[0] === 0xa5 && request[1] === 0x5a) {
          const command = request[2]
          const sequence = request[3]
          if (command === 0x02) {
            const version = new TextEncoder().encode(`board=${board}\nfeatures=DEBUGLINK,HOSTLINK${fastEnabled ? ',CPS_FAST' : ''}\ngit=test\n`)
            controller.enqueue(debugReply(0x82, sequence, Uint8Array.of(0, ...version)))
            return
          }
          if (command === 0x0b) {
            const chip = new Uint8Array(28)
            chip.set(Uint8Array.from({ length: 12 }, (_, index) => index + uidMarker), 6)
            controller.enqueue(debugReply(0x8b, sequence, Uint8Array.of(0, ...chip)))
            return
          }
          if (command === 0x1c && fastEnabled) {
            const length = request[4] | (request[5] << 8)
            const payload = request.subarray(6, 6 + length)
            controller.enqueue(debugReply(0x9c, sequence, handleFast(payload)))
            return
          }
          throw new Error(`unexpected debug-link command ${command}`)
        }
        if (request[0] === 0x52 && request[1] === 1) {
          const address = (request[2] * 0x1000000 + request[3] * 0x10000 + request[4] * 256 + request[5]) >>> 0
          const length = request[6] * 256 + request[7]
          const data = memory.subarray(address, address + length)
          controller.enqueue(Uint8Array.of(0x52, data.length >>> 8, data.length & 0xff, ...data))
          return
        }
        if (request[0] === 0x58 && request[1] === 1) {
          pendingSector = (request[2] * 65536 + request[3] * 256 + request[4]) * 4096
          sectorBytes = memory.slice(pendingSector, pendingSector + 4096)
          successful(request)
          return
        }
        if (request[0] === 0x58 && request[1] === 2) {
          const address = (request[2] * 0x1000000 + request[3] * 0x10000 + request[4] * 256 + request[5]) >>> 0
          const length = request[6] * 256 + request[7]
          sectorBytes.set(request.subarray(8), address - pendingSector)
          writes.push([address, length])
          successful(request)
          return
        }
        if (request[0] === 0x58 && request[1] === 3 && sectorBytes) {
          memory.set(sectorBytes, pendingSector)
          sectorBytes = null
          successful(request)
          return
        }
        if (request[0] === 0x43) { if (request[1] === 5) reloads++; controller.enqueue(Uint8Array.of(0x2d)); return }
        throw new Error(`unexpected CPS request ${[...request].join(',')}`)
      },
    }),
    async open() {},
    async close() {},
    getInfo() { return { usbVendorId: 0x1a86, usbProductId: 0x7523 } },
  }
  return { port, memory, writes, reloads: () => reloads, changeUid(value) { uidMarker = value }, fastWrites, fastSessions, fastFormats }
}

test('LD-6100 CPS reads, writes only allowlisted changes, and verifies read-back', async () => {
  const fake = fakeRadioPort({ board: 'Linton LD-6100' })
  const { session, radio } = await Ld6100CpsSession.connect(fake.port)
  try {
    assert.equal(radio.board, 'Linton LD-6100')
    const codeplug = await session.readCodeplug()
    assert.equal(session.transport, 'CPS')
    assert.equal(codeplug.channels[0].name, 'Radio Channel')
    const protectedAddresses = [0x000e0, 0x0604b, 0x07000, 0x07524, 0x07540, 0x07590, 0x0d000, 0x0f000, 0x50000]
    const protectedBefore = protectedAddresses.map((address) => fake.memory[EEPROM_BASE + address])
    codeplug.channels[0].name = 'Edited Channel'
    for (const address of protectedAddresses) codeplug.bytes[address] ^= 0x01
    await session.writeCodeplug(codeplug)
    assert.equal(session.transport, 'CPS')

    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.channels[0].name, 'Edited Channel')
    protectedAddresses.forEach((address, index) => assert.equal(fake.memory[EEPROM_BASE + address], protectedBefore[index]))
    assert.ok(fake.writes.length > 0)
    assert.ok(fake.reloads() >= 1, 'codeplug write ends with a C 5 reload')
    for (const [address, length] of fake.writes) {
      assert.ok(WRITE_RANGES.some(([start, end]) => address >= EEPROM_BASE + start && address + length <= EEPROM_BASE + end), `write escaped allowlist at 0x${address.toString(16)}`)
    }
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS write preview summarizes allowlisted changes without programming the radio', async () => {
  const fake = fakeRadioPort()
  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const codeplug = await session.readCodeplug()
    const unchanged = await session.previewCodeplugWrite(codeplug, { keepIdentity: true })
    assert.equal(unchanged.noChanges, true)
    assert.equal(unchanged.changedBytes, 0)
    assert.deepEqual(unchanged.blocks, [])

    codeplug.channels[0].name = 'Preview Only'
    const before = fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000)
    const kept = await session.previewCodeplugWrite(codeplug, { keepIdentity: true })
    assert.equal(kept.noChanges, false)
    assert.ok(kept.areas.channels > 0)
    assert.equal(kept.areas.general, 0)
    assert.equal(kept.keepIdentity, true)
    assert.ok(kept.blocks.length > 0)
    assert.equal(fake.writes.length, 0, 'preview must not write to the radio')
    assert.deepEqual(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000), before)

    codeplug.general.radioName = 'Other1'
    const edited = await session.previewCodeplugWrite(codeplug, { keepIdentity: true })
    assert.ok(edited.areas.general > 0, 'an edited radio name is included even with keepIdentity enabled')
    assert.ok(edited.changedBytes > kept.changedBytes)
    assert.equal(edited.keepIdentity, true)
    assert.equal(fake.writes.length, 0, 'preview must not write to the radio')

    const replaced = await session.previewCodeplugWrite(codeplug, { keepIdentity: false })
    assert.ok(replaced.areas.general > 0)
    assert.equal(replaced.keepIdentity, false)
    assert.equal(fake.writes.length, 0)
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS refuses another board and a changed radio UID', async () => {
  const wrongRadio = fakeRadioPort({ board: 'dm1701' })
  await assert.rejects(Ld6100CpsSession.connect(wrongRadio.port), /not LD-6100/)

  const changedRadio = fakeRadioPort()
  const { session } = await Ld6100CpsSession.connect(changedRadio.port)
  try {
    const codeplug = await session.readCodeplug()
    codeplug.channels[0].name = 'Must Not Write'
    changedRadio.changeUid(0x20)
    await assert.rejects(session.writeCodeplug(codeplug), /differs from the read baseline/)
    assert.equal(changedRadio.writes.length, 0)
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS writes General settings edited by the user, including identity and boot text', async () => {
  const fake = fakeRadioPort()
  const seed = blankCodeplug()
  const identity = { radioName: 'Radio1', dmrId: 4600001, groupHang: 2, privateHang: 3, bootLine1: 'HELLO', bootLine2: 'WORLD' }
  Object.assign(seed.general, identity)
  const seedBytes = encodeCodeplug(seed)
  for (const [start, end] of [[0x00e0, 0x0108], [0x7540, 0x7560]]) fake.memory.set(seedBytes.subarray(start, end), EEPROM_BASE + start)
  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const codeplug = await session.readCodeplug()
    assert.equal(codeplug.general.radioName, 'Radio1')
    assert.equal(codeplug.general.dmrId, 4600001)
    codeplug.general.radioName = 'Edited1'
    codeplug.general.dmrId = 4609999
    codeplug.general.groupHang = 9
    codeplug.general.privateHang = 8
    codeplug.general.bootLine1 = 'NEW BOOT 1'
    codeplug.general.bootLine2 = 'NEW BOOT 2'
    await session.writeCodeplug(codeplug, undefined, { keepIdentity: true })

    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.general.radioName, 'Edited1')
    assert.equal(result.general.dmrId, 4609999)
    assert.equal(result.general.groupHang, 9)
    assert.equal(result.general.privateHang, 8)
    assert.equal(result.general.bootLine1, 'NEW BOOT 1')
    assert.equal(result.general.bootLine2, 'NEW BOOT 2')
    assert.equal(codeplug.general.radioName, 'Edited1')
    assert.equal(codeplug.general.bootLine1, 'NEW BOOT 1')
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS keepIdentity keeps unedited identity from a local codeplug file', async () => {
  const fake = fakeRadioPort()
  const seed = blankCodeplug()
  const identity = { radioName: 'Radio1', dmrId: 4600001, bootLine1: 'HELLO', bootLine2: 'WORLD' }
  Object.assign(seed.general, identity)
  const seedBytes = encodeCodeplug(seed)
  for (const [start, end] of [[0x00e0, 0x0108], [0x7540, 0x7560]]) fake.memory.set(seedBytes.subarray(start, end), EEPROM_BASE + start)
  for (let i = 0x7540 + 5; i < 0x7540 + 16; i++) fake.memory[EEPROM_BASE + i] = 0x00
  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    await session.readCodeplug()
    const file = blankCodeplug()
    Object.assign(file.general, { radioName: 'Other1', dmrId: 9999999, bootLine1: 'HACKED', bootLine2: 'FILE' })
    file.channels.push({ number: 1, name: 'File Channel', rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', power: 0, rxTone: '', txTone: '' })
    const fileDoc = decodeCodeplug(encodeCodeplug(file))
    await session.writeCodeplug(fileDoc, undefined, { keepIdentity: true })

    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.channels[0].name, 'File Channel')
    assert.equal(result.general.radioName, 'Radio1')
    assert.equal(result.general.dmrId, 4600001)
    assert.equal(result.general.bootLine1, 'HELLO')
    assert.equal(result.general.bootLine2, 'WORLD')
    assert.equal(fileDoc.general.radioName, 'Radio1')
    assert.equal(fileDoc.general.bootLine1, 'HELLO')
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS re-reads and merges the RFKV settings area before a differential write', async () => {
  const fake = fakeRadioPort()
  const seed = blankCodeplug()
  assert.equal(putKeys(seed.bytes, { arsServer: 100, callEndTone: false }), true)
  const unknown = Uint8Array.of(0xde, 0xad, 0xbe, 0xef)
  assert.equal(putArea(seed.bytes, setValue(decodeArea(seed.bytes).entries, 0x0401, unknown)), true)
  const seedBytes = encodeCodeplug(seed)
  fake.memory.set(seedBytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE), EEPROM_BASE + KV_ADDR)
  const row = (name) => KEYS.find((entry) => entry.name === name)

  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const codeplug = await session.readCodeplug()
    let area = decodeArea(codeplug.bytes)
    assert.equal(area.state, 'valid')
    assert.equal(getKey(area.entries, row('arsServer')), 100)
    assert.equal(getKey(area.entries, row('callEndTone')), false)
    assert.deepEqual(getValue(area.entries, 0x0401), unknown)

    // radio menu changes after the read: ARS 200 and battery tone on
    const changed = seedBytes.slice()
    assert.equal(putKeys(changed, { arsServer: 200, batteryTone: true }), true)
    fake.memory.set(changed.subarray(KV_ADDR, KV_ADDR + KV_SIZE), EEPROM_BASE + KV_ADDR)

    // editor changes: ARS 300 (same key as the radio menu change), call end tone on, TX denied tone on
    assert.equal(putKeys(codeplug.bytes, { arsServer: 300, callEndTone: true, txDenyTone: true }), true)
    await session.writeCodeplug(codeplug)

    const radioImage = fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000)
    area = decodeArea(radioImage)
    assert.equal(area.state, 'valid')
    assert.equal(getKey(area.entries, row('arsServer')), 300)
    assert.equal(getKey(area.entries, row('callEndTone')), true)
    assert.equal(getKey(area.entries, row('batteryTone')), true)
    assert.equal(getKey(area.entries, row('txDenyTone')), true)
    assert.equal(getKey(area.entries, row('ipGateway')), null)
    assert.deepEqual(getValue(area.entries, 0x0401), unknown)
    assert.ok(fake.writes.length > 0)
    for (const [address, length] of fake.writes) {
      assert.ok(address >= EEPROM_BASE + KV_ADDR && address + length <= EEPROM_BASE + KV_ADDR + KV_SIZE, `settings write escaped its sector at 0x${address.toString(16)}`)
    }
    assert.ok(fake.reloads() >= 1)

    // a newer radio area stays read-only on the next write
    const newer = fake.memory.slice(EEPROM_BASE + KV_ADDR, EEPROM_BASE + KV_ADDR + KV_SIZE)
    newer[4] = 2
    fake.memory.set(newer, EEPROM_BASE + KV_ADDR)
    const newerBefore = fake.memory.slice(EEPROM_BASE + KV_ADDR, EEPROM_BASE + KV_ADDR + KV_SIZE)
    const writesBefore = fake.writes.length
    assert.equal(putKeys(codeplug.bytes, { callEndTone: false }), true)
    await session.writeCodeplug(codeplug)
    assert.deepEqual(fake.memory.slice(EEPROM_BASE + KV_ADDR, EEPROM_BASE + KV_ADDR + KV_SIZE), newerBefore)
    assert.equal(fake.writes.length, writesBefore)
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS uses CPS_FAST staged blocks and patches for codeplug reads and writes', async () => {
  const fake = fakeRadioPort({ fast: true })
  const seed = blankCodeplug()
  seed.channels.push({ number: 1, name: 'Radio Channel', rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', power: 0, rxTone: '', txTone: '' })
  Object.assign(seed.general, { radioName: 'Radio1', dmrId: 4600001, bootLine1: 'HELLO', bootLine2: 'WORLD' })
  fake.memory.set(encodeCodeplug(seed), EEPROM_BASE)
  fake.memory[EEPROM_BASE + 0x7000] = 0x33
  const protectedAddresses = [0x000e0, 0x0604b, 0x07000, 0x07524, 0x07540, 0x07590, 0x0d000, 0x0f000, 0x50000]
  const before = protectedAddresses.map((address) => fake.memory[EEPROM_BASE + address])

  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const codeplug = await session.readCodeplug()
    assert.equal(session.transport, 'CPS_FAST')
    assert.equal(codeplug.channels[0].name, 'Radio Channel')
    assert.equal(codeplug.general.radioName, 'Radio1')
    // a changed block whose fast CRC doesn't match the first read is re-read through READ
    fake.memory[EEPROM_BASE + 0x03000 + 0x100] ^= 0x01
    codeplug.bytes[0x03000 + 0x100] ^= 0x01
    codeplug.channels[0].name = 'Fast Channel'
    for (const address of protectedAddresses) codeplug.bytes[address] ^= 0x01
    await session.writeCodeplug(codeplug, undefined, { keepIdentity: true })
    assert.equal(session.transport, 'CPS_FAST')

    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.channels[0].name, 'Fast Channel')
    assert.equal(result.general.radioName, 'Radio1')
    assert.equal(result.general.dmrId, 4600001)
    assert.equal(result.general.bootLine1, 'HELLO')
    assert.equal(result.general.bootLine2, 'WORLD')
    protectedAddresses.forEach((address, index) => assert.equal(fake.memory[EEPROM_BASE + address], before[index]))
    assert.equal(fake.writes.length, 0, 'no open-firmware CPS sector writes on the fast path')
    assert.ok(fake.fastWrites.length > 0)
    for (const address of fake.fastWrites) {
      assert.ok(WRITE_RANGES.some(([start, end]) => address < end && address + 4096 > start), `fast write escaped the write range blocks at 0x${address.toString(16)}`)
    }
    assert.ok(fake.fastSessions.length >= 1 && fake.fastSessions.at(-1) === true, 'fast write starts a staged session when the radio supports it')
    assert.ok(fake.fastFormats.includes(3), 'changed blocks go as patches against the radio block')
    assert.ok(fake.reloads() >= 1, 'fast codeplug write ends with a C 5 reload')
    assert.equal(codeplug.general.radioName, 'Radio1')
    assert.equal(decodeCodeplug(codeplug.bytes).channels[0].name, 'Fast Channel')
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS falls back to the open-firmware CPS path when CPS_FAST INFO is refused', async () => {
  const fake = fakeRadioPort({ fast: 'unsupported' })
  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const codeplug = await session.readCodeplug()
    assert.equal(session.transport, 'CPS')
    codeplug.channels[0].name = 'Fallback Channel'
    await session.writeCodeplug(codeplug)
    assert.equal(session.transport, 'CPS')
    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.channels[0].name, 'Fallback Channel')
    assert.equal(fake.fastWrites.length, 0)
    assert.ok(fake.writes.length > 0, 'the CPS sector path performs the write')
    assert.ok(fake.reloads() >= 1)
  } finally {
    await session.close()
  }
})

// memory offset of the ID database image as the fake radio stores it (data flash from 0x910000)
const dataFlash = (fake, start, end) => fake.memory.subarray(EEPROM_BASE + start, EEPROM_BASE + end)

test('LD-6100 CPS reads the ID database (format N) and writes it as format C, only touching IDDB sectors', async () => {
  const fake = fakeRadioPort()
  const seed = createIddbImage()
  writeIddb(seed, [{ id: 4600001, text: 'BA1ABC Zhang San' }], { format: 'N', textLen: 32 })
  fake.memory.set(seed.bytes.subarray(AREA1, AREA1 + 0x40000), EEPROM_BASE + AREA1)

  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const snap = await session.readIddb()
    assert.equal(snap.format, 'N')
    assert.equal(snap.count, 1)
    assert.deepEqual(snap.records, [{ id: 4600001, text: 'BA1ABC Zhang San' }])
    assert.equal(snap.extent, AREA1 + 12 + 27)

    const records = [{ id: 4600001, text: 'BA1ABC Zhang San' }, { id: 4600002, text: 'BA1ABD Li Si' }, { id: 4600100, text: 'BG2LNY Wang Wu' }]
    const res = await session.writeIddb(records, { format: 'C' })
    assert.equal(res.format, 'C')
    assert.equal(res.count, 3)
    assert.ok(res.sectors >= 2, 'header page and data pages are written')
    assert.ok(fake.reloads() >= 1, 'ID database write ends with a C 5 reload')
    const after = readIddb(dataFlash(fake, 0, IDDB_END))
    assert.deepEqual(after, records)
    const cSnap = await session.readIddb()
    assert.equal(cSnap.format, 'C')
    assert.equal(cSnap.count, 3)
    assert.deepEqual(cSnap.records, records)
    // every sector written lies inside the ID database area, and the sector index named the right 4 KB page
    for (const [address, length] of fake.writes) {
      const off = address - EEPROM_BASE
      assert.ok(off >= AREA1 && off + length <= IDDB_END, `IDDB write escaped its area at 0x${off.toString(16)}`)
      assert.equal(Math.floor(off / 4096), Math.floor((off + length - 1) / 4096), 'each data chunk stays inside one 4 KB sector')
    }
    // a second write of the same records changes nothing
    const again = await session.writeIddb(records, { format: 'C' })
    assert.equal(again.sectors, 0)
    const writesBefore = fake.writes.length
    // format C -> N conversion through the session, then back to C
    const conv = await session.writeIddb(records, { format: 'N', textLen: 24 })
    assert.equal(conv.format, 'N')
    assert.ok(conv.sectors > 0 && fake.writes.length > writesBefore)
    const snap2 = await session.readIddb()
    assert.equal(snap2.format, 'N')
    assert.equal(snap2.header.textLen, 24)
    assert.deepEqual(snap2.records, records)
    // an erased header reads as no database
    fake.memory.fill(0xff, EEPROM_BASE + AREA1, EEPROM_BASE + AREA1 + 12)
    const empty = await session.readIddb()
    assert.equal(empty.format, null)
    assert.deepEqual(empty.records, [])
    // writing the database must not have touched anything outside the IDDB areas (e.g. codeplug mirror at 0x7000)
    assert.equal(fake.memory[EEPROM_BASE + 0x7000], 0x33)
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS writes the ID database over CPS_FAST when available, erasing the header block first and verifying blocks', async () => {
  const fake = fakeRadioPort({ fast: true })
  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const empty = await session.readIddb()
    assert.equal(empty.count, 0)
    const records = [{ id: 1000001, text: 'BG2LNY TEST' }, { id: 4600001, text: 'BA1ABC Zhang San' }]
    const res = await session.writeIddb(records, { format: 'N', textLen: 16 })
    assert.equal(res.format, 'N')
    assert.equal(res.count, 2)
    assert.ok(res.sectors >= 1)
    assert.equal(fake.writes.length, 0, 'the CPS X path is not used when CPS_FAST writes the ID database')
    assert.ok(fake.fastWrites.length >= 2)
    assert.equal(fake.fastWrites[0], AREA1, 'the header block is erased first')
    assert.equal(fake.fastWrites[fake.fastWrites.length - 1], AREA1, 'the header block is written last')
    assert.ok(fake.reloads() >= 1)
    assert.deepEqual(readIddb(dataFlash(fake, 0, IDDB_END)), records)
    const again = await session.writeIddb(records, { format: 'N', textLen: 16 })
    assert.equal(again.sectors, 0)
  } finally {
    await session.close()
  }
})
