// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Protocol-core tests for the migrated LD-6100 flasher: LZ4, zip, image checks, backup bundles, the boot ROM
// loader handshake and the HR_C7000 stub protocol against a simulated radio (2 MiB program flash, 16 MiB data flash).

import test from 'node:test'
import assert from 'node:assert/strict'
import { concat, crc32, le32, sha256, u16be, u32be, u32le } from '../src/lib/flasher/bytes.ts'
import { decodeBlock, encodeBlock } from '../src/lib/flasher/lz4.ts'
import { unzip, zip } from '../src/lib/flasher/zip.ts'
import {
  LD6100, LD6100_CODEC_PROFILE, LD6100_STAMP, analyzeProgram, analyzeProgramRegions, checkCalibration, codecSlotFromImage, firmwareWritePlan, inspectFirmware, parseSlot,
  programRestorePlan, verifyCodecSlot,
} from '../src/lib/flasher/ld6100.ts'
import { findStamp, patchStamp, readStamp, stampFor, STAMP_MAGIC } from '../src/lib/flasher/stamp.ts'
import { LD6100_BOARD, ManifestError, devManifest, trustImage, verifyManifest } from '../src/lib/flasher/manifest.ts'
import { loadCodec, memoryCodecStore, saveCodec } from '../src/lib/flasher/codecsave.ts'
import {
  Stub, SECTOR, WRITE_VERSION, romFlagSector, hasRomFlag, univForBoard, univLayout, stubImages, univFits,
} from '../src/lib/flasher/stub.ts'
import { UNIV, LD6100_STUB_BOARD } from '../src/lib/flasher/stub-data.ts'
import { makeBundle, openBundle, bundleName, bundleFolder, describeFirmware, notBundle } from '../src/lib/flasher/backup.ts'
import { Ld6100Flasher } from '../src/lib/flasher/session.ts'

const PROG_BASE = LD6100.progBase
const sum8 = (b) => b.reduce((a, x) => (a + x) & 0xff, 0)
const be32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff)

// A minimal HR_C7000 radio running the universal stub (protocol 7): boot ROM greeting/loader, hello, config, SPI NOR
// on both chip selects, sector sums, streamed sector reads (raw/LZ4/blank), op 0x0E whole-sector writes, timer, reset.
class FakeC7Radio {
  constructor() {
    this.prog = new Uint8Array(0x200000).fill(0xff)
    this.data = new Uint8Array(0x1000000).fill(0xff)
    this.dataWrites = 0
    this.board = 0
    this.flags = 0
    this.wel = { prog: false, data: false }
    this.resetAt = null
    this.linkFrames = 0
    this.failSectorOnce = -1
    this.silent = false
    this.t0 = performance.now()
    this.timerHz = 24000000
    this.mode = 'stub'
    this.romBlocks = 0
    this.loadedAt = null
  }
  isData(args) { return (args & 2) !== 0 }
  // Both flashes are addressed by offsets: the program flash 0..0x200000 (mapped at 0x03000000), the data flash 0..0x1000000
  off(args, addr) { return addr }
  flash(args) { return this.isData(args) ? this.data : this.prog }
  jedec(args) { return this.isData(args) ? [0xef, 0x40, 0x18] : [0xef, 0x40, 0x14] }
  stream(mode = 'stub') {
    const radio = this
    this.mode = mode
    const s = {
      buf: new Uint8Array(0), baud: 115200, lost: false, closed: false, fault: null,
      async write(data) { radio.handle(data, s) },
      clear() { this.buf = new Uint8Array(0) },
      take(n) { const out = this.buf.slice(0, n); this.buf = this.buf.slice(n); return out },
    }
    // the boot ROM greets a moment after the host starts listening
    if (mode === 'rom') setTimeout(() => radio.push(s, Uint8Array.from([0x02, 0x24, 0x00, 0x03])), 30)
    return s
  }
  push(stream, bytes) { stream.buf = concat(stream.buf, bytes) }
  frame(status, payload = new Uint8Array(0)) {
    const body = Uint8Array.from(payload)
    return concat(Uint8Array.of(2, status, body.length >> 8, body.length & 0xff, sum8(body), 3), body)
  }
  handle(data, stream) {
    if (this.silent) return
    const op = data[1]
    if (data[0] !== 2) return
    if (this.mode === 'rom') return this.handleRom(op, data.subarray(4), stream)
    const len = (data[2] << 8) | data[3]
    const payload = data.subarray(6, 6 + len)
    if (data[5] !== 3 || data.length !== 6 + len) return
    this.handleOp(op, payload, stream)
  }
  // Boot ROM frames: 02 op sum 03 payload; answer every command with ROM_ACK 02 05 00 03
  handleRom(op, p, stream) {
    if (op === 0x14) return this.push(stream, Uint8Array.from([2, 5, 0, 3]))
    if (op === 0x18) {
      assert.equal(p.length, 264)
      assert.deepEqual([...p.subarray(4, 8)], [0, 0, 0, 0x40])
      this.romBlocks++
      return this.push(stream, Uint8Array.from([2, 5, 0, 3]))
    }
    if (op === 0x1b) {
      this.loadedAt = u32be(p, 0)
      this.mode = 'stub'
      return this.push(stream, Uint8Array.from([2, 5, 0, 3]))
    }
  }
  handleOp(op, p, stream) {
    const reply = (status, payload) => this.push(stream, this.frame(status, payload))
    const empty = new Uint8Array(0)
    const txAddr = (tx) => (tx[1] << 16) | (tx[2] << 8) | tx[3]
    switch (op) {
      case 0x01: {
        const r = new Uint8Array(43)
        r.set(Buffer.from('C7STUB'), 0)
        r[6] = WRITE_VERSION
        r[7] = 0x04; r[8] = 0x08 // max payload 1032
        r.set(be32(0x10000), 9)
        r[17] = this.board; r[18] = this.flags
        r.set(be32(0x10000), 19); r.set(be32(0x10000 + 8192), 23); r.set(be32(0x12000), 27)
        r.set(be32(0x12000), 31); r.set(be32(0x14000), 35); r.set(be32(0x1111), 39)
        return reply(0x05, r)
      }
      case 0x0d: // CONFIG: latch, key, LED red/green, board, flags
        this.board = p[12]; this.flags = p[13]
        return reply(0x05, empty)
      case 0x08: return reply(0x05, empty) // LED setup
      case 0x02: { // PEEK
        if (u32be(p, 0) === 0x14000018) {
          const v = (0x80000000 - ((performance.now() - this.t0) * this.timerHz / 1000)) >>> 0
          return reply(0x05, le32(v))
        }
        return reply(0x05, new Uint8Array(u16be(p, 4)))
      }
      case 0x03: { // POKE
        if (u32be(p, 0) === 0x11000000) this.resetAt = performance.now()
        return reply(0x05, empty)
      }
      case 0x05: { // SPI
        const args = p[4], txLen = u16be(p, 6), rxLen = u16be(p, 8), tx = p.subarray(10, 10 + txLen)
        const which = this.isData(args) ? 'data' : 'prog'
        const f = this.flash(args)
        let rx = new Uint8Array(rxLen)
        if (tx[0] === 0x9f) rx = Uint8Array.from(this.jedec(args).slice(0, rxLen))
        else if (tx[0] === 0x05) rx[0] = this.wel[which] ? 0x02 : 0x00
        else if (tx[0] === 0x06) { this.wel[which] = true; rx = empty }
        else if (tx[0] === 0x20) { if (which === 'data') this.dataWrites++; const a = this.off(args, txAddr(tx)); f.fill(0xff, a, a + SECTOR); this.wel[which] = false; rx = empty }
        else if (tx[0] === 0x02) { if (which === 'data') this.dataWrites++; const a = this.off(args, txAddr(tx)); f.set(tx.subarray(4), a); this.wel[which] = false; rx = empty }
        else if (tx[0] === 0x03) { const a = this.off(args, txAddr(tx)); rx = f.slice(a, a + rxLen) }
        return reply(0x05, rx)
      }
      case 0x07: { // SUMS
        const args = p[4], a = this.off(args, u32be(p, 6)), count = u16be(p, 10), f = this.flash(args)
        if (a < 0 || a + count * SECTOR > f.length) return reply(0x0b, empty)
        const out = new Uint8Array(count * 5)
        for (let i = 0; i < count; i++) {
          const sec = f.subarray(a + i * SECTOR, a + (i + 1) * SECTOR)
          out.set(be32(crc32(sec)), i * 5); out[i * 5 + 4] = sec.every((x) => x === 0xff) ? 1 : 0
        }
        return reply(0x05, out)
      }
      case 0x09: { // SECTORS
        const args = p[4], a = this.off(args, u32be(p, 6)), count = p[10], compress = p[11], f = this.flash(args)
        if (a < 0 || a + count * SECTOR > f.length) return reply(0x0b, empty)
        for (let i = 0; i < count; i++) {
          const sec = f.slice(a + i * SECTOR, a + (i + 1) * SECTOR)
          const blank = sec.every((x) => x === 0xff)
          const method = blank ? 2 : compress ? 1 : 0
          const body = blank ? empty : method === 1 ? encodeBlock(sec) : sec
          const head = new Uint8Array(7)
          head.set(be32(crc32(sec)), 0); head[4] = method; head[5] = body.length >> 8; head[6] = body.length & 0xff
          this.push(stream, this.frame(0x05, concat(head, body)))
        }
        return
      }
      case 0x0e: { // WRITE (protocol 7)
        const args = p[4], a = this.off(args, u32be(p, 6)), data = p.subarray(10)
        if (args !== 1 && args !== 3) { this.linkFrames++; return reply(0x0b, empty) } // the link check's probe frame
        if (a < 0 || a % SECTOR || (data.length !== 0 && data.length !== SECTOR)) return reply(0x0b, empty)
        if (this.isData(args)) this.dataWrites++
        const f = this.flash(args)
        if (data.length === 0) f.fill(0xff, a, a + SECTOR)
        else { f.set(data, a); if (a === this.failSectorOnce) { f[a + 5] ^= 0x55; this.failSectorOnce = -1 } }
        return reply(0x05, be32(crc32(f.subarray(a, a + SECTOR))))
      }
      default: return reply(0x0b, empty)
    }
  }
}

function makeSlot() {
  // A valid LD-6100 codec slot: header, code carrying the codec signature, tables, relocation table and CRC
  const slot = new Uint8Array(LD6100.slotEnd - LD6100.slotStart).fill(0x42)
  const code = new Uint8Array(0x4200).fill(0x11)
  const tables = new Uint8Array(0x800).fill(0x22)
  code.set(le32(354751704), 0); code.set(le32(1959229133), 4)
  const codeOff = 128, tabOff = codeOff + code.length, relOff = tabOff + tables.length
  slot.set(code, codeOff); slot.set(tables, tabOff); slot.fill(0, relOff, relOff + 4)
  const crc = crc32(slot.subarray(relOff, relOff + 4), crc32(tables, crc32(code)))
  const words = [0x43524444, 2, codeOff, code.length, 276992, tabOff, tables.length, 402666208]
  words.forEach((w, i) => slot.set(le32(w), 4 * i))
  slot.set(le32(0x1234), 4 * 15)
  slot.set(le32(crc), 4 * 16); slot.set(le32(relOff), 4 * 17); slot.set(le32(1), 4 * 18)
  return slot
}

// The synthetic slot in makeSlot() is structurally valid; its code/tables hashes are not the real ld6100-2307 codec,
// so tests that write it pass this profile to exercise the profile check without real codec bytes.
async function testCodecProfile() {
  const slot = makeSlot()
  const w = (i) => u32le(slot, 4 * i)
  const codeOff = w(2), codeLen = w(3), tabOff = w(5), tabLen = w(6)
  return {
    id: LD6100_CODEC_PROFILE.id, codeLength: codeLen, tablesLength: tabLen,
    codeSha256: await sha256(slot.subarray(codeOff, codeOff + codeLen)),
    tablesSha256: await sha256(slot.subarray(tabOff, tabOff + tabLen)),
  }
}

function makeProgram({ rfoundry = true, slot = true } = {}) {
  const prog = new Uint8Array(LD6100.progSize).fill(0xff)
  prog.set(romFlagSector(new Uint8Array(SECTOR).fill(0xff), LD6100.romEntry), 0)
  const app = prog.subarray(LD6100.appOffset, LD6100.slotStart)
  app.fill(0x33)
  app.set(Buffer.from(rfoundry ? 'RadioFoundry Linton LD-6100 firmware' : 'Vendor firmware'), 0x100)
  if (slot) prog.set(makeSlot(), LD6100.slotStart)
  return prog
}

function makeFirmware(length = 0x18000, { withSlot = false, fill = 0x5a } = {}) {
  const img = new Uint8Array(length).fill(fill)
  img.set(Buffer.from('RadioFoundry Linton LD-6100 firmware image'), 0)
  if (withSlot) img.set(makeSlot(), LD6100.appRoom)
  return img
}

function makeCalibration() {
  const cal = new Uint8Array(LD6100.calSize).fill(0xff)
  cal.set(Buffer.from('FEI_JIE_'), 0)
  cal[0x20] = 0x45; cal[0x21] = 0
  cal.set(le32(400000000), 0x2c)
  cal.set(le32(400000000), 0x120); cal.set(le32(440000000), 0x124); cal.set(le32(479975000), 0x128)
  cal.set(le32(136000000), 0x130); cal.set(le32(150000000), 0x134); cal.set(le32(174000000), 0x138)
  return cal
}

async function readyStub(radio) {
  const stub = new Stub(radio.stream(), { retries: 2 })
  await stub.hello()
  await stub.configure({ ...LD6100_STUB_BOARD, rom_entry: LD6100.romEntry })
  await stub.setupLed(255, 255)
  stub.size.progmem = LD6100.progSize
  stub.size.data = LD6100.dataSize
  return stub
}

test('LZ4 blocks round trip raw, repetitive, dictionary, and reject damage', () => {
  const raw = crypto.getRandomValues(new Uint8Array(4096))
  assert.deepEqual(decodeBlock(encodeBlock(raw), 4096), raw)
  const text = new Uint8Array(4096)
  for (let i = 0; i < text.length; i++) text[i] = (i * 7) & 0x1f
  const enc = encodeBlock(text)
  assert.deepEqual(decodeBlock(enc, 4096), text)
  assert.ok(enc.length < 200)
  const dict = crypto.getRandomValues(new Uint8Array(64))
  const block = concat(dict.subarray(10, 40), text.subarray(0, 100))
  assert.deepEqual(decodeBlock(encodeBlock(block, dict), block.length, dict), block)
  assert.throws(() => decodeBlock(new Uint8Array([0xff, 0xff, 0xff]), 4096))
})

test('zip round trip with deflate, store and CRC check', async () => {
  const big = new Uint8Array(50000)
  for (let i = 0; i < big.length; i++) big[i] = i % 17
  const small = new TextEncoder().encode('hello backup')
  const z = await zip([{ name: 'backup.json', data: '{"a":1}' }, { name: 'big.bin', data: big }, { name: 'small.bin', data: small }])
  const files = await unzip(z)
  assert.equal(new TextDecoder().decode(files.get('backup.json')), '{"a":1}')
  assert.deepEqual(files.get('big.bin'), big)
  assert.deepEqual(files.get('small.bin'), small)
  // a damaged payload fails the CRC check, a non-zip is not read as one
  const damaged = z.slice()
  damaged[30 + 'backup.json'.length + 2] ^= 0xff // inside the stored backup.json data
  await assert.rejects(unzip(damaged), /CRC mismatch/)
  const damaged2 = z.slice()
  damaged2[48 + 30 + 'big.bin'.length + 5] ^= 0xff // inside the deflated big.bin data
  await assert.rejects(unzip(damaged2), /.+/)
  await assert.rejects(unzip(z.slice(0, z.length - 40)), /.+/)
  await assert.rejects(unzip(new Uint8Array(20)), /not a zip/)
})

test('LD-6100 firmware checks: model mark, sizes, codec slot, whole-flash dump rejection', () => {
  const app = makeFirmware(0x18000)
  const i1 = inspectFirmware(app)
  assert.equal(i1.mode, 'app'); assert.equal(i1.hasSlot, false); assert.equal(i1.modelFound, true)
  assert.ok(i1.warnings.length >= 1)
  const plan = firmwareWritePlan(app)
  assert.equal(plan.start, LD6100.appStart); assert.equal(plan.appEnd, LD6100.appStart + 0x18000); assert.equal(plan.sectors, 0x18)
  // whole image with a valid slot
  const full = makeFirmware(LD6100.imageMax, { withSlot: true })
  const i2 = inspectFirmware(full)
  assert.equal(i2.mode, 'full')
  assert.equal(parseSlot(full.subarray(LD6100.appRoom, LD6100.imageMax)).valid, true)
  assert.equal(firmwareWritePlan(full).appEnd, LD6100.slotEnd)
  // the local build's _codec.bin ends where the slot parts end (before the end of the 96 KiB slot): accepted, padded
  // to 4 KB sectors, and the codec slot helper pads the rest with 0xFF
  const shortFull = full.slice(0, LD6100.appRoom + 0x4a84)
  const iShort = inspectFirmware(shortFull)
  assert.equal(iShort.mode, 'full'); assert.equal(iShort.hasSlot, true)
  const shortPlan = firmwareWritePlan(shortFull)
  assert.equal(shortPlan.sectors, Math.ceil(shortFull.length / SECTOR))
  assert.equal(shortPlan.data.length % SECTOR, 0)
  assert.equal(shortPlan.appEnd, LD6100.appStart + shortPlan.data.length)
  assert.ok(shortPlan.appEnd < LD6100.slotEnd)
  assert.equal(shortPlan.data.subarray(shortFull.length).every((b) => b === 0xff), true)
  const paddedSlot = codecSlotFromImage(shortFull)
  assert.equal(paddedSlot.length, LD6100.slotEnd - LD6100.slotStart)
  assert.equal(paddedSlot.subarray(0x4a84).every((b) => b === 0xff), true)
  // wrong model, no mark, wrong size, bad slot, whole dump, empty / garbage
  const wrongModel = makeFirmware(0x10000)
  wrongModel.fill(0x5a, 0, 60); wrongModel.set(Buffer.from('RadioFoundry Other Radio firmware'), 0)
  assert.throws(() => inspectFirmware(wrongModel), /model mark/)
  const stock = new Uint8Array(0x10000).fill(0x42); stock.set(Buffer.from('Linton LD-6100'), 0)
  assert.throws(() => inspectFirmware(stock), /RadioFoundry mark/)
  const tooBig = makeFirmware(LD6100.appRoom + 0x100)
  assert.throws(() => inspectFirmware(tooBig), /0x1F4000/)
  const badSlot = makeFirmware(LD6100.imageMax, { withSlot: true }); badSlot[LD6100.appRoom + 128] ^= 0xff
  assert.throws(() => inspectFirmware(badSlot), /codec slot in the image is invalid/)
  assert.throws(() => inspectFirmware(full.slice(0, LD6100.appRoom + 0x4a80)), /codec slot in the image is invalid/)
  assert.throws(() => inspectFirmware(new Uint8Array(LD6100.progSize)), /2 MiB program flash dump/)
  assert.throws(() => inspectFirmware(new Uint8Array(0)), /empty/)
  assert.throws(() => inspectFirmware(new Uint8Array(0x1000)), /does not look like a firmware/)
})

test('calibration block check, program analysis and restore plan', () => {
  const cal = makeCalibration()
  assert.deepEqual(checkCalibration(cal), { valid: true, bandEdgeHz: 400000000 })
  const bad = cal.slice(); bad[0x21] = 3
  assert.equal(checkCalibration(bad).valid, false)
  const prog = makeProgram()
  const a = analyzeProgram(prog)
  assert.equal(a.kind, 'rfoundry'); assert.equal(a.flagEntry, LD6100.romEntry); assert.equal(a.slot.valid, true); assert.equal(a.appBlank, false)
  const regions = analyzeProgramRegions({
    flag: prog.subarray(0, SECTOR),
    appStart: prog.subarray(LD6100.appStart, LD6100.appStart + SECTOR),
    slotBytes: prog.subarray(LD6100.slotStart),
  })
  assert.equal(regions.kind, 'rfoundry'); assert.equal(regions.flagEntry, LD6100.romEntry); assert.equal(regions.slot.valid, true)
  assert.equal(analyzeProgram(new Uint8Array(LD6100.progSize).fill(0xff)).kind, 'empty')
  const plan = programRestorePlan(prog)
  assert.equal(plan.start, LD6100.appStart); assert.equal(plan.appEnd, LD6100.slotEnd); assert.equal(plan.sectors, 500)
  assert.deepEqual(plan.flagSector, prog.slice(0, SECTOR))
  // a backup whose flag sector lost its tag gets one naming the application
  const noFlag = prog.slice(); noFlag.fill(0xff, 0, 8)
  assert.equal(hasRomFlag(programRestorePlan(noFlag).flagSector), true)
  assert.equal(u32le(programRestorePlan(noFlag).flagSector, 4), LD6100.romEntry)
})

test('universal stub image fits SRAM and the parameter block is patched for the board', () => {
  const { image, sha } = stubImages(UNIV)
  assert.equal(image.length, atob(UNIV.data).length)
  assert.equal(sha, UNIV.sha256)
  const lay = univLayout(image)
  assert.deepEqual(lay, [UNIV.run, UNIV.end])
  assert.deepEqual(univFits(image, UNIV.load), [UNIV.run, UNIV.end])
  const patched = univForBoard(image, { red: 255, green: 255 }, null)
  assert.equal(u32le(patched, 0xa8), 255); assert.equal(u32le(patched, 0xac), 255)
  assert.equal(u32le(patched, 0xb8), UNIV.run)
  assert.equal(u32le(patched, 0xbc), UNIV.end)
})

test('boot ROM route: greet, load the stub through the ROM and start it', async () => {
  const radio = new FakeC7Radio()
  const stream = radio.stream('rom')
  const stub = new Stub(stream, { retries: 2 })
  const heard = await stub.waitForRom(1500)
  assert.equal(heard.answered, false)
  const { image } = stubImages(UNIV)
  const prepared = univForBoard(image, LD6100_STUB_BOARD.led, null)
  let last = null
  await stub.loadThroughRom(prepared, UNIV.load, (done, total) => { last = [done, total] })
  assert.equal(radio.mode, 'stub')
  assert.equal(radio.loadedAt, UNIV.load)
  assert.equal(radio.romBlocks, Math.ceil(image.length / 256))
  assert.deepEqual(last, [Math.ceil(image.length / 256), Math.ceil(image.length / 256)])
  const info = await stub.hello()
  assert.equal(info.version, WRITE_VERSION)
  assert.equal(stub.sectorOp, true)
  assert.equal(stub.v6.load, 0x10000)
})

test('stub protocol: hello, configure, IDs, link check, whole-sector write, verify, flag, restart', async () => {
  const radio = new FakeC7Radio()
  const stub = new Stub(radio.stream(), { retries: 2 })
  const info = await stub.hello()
  assert.equal(info.version, WRITE_VERSION)
  // writing before CONFIG is refused (v6 section present)
  await assert.rejects(() => stub.writeProgram(new Uint8Array(SECTOR * 2), LD6100.appStart, { appStart: LD6100.appStart, appEnd: LD6100.slotEnd }), /configuration is not confirmed/)
  await stub.configure({ ...LD6100_STUB_BOARD, rom_entry: LD6100.romEntry })
  assert.equal(radio.board, 8)
  assert.equal(await stub.checkId('progmem'), 'ef4014')
  assert.equal(await stub.checkId('data'), 'ef4018')
  stub.size.progmem = LD6100.progSize; stub.size.data = LD6100.dataSize
  // out-of-range and unaligned writes are refused with no radio traffic
  await assert.rejects(() => stub.writeProgram(new Uint8Array(SECTOR), 0, { appStart: LD6100.appStart, appEnd: LD6100.slotEnd }), /outside the application area/)
  await assert.rejects(() => stub.writeProgram(new Uint8Array(100), LD6100.appStart, { appStart: LD6100.appStart, appEnd: LD6100.slotEnd }), /whole 4 KB sectors/)
  assert.equal(radio.linkFrames, 0)
  assert.equal(stub.linkChecked, false)

  // write a 4-sector app image: link check first, flag sector and start sector go in, start sector last
  const data = new Uint8Array(SECTOR * 4)
  for (let i = 0; i < data.length; i++) data[i] = (i * 13 + 1) & 0xff
  const states = []
  const res = await stub.writeProgram(data, LD6100.appStart, {
    appStart: LD6100.appStart, appEnd: LD6100.slotEnd,
    onSector: (addr, st) => { if (st === 'written') states.push(addr) },
    romFlag: async () => romFlagSector(new Uint8Array(SECTOR).fill(0xff), LD6100.romEntry),
  })
  assert.deepEqual(res, { written: 5, same: 0 })
  assert.ok(radio.linkFrames >= 4, 'link check probes were sent before the first erase')
  assert.equal(states[states.length - 2], 0, 'flag sector written just before the start sector')
  assert.equal(states[states.length - 1], LD6100.appStart, 'start sector written last')
  assert.equal(hasRomFlag(radio.prog.subarray(0, SECTOR)), true)
  assert.equal(u32le(radio.prog, 4), LD6100.romEntry)
  assert.deepEqual(radio.prog.subarray(LD6100.appOffset, LD6100.appOffset + data.length), data)
  assert.equal(await stub.committed(LD6100.appStart), true)
  assert.equal(stub.touched, false)
  // a second write finds everything the same and writes nothing
  const again = await stub.writeProgram(data, LD6100.appStart, { appStart: LD6100.appStart, appEnd: LD6100.slotEnd })
  assert.deepEqual(again, { written: 0, same: 4 })
  // a flash cell that reads back wrong is rewritten (retry) and the sector ends up correct
  const data2 = new Uint8Array(SECTOR); data2.fill(0x77)
  radio.failSectorOnce = LD6100.appStart + SECTOR
  const retry = []
  const res2 = await stub.writeProgram(data2, LD6100.appStart + SECTOR, {
    appStart: LD6100.appStart, appEnd: LD6100.slotEnd, onSector: (addr, st) => retry.push(`${addr.toString(16)}:${st}`),
  })
  assert.deepEqual(res2, { written: 1, same: 0 })
  assert.ok(retry.includes(`${(LD6100.appStart + SECTOR).toString(16)}:retry`))
  assert.deepEqual(radio.prog.subarray(LD6100.appOffset + SECTOR, LD6100.appOffset + 2 * SECTOR), data2)
  // restart resets the radio because the application start holds done
  await stub.restartFirmware(LD6100.appStart)
  assert.notEqual(radio.resetAt, null)
})

test('stub dump: compressed and raw reads checked against the radio CRC', async () => {
  const radio = new FakeC7Radio()
  radio.prog.set(makeProgram())
  radio.data.set(makeCalibration(), LD6100.calAddress)
  const stub = await readyStub(radio)
  const prog = await stub.dump('progmem', 0, LD6100.slotEnd, { compress: true })
  assert.equal(prog.length, LD6100.progSize)
  assert.deepEqual(prog, radio.prog)
  const cal = await stub.dump('data', LD6100.calAddress, LD6100.calAddress + LD6100.calSize, { compress: false })
  assert.deepEqual(cal, radio.data.subarray(LD6100.calAddress, LD6100.calAddress + LD6100.calSize))
  await assert.rejects(() => stub.dump('progmem', 0, 0x300000), /range must lie within/)
})

test('backup bundle round trip, tamper detection and naming', async () => {
  const prog = makeProgram(), cal = makeCalibration()
  const parts = [
    { file: 'program-memory.bin', what: 'c7000-progmem', addr: LD6100.progBase, data: prog, complete: true },
    { file: 'calibration.bin', what: 'c7000-calibration', addr: LD6100.calAddress, data: cal, complete: true },
  ]
  const meta = { radio: { board: 'ld6100', model: 'LD6100', name: 'Linton LD-6100' }, firmware_now: { kind: 'rfoundry', git: 'abc' } }
  const bundle = await makeBundle(meta, parts, { url: 'https://example.invalid' })
  const opened = await openBundle(bundle)
  assert.equal(opened.meta.format, 'rfoundry-backup/1')
  assert.equal(opened.meta.firmware_now.kind, 'rfoundry')
  assert.deepEqual(opened.parts.get('c7000-progmem').data, prog)
  assert.equal(opened.parts.get('c7000-calibration').addr, LD6100.calAddress)
  assert.equal(opened.parts.get('c7000-calibration').complete, true)
  assert.ok(opened.meta.parts.some((p) => p.what === 'c7000-progmem' && p.size === LD6100.progSize && p.addr === '0x03000000'))
  assert.match(bundleName(meta, new Date(2026, 11, 25)), /^LD6100_Backup_2026-12-25\.zip$/)
  assert.equal(describeFirmware(meta.firmware_now), 'RadioFoundry abc (codec ?)')
  assert.equal(describeFirmware({ kind: 'stock', version: 'V1.01.02.0009' }), 'stock V1.01.02.0009')
  // a truncated download is rejected
  await assert.rejects(() => openBundle(bundle.slice(0, bundle.length - 40)), /.+/)
  // a part that does not match its checksum is refused
  const z = await zip([
    { name: 'backup.json', data: JSON.stringify({ format: 'rfoundry-backup/1', radio: {}, firmware_now: { kind: 'odr' }, parts: [{ file: 'x', what: 'x', addr: '0x0', sha256: '00'.repeat(32), complete: true }] }) },
    { name: 'x', data: 'hi' },
  ])
  await assert.rejects(() => openBundle(z), /does not match its checksum/)
  // legacy odr-backup/1 bundles still open and their firmware kind reads as rfoundry
  const legacy = await zip([{ name: 'backup.json', data: JSON.stringify({ format: 'odr-backup/1', radio: {}, firmware_now: { kind: 'odr', git: 'x' }, parts: [] }) }])
  const lo = await openBundle(legacy)
  assert.equal(lo.meta.firmware_now.kind, 'rfoundry')
  // macOS unzip + re-zip keeps the folder; stray parts and other files are told apart
  const files = await unzip(await zip([{ name: 'folder/backup.json', data: '{}' }, { name: '__MACOSX/folder/._backup.json', data: 'x' }]))
  assert.equal(bundleFolder(files), 'folder/')
  assert.deepEqual(notBundle('program-memory.bin', new Uint8Array(4), null), { kind: 'part', file: 'program-memory.bin' })
  assert.equal(notBundle('notes.txt', new Uint8Array(4), null).kind, 'other')
})

test('session: scan, backup -> bundle -> restore onto a wiped radio, firmware write, restart', async () => {
  const radio = new FakeC7Radio()
  radio.prog.set(makeProgram())
  radio.data.set(makeCalibration(), LD6100.calAddress)
  radio.data.fill(0x44, 0x100000, 0x101000) // codeplug bytes that must never be touched by a restore
  const stub = await readyStub(radio)
  const flasher = new Ld6100Flasher()
  flasher.stub = stub

  // scan: reads only the flag sector, application start sector and codec slot, not the whole application area
  const scanSteps = []
  const state = await flasher.scanRadio((p) => scanSteps.push({ ...p }))
  assert.equal(state.kind, 'rfoundry'); assert.equal(state.flagEntry, LD6100.romEntry); assert.equal(state.slot.valid, true)
  assert.equal(state.appBlank, false)
  assert.equal(scanSteps[0].stage, 'identify')
  assert.equal(scanSteps[0].done, 0)
  assert.equal(scanSteps.at(-1).done, scanSteps.at(-1).total)
  assert.equal(scanSteps.at(-1).total, SECTOR * 2 + (LD6100.slotEnd - LD6100.slotStart))
  assert.ok(scanSteps.some((p) => p.done > 0 && p.done < p.total), 'scan progress advances between regions')

  // backup: program + calibration + full data flash
  const backup = await flasher.readBackup({ program: true, calibration: true, data: true })
  assert.equal(backup.parts.length, 3)
  assert.equal(backup.program.kind, 'rfoundry')
  assert.equal(backup.calibration.valid, true)
  assert.deepEqual(backup.parts[0].data, radio.prog)
  assert.deepEqual(backup.parts[1].data, radio.data.subarray(LD6100.calAddress, LD6100.calAddress + LD6100.calSize))
  assert.equal(backup.parts[2].data.length, LD6100.dataSize)
  const bundle = await makeBundle(backup.meta, backup.parts)
  const parsed = await openBundle(bundle)
  assert.equal(parsed.meta.firmware_now.kind, 'rfoundry')
  assert.equal(parsed.parts.size, 3)

  // restore onto a wiped radio (all 0xFF): only program flash comes back; the data flash, calibration page included, is never written
  const wiped = new FakeC7Radio()
  wiped.data.fill(0x44, 0x100000, 0x101000)
  const stub2 = await readyStub(wiped)
  const flasher2 = new Ld6100Flasher()
  flasher2.stub = stub2
  const restored = await flasher2.restoreBundle(bundle)
  assert.equal(restored.written, 501) // 500 sectors + the boot flag sector
  assert.equal(restored.same, 0)
  assert.equal(wiped.dataWrites, 0, 'restore never writes the data flash')
  assert.deepEqual(wiped.prog.subarray(0, SECTOR), radio.prog.subarray(0, SECTOR), 'flag sector restored as it was')
  assert.deepEqual(wiped.prog.subarray(LD6100.appOffset), radio.prog.subarray(LD6100.appOffset))
  assert.equal(wiped.data.subarray(LD6100.calAddress, LD6100.calAddress + LD6100.calSize).every((b) => b === 0xff), true, 'calibration page is read-only and not restored')
  assert.deepEqual(wiped.data.subarray(0x100000, 0x101000), new Uint8Array(0x1000).fill(0x44), 'codeplug bytes in data flash are not written')
  // a second restore is a no-op
  const again = await flasher2.restoreBundle(bundle)
  assert.equal(again.written, 0); assert.equal(again.same, 500)
  assert.equal(wiped.dataWrites, 0)

  // firmware write: whole image with a valid codec slot replaces the application and slot, flag names the app
  const fw = makeFirmware(LD6100.imageMax, { withSlot: true })
  assert.equal(firmwareWritePlan(fw).sectors, 500)
  const codec = await testCodecProfile()
  const w = await flasher2.writeFirmware(fw, { codecProfile: codec })
  assert.equal(w.plan.sectors, 500)
  assert.equal(w.dev, true, 'no manifest supplied is treated as an unverified local build')
  assert.equal(w.stamped, null, 'LD-6100 has no image stamp entry and stamps nothing')
  assert.equal(w.codec.profile, LD6100_CODEC_PROFILE.id)
  // the 24 codec-slot sectors are already the same (the restore put the same slot in) and the flag already names the app
  assert.equal(w.written, 476); assert.equal(w.same, 24)
  assert.deepEqual(wiped.prog.subarray(LD6100.appOffset, LD6100.appOffset + 0x1000), fw.subarray(0, 0x1000))
  assert.deepEqual(wiped.prog.subarray(LD6100.slotStart, LD6100.progSize), fw.subarray(LD6100.appRoom))
  assert.equal(hasRomFlag(wiped.prog), true); assert.equal(u32le(wiped.prog, 4), LD6100.romEntry)
  // a local build's _codec.bin (shorter than the full 96 KiB slot) is accepted and written through its last sector
  const cutFw = fw.slice(0, LD6100.appRoom + 0x4a84)
  const wCut = await flasher2.writeFirmware(cutFw, { codecProfile: codec })
  assert.equal(wCut.plan.sectors, Math.ceil(cutFw.length / SECTOR))
  assert.equal(wCut.codec.profile, LD6100_CODEC_PROFILE.id)
  // app-only image: the codec slot stays as it is and nothing beyond the image's sectors changes
  const small = makeFirmware(0x9000, { fill: 0x6b })
  const beforeSlot = wiped.prog.slice(LD6100.slotStart)
  const w2 = await flasher2.writeFirmware(small, { codecProfile: codec })
  assert.equal(w2.plan.sectors, 9)
  assert.equal(w2.written, 9)
  assert.deepEqual(wiped.prog.subarray(LD6100.slotStart), beforeSlot, 'codec slot untouched by an app-only image')
  // nothing changed any more on a third write
  const w3 = await flasher2.writeFirmware(small, { codecProfile: codec })
  assert.equal(w3.written, 0); assert.equal(w3.same, 9)
  // restart leaves the loader into the firmware; the install was CRC-verified in this connection, so no extra SPI read is needed
  stub2.committed = async () => { throw new Error('redundant read-back before restart') }
  assert.equal(await flasher2.restart(), 'restarted')
  assert.notEqual(wiped.resetAt, null)
  assert.equal(flasher2.stub, null)

  // a radio that already left loader mode (stub silent) reports loader-gone quickly and closes the session instead of
  // failing op 0x05 after seven retries
  const radio3 = new FakeC7Radio()
  radio3.prog.set(makeProgram())
  const stub3 = await readyStub(radio3)
  const flasher3 = new Ld6100Flasher()
  flasher3.stub = stub3
  const small3 = makeFirmware(0x9000, { fill: 0x6c })
  await flasher3.writeFirmware(small3, { codecProfile: codec })
  radio3.silent = true
  assert.equal(await flasher3.restart(), 'loader-gone')
  assert.equal(radio3.resetAt, null)
  assert.equal(flasher3.stub, null)
})

test('restore ignores calibration parts and reports bundles without one', async () => {
  const radio = new FakeC7Radio()
  const stub = await readyStub(radio)
  const flasher = new Ld6100Flasher()
  flasher.stub = stub
  const parts = [{ file: 'program-memory.bin', what: 'c7000-progmem', addr: LD6100.progBase, data: makeProgram(), complete: true }]
  const bundle = await makeBundle({ radio: { board: 'ld6100', model: 'LD6100', name: 'Linton LD-6100' } }, parts)
  const r1 = await flasher.restoreBundle(bundle)
  assert.equal(r1.written, 501)
  const parts2 = [...parts, { file: 'calibration.bin', what: 'c7000-calibration', addr: LD6100.calAddress, data: makeCalibration(), complete: true }]
  const r2 = await flasher.restoreBundle(bundle, { bundle: await openBundle(await makeBundle({ radio: {} }, parts2)) })
  assert.equal(r2.written, 0); assert.equal(r2.same, 500)
  // the calibration page in the bundle is kept for reference only: the radio's data flash stays blank
  assert.equal(radio.data.subarray(LD6100.calAddress, LD6100.calAddress + LD6100.calSize).every((b) => b === 0xff), true)
  assert.equal(radio.dataWrites, 0)
})

test('restore refuses a calibration part with the wrong address', async () => {
  const radio = new FakeC7Radio()
  const stub = await readyStub(radio)
  const flasher = new Ld6100Flasher()
  flasher.stub = stub
  const parts = [
    { file: 'program-memory.bin', what: 'c7000-progmem', addr: LD6100.progBase, data: makeProgram(), complete: true },
    { file: 'calibration.bin', what: 'c7000-calibration', addr: 0x030000, data: makeCalibration(), complete: true },
  ]
  const bundle = await makeBundle({ radio: {} }, parts)
  await assert.rejects(() => flasher.restoreBundle(bundle), /calibration page address/i)
  assert.equal(radio.prog.every((b) => b === 0xff), true)
  assert.equal(radio.dataWrites, 0)
})
test('image stamp record: find, patch, read, manifest offset, and null stamp for LD-6100', () => {
  const image = new Uint8Array(0x400).fill(0xaa)
  image.set(Buffer.from(STAMP_MAGIC), 0x100)
  image[0x100 + 12] = 1
  const off = findStamp(image)
  assert.equal(off, 0x100)
  assert.equal(readStamp(image, off), '')
  const patched = patchStamp(image, 'Linton LD-6100'.slice(0, 15))
  assert.equal(readStamp(patched, off), 'Linton LD-6100'.slice(0, 15))
  assert.equal(readStamp(image, off), '', 'patch works on a copy')
  assert.equal(findStamp(patched, { stamp: { offset: 0x100, size: 32 } }), 0x100)
  assert.throws(() => findStamp(patched, { stamp: { offset: 0x200, size: 32 } }), /holds no stamp record/)
  // a second magic is refused; an image without one goes as it is
  const twice = patched.slice(); twice.set(Buffer.from(STAMP_MAGIC), 0x300)
  assert.throws(() => findStamp(twice), /appears 2 times/)
  assert.equal(findStamp(new Uint8Array(16)), null)
  // LD-6100 has no stamp entry (flash-boards.json boards.ld6100.stamp == null): nothing is stamped
  assert.equal(LD6100_STAMP, null)
  const r = stampFor(LD6100_STAMP, image, null)
  assert.equal(r.image, image)
  assert.equal(r.model, null)
})

test('release manifest verification: dev build, verified release, tampered image/board/ranges/codec', async () => {
  const fw = makeFirmware(LD6100.imageMax, { withSlot: true })
  const dev = await devManifest(fw)
  assert.equal(dev.dev_build, true)
  assert.equal(dev.board, 'ld6100')
  assert.equal(dev.ranges[0].addr, '0x0300C000')
  assert.equal(dev.codec.included, true)
  assert.equal(await verifyManifest(dev, fw), LD6100_BOARD)
  const trusted = await trustImage(fw, null)
  assert.equal(trusted.dev, true)
  // a supplied manifest that does not match its image is refused
  const tampered = fw.slice(); tampered[200] ^= 0xff
  await assert.rejects(() => verifyManifest(dev, tampered), ManifestError)
  await assert.rejects(() => verifyManifest({ ...dev, board: 'dm32' }, fw), /this page flashes the Linton LD-6100/)
  await assert.rejects(() => verifyManifest({ ...dev, ranges: [{ addr: '0x0300B000', size: fw.length }] }, fw), /application base/)
  await assert.rejects(() => verifyManifest({ ...dev, codec: { ...dev.codec, included: false } }, fw), /codec slot/)
  await assert.rejects(() => verifyManifest({ ...dev, codec: { ...dev.codec, profile: 'other-1' } }, fw), /codec profile/)
  await assert.rejects(() => verifyManifest({ ...dev, format: 'other/1' }, fw), /unknown manifest format/)
  // an application-only dev image does not claim to include the codec
  const appOnly = await devManifest(makeFirmware(0x18000))
  assert.equal(appOnly.codec.included, false)
  assert.equal(await verifyManifest(appOnly, makeFirmware(0x18000)), LD6100_BOARD)
})

test('codec slot profile check rejects non-ld6100-2307 codecs and codec copies round-trip through the store', async () => {
  const slot = makeSlot()
  const real = await verifyCodecSlot(slot, LD6100_CODEC_PROFILE)
  assert.equal(real.valid, false)
  assert.match(real.reason, /profile ld6100-2307/)
  const ok = await verifyCodecSlot(slot, await testCodecProfile())
  assert.equal(ok.valid, true)
  const damaged = slot.slice(); damaged[140] ^= 0xff
  const bad = await verifyCodecSlot(damaged, await testCodecProfile())
  assert.equal(bad.valid, false)

  const store = memoryCodecStore()
  assert.equal(await saveCodec(store, 'ld6100', 'ld6100-2307', slot, 'UID42'), true)
  assert.deepEqual(await loadCodec(store, 'ld6100', 'ld6100-2307', 'uid42'), slot)
  assert.equal(await loadCodec(store, 'ld6100', 'ld6100-2307', 'other', true), null)
  assert.deepEqual(await loadCodec(store, 'ld6100', 'ld6100-2307', null, false), slot)
  // storage unavailable: false/null, no throw
  assert.equal(await saveCodec(null, 'ld6100', 'ld6100-2307', slot), false)
  assert.equal(await loadCodec(null, 'ld6100', 'ld6100-2307'), null)
})

test('firmware writes verify manifest and codec: refuse bad codec or invalid radio slot, accept verified release and keep codec copy', async () => {
  const radio = new FakeC7Radio()
  radio.prog.set(makeProgram({ slot: false }))
  const stub = await readyStub(radio)
  const store = memoryCodecStore()
  const flasher = new Ld6100Flasher(() => {}, { codecStore: store })
  flasher.stub = stub
  const app = makeFirmware(0x18000, { fill: 0x6b })
  const codec = await testCodecProfile()
  // application-only image over a radio without a valid codec slot: refused before anything is written
  const before = radio.prog.slice()
  await assert.rejects(() => flasher.writeFirmware(app, { codecProfile: codec }), /codec slot/)
  assert.deepEqual(radio.prog, before)
  // full image whose codec does not match the real ld6100-2307 profile: refused
  const full = makeFirmware(LD6100.imageMax, { withSlot: true })
  await assert.rejects(() => flasher.writeFirmware(full), /ld6100-2307/)
  // a tampered/mismatched release manifest: refused
  const dev = await devManifest(full)
  await assert.rejects(() => flasher.writeFirmware(full, { manifest: { ...dev, image: { ...dev.image, sha256: '00'.repeat(32) } }, codecProfile: codec }), /SHA-256/)
  // a verified release manifest with a profile-matching codec: written, codec copy saved in the store
  const release = { ...dev, version: 'v1.0.0', git: 'abc123', dev_build: false, image: { ...dev.image, file: 'rfoundry_ld6100_install.bin' } }
  const res = await flasher.writeFirmware(full, { manifest: release, codecProfile: codec })
  assert.equal(res.dev, false)
  assert.equal(res.manifest.version, 'v1.0.0')
  assert.equal(res.codec.saved, true)
  assert.equal((await loadCodec(store, 'ld6100', 'ld6100-2307'))?.length, LD6100.slotEnd - LD6100.slotStart)
  // after that full write the radio holds a valid codec, so an app-only image is accepted and keeps the slot
  const w = await flasher.writeFirmware(app, { codecProfile: codec })
  assert.equal(w.plan.sectors, 0x18)
})
