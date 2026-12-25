// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blankCodeplug, decodeCodeplug, encodeCodeplug } from '../src/lib/cps/codeplug.ts'
import { AREA1, AREA2, IDDB_END, createIddbImage, readIddb, writeIddb } from '../src/lib/cps/iddb.ts'
import { KV_ADDR, KV_SIZE, KEYS, decodeArea, getKey, getValue, putArea, putKeys, setValue } from '../src/lib/cps/kv.ts'
import { Ld6100CpsSession } from '../src/lib/cps/serial.ts'

const EEPROM_BASE = 0x910000
const READ_RANGES = [[0x00080, 0x06060], [0x07500, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60]]
// the write allowlist: general settings (0xE0..0x108) and the RFKV settings area (0xE000..0xEFFF) are included
const WRITE_RANGES = [[0x00080, 0x0604b], [0x07500, 0x07524], [0x07538, 0x07540], [0x07560, 0x07590], [0x07600, 0x0b000], [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60]]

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

function fakeRadioPort({ board = 'ld6100' } = {}) {
  const memory = new Uint8Array(0x1000000).fill(0xff)
  memory[EEPROM_BASE + 0x7000] = 0x33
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
  const port = {
    readable: new ReadableStream({ start(value) { controller = value } }),
    writable: new WritableStream({
      write(request) {
        if (request[0] === 0xa5 && request[1] === 0x5a) {
          const command = request[2]
          const sequence = request[3]
          if (command === 0x02) {
            const version = new TextEncoder().encode(`board=${board}\nfeatures=DEBUGLINK,HOSTLINK,CPS_FAST\ngit=test\n`)
            controller.enqueue(debugReply(0x82, sequence, Uint8Array.of(0, ...version)))
            return
          }
          if (command === 0x0b) {
            const chip = new Uint8Array(28)
            chip.set(Uint8Array.from({ length: 12 }, (_, index) => index + uidMarker), 6)
            controller.enqueue(debugReply(0x8b, sequence, Uint8Array.of(0, ...chip)))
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
  return { port, memory, writes, reloads: () => reloads, changeUid(value) { uidMarker = value } }
}

test('LD-6100 CPS reads, writes only allowlisted changes, and verifies read-back', async () => {
  const fake = fakeRadioPort({ board: 'Linton LD-6100' })
  const { session, radio } = await Ld6100CpsSession.connect(fake.port)
  try {
    assert.equal(radio.board, 'Linton LD-6100')
    const codeplug = await session.readCodeplug()
    assert.equal(codeplug.channels[0].name, 'Radio Channel')
    const protectedAddresses = [0x000e0, 0x0604b, 0x07000, 0x07524, 0x07540, 0x07590, 0x0d000, 0x0f000, 0x50000]
    const protectedBefore = protectedAddresses.map((address) => fake.memory[EEPROM_BASE + address])
    codeplug.channels[0].name = 'Edited Channel'
    for (const address of protectedAddresses) codeplug.bytes[address] ^= 0x01
    await session.writeCodeplug(codeplug)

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

test('LD-6100 CPS keepIdentity keeps the radio name, DMR ID, and boot text while writing other edits', async () => {
  const fake = fakeRadioPort()
  const seed = blankCodeplug()
  const identity = { radioName: 'Radio1', dmrId: 4600001, bootLine1: 'HELLO', bootLine2: 'WORLD' }
  Object.assign(seed.general, identity)
  const seedBytes = encodeCodeplug(seed)
  for (const [start, end] of [[0x00e0, 0x0108], [0x7540, 0x7560]]) fake.memory.set(seedBytes.subarray(start, end), EEPROM_BASE + start)
  const { session } = await Ld6100CpsSession.connect(fake.port)
  try {
    const codeplug = await session.readCodeplug()
    assert.equal(codeplug.general.radioName, 'Radio1')
    assert.equal(codeplug.general.dmrId, 4600001)
    codeplug.channels[0].name = 'Kept Identity'
    codeplug.general.radioName = 'Other1'
    codeplug.general.dmrId = 9999999
    codeplug.general.bootLine1 = 'HACKED'
    await session.writeCodeplug(codeplug, undefined, { keepIdentity: true })

    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.channels[0].name, 'Kept Identity')
    assert.equal(result.general.radioName, 'Radio1')
    assert.equal(result.general.dmrId, 4600001)
    assert.equal(result.general.bootLine1, 'HELLO')
    assert.equal(result.general.bootLine2, 'WORLD')
    assert.equal(codeplug.general.radioName, 'Radio1')
    assert.equal(codeplug.general.dmrId, 4600001)
    assert.equal(codeplug.general.bootLine1, 'HELLO')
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
