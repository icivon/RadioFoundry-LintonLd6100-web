// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blankCodeplug, decodeCodeplug, encodeCodeplug } from '../src/lib/cps/codeplug.ts'
import { Ld6100CpsSession } from '../src/lib/cps/serial.ts'

const EEPROM_BASE = 0x910000
const READ_RANGES = [[0x00080, 0x06060], [0x07500, 0x0b000], [0x20000, 0x211a0], [0x9b000, 0xaee60]]
const WRITE_RANGES = [[0x00080, 0x000e0], [0x000ec, 0x0604b], [0x07500, 0x07524], [0x07538, 0x07540], [0x07560, 0x07590], [0x07600, 0x0b000], [0x20000, 0x211a0], [0x9b000, 0xaee60]]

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
        if (request[0] === 0x43) { controller.enqueue(Uint8Array.of(0x2d)); return }
        throw new Error(`unexpected CPS request ${[...request].join(',')}`)
      },
    }),
    async open() {},
    async close() {},
    getInfo() { return { usbVendorId: 0x1a86, usbProductId: 0x7523 } },
  }
  return { port, memory, writes, changeUid(value) { uidMarker = value } }
}

test('LD-6100 CPS reads, writes only allowlisted changes, and verifies read-back', async () => {
  const fake = fakeRadioPort({ board: 'Linton LD-6100' })
  const { session, radio } = await Ld6100CpsSession.connect(fake.port)
  try {
    assert.equal(radio.board, 'Linton LD-6100')
    const codeplug = await session.readCodeplug()
    assert.equal(codeplug.channels[0].name, 'Radio Channel')
    const protectedAddresses = [0x000e0, 0x0604b, 0x07000, 0x07524, 0x07540, 0x07590, 0x0e000, 0x50000]
    const protectedBefore = protectedAddresses.map((address) => fake.memory[EEPROM_BASE + address])
    codeplug.channels[0].name = 'Edited Channel'
    for (const address of protectedAddresses) codeplug.bytes[address] ^= 0x01
    await session.writeCodeplug(codeplug)

    const result = decodeCodeplug(fake.memory.slice(EEPROM_BASE, EEPROM_BASE + 0x120000))
    assert.equal(result.channels[0].name, 'Edited Channel')
    protectedAddresses.forEach((address, index) => assert.equal(fake.memory[EEPROM_BASE + address], protectedBefore[index]))
    assert.ok(fake.writes.length > 0)
    for (const [address, length] of fake.writes) {
      assert.ok(WRITE_RANGES.some(([start, end]) => address >= EEPROM_BASE + start && address + length <= EEPROM_BASE + end), `write escaped allowlist at 0x${address.toString(16)}`)
    }
  } finally {
    await session.close()
  }
})

test('LD-6100 CPS refuses another board and a changed radio UID', async () => {
  const wrongRadio = fakeRadioPort({ board: 'dm1701' })
  await assert.rejects(Ld6100CpsSession.connect(wrongRadio.port), /不是 LD-6100/)

  const changedRadio = fakeRadioPort()
  const { session } = await Ld6100CpsSession.connect(changedRadio.port)
  try {
    const codeplug = await session.readCodeplug()
    codeplug.channels[0].name = 'Must Not Write'
    changedRadio.changeUid(0x20)
    await assert.rejects(session.writeCodeplug(codeplug), /与读取基线不一致/)
    assert.equal(changedRadio.writes.length, 0)
  } finally {
    await session.close()
  }
})
