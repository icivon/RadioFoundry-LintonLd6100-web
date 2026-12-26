// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Browser practice mode for the LD-6100 flasher (#sim=ld6100): a simulated HR_C7000 radio that speaks the boot
// ROM greeting and the universal stub protocol 7 in memory, so the whole page flow can be tried without Web Serial
// and without touching a real radio. Mirrors the FakeC7Radio in tests/flasher-core.test.mjs.

import { be32, concat, crc32, le32, u16be, u32be, u32le } from './bytes.ts'
import { encodeBlock } from './lz4.ts'
import { LD6100 } from './ld6100.ts'
import { SECTOR, WRITE_VERSION } from './stub.ts'
import { romFlagSector } from './stub.ts'

// #sim=ld6100, #sim=ld6100-practice, or the same as a query parameter.
export function practiceRequested(hash: string, search: string): boolean {
  const h = new URLSearchParams(hash.replace(/^#/, ''))
  const q = new URLSearchParams(search.replace(/^\?/, ''))
  const sim = h.get('sim') || q.get('sim')
  return sim === 'ld6100' || sim === 'ld6100-practice'
}

export interface PracticeStream {
  buf: Uint8Array
  baud: number
  lost: boolean
  closed: boolean
  fault: null
  write(data: Uint8Array): Promise<void>
  clear(): void
  take(n: number): Uint8Array
  close(): Promise<void>
}

const sum8 = (b: Uint8Array): number => b.reduce((a, x) => (a + x) & 0xff, 0)
const enc = new TextEncoder()
const radioStreamActive = (radio: PracticeRadio, s: PracticeStream): boolean => radio.stream === s && !s.closed

// A structurally valid LD-6100 codec slot for the simulated radio (the page's practice mode skips the
// ld6100-2307 hash check because synthetic codec bytes cannot match the real codec hashes).
function practiceSlot(): Uint8Array {
  const slot = new Uint8Array(LD6100.slotEnd - LD6100.slotStart)
  const code = new Uint8Array(0x4200).fill(0x11)
  const tables = new Uint8Array(0x800).fill(0x22)
  code.set(le32(354751704), 0); code.set(le32(1959229133), 4)
  const codeOff = 128, tabOff = codeOff + code.length, relOff = tabOff + tables.length
  slot.set(code, codeOff); slot.set(tables, tabOff)
  const crc = crc32(slot.subarray(relOff, relOff + 4), crc32(tables, crc32(code)))
  const words = [0x43524444, 2, codeOff, code.length, 276992, tabOff, tables.length, 402666208]
  words.forEach((w, i) => slot.set(le32(w), 4 * i))
  slot.set(le32(0x1234), 4 * 15)
  slot.set(le32(crc), 4 * 16); slot.set(le32(relOff), 4 * 17); slot.set(le32(1), 4 * 18)
  return slot
}

function practiceProgram(): Uint8Array {
  const prog = new Uint8Array(LD6100.progSize).fill(0xff)
  prog.set(romFlagSector(new Uint8Array(SECTOR).fill(0xff), LD6100.romEntry), 0)
  const app = prog.subarray(LD6100.appOffset, LD6100.slotStart)
  app.fill(0x33)
  app.set(enc.encode('RadioFoundry Linton LD-6100 practice radio'), 0x100)
  prog.set(practiceSlot(), LD6100.slotStart)
  return prog
}

function practiceCalibration(): Uint8Array {
  const cal = new Uint8Array(LD6100.calSize).fill(0xff)
  cal.set(enc.encode('FEI_JIE_'), 0)
  cal[0x20] = 0x45; cal[0x21] = 0
  cal.set(le32(400000000), 0x2c)
  cal.set(le32(400000000), 0x120); cal.set(le32(440000000), 0x124); cal.set(le32(479975000), 0x128)
  cal.set(le32(136000000), 0x130); cal.set(le32(150000000), 0x134); cal.set(le32(174000000), 0x138)
  return cal
}

function practiceData(): Uint8Array {
  const data = new Uint8Array(LD6100.dataSize).fill(0xff)
  data.set(practiceCalibration(), LD6100.calAddress)
  data.fill(0x44, 0x100000, 0x101000) // a few codeplug bytes in the data flash
  return data
}

export class PracticeRadio {
  prog = practiceProgram()
  data = practiceData()
  board = 0
  flags = 0
  wel = { prog: false, data: false }
  resetAt: number | null = null
  t0 = performance.now()
  timerHz = 24000000
  mode: 'rom' | 'stub' = 'rom'
  writes = 0
  stream: PracticeStream | null = null

  private isData(args: number): boolean { return (args & 2) !== 0 }
  private flash(args: number): Uint8Array { return this.isData(args) ? this.data : this.prog }
  private jedec(args: number): number[] { return this.isData(args) ? [0xef, 0x40, 0x18] : [0xef, 0x40, 0x14] }

  createStream(): PracticeStream {
    const radio = this
    const s: PracticeStream = {
      buf: new Uint8Array(0), baud: 115200, lost: false, closed: false, fault: null,
      async write(data: Uint8Array) { radio.handle(data, s) },
      clear() { s.buf = new Uint8Array(0) },
      take(n: number) { const out = s.buf.slice(0, n); s.buf = s.buf.slice(n); return out },
      async close() { s.closed = true; radio.stream = null },
    }
    this.stream = s
    return s
  }

  // The page asks the radio to power on when the user clicks "wait for Boot ROM": greet just after the page
  // starts listening for the greeting. The real boot ROM only answers in a short window after power-on.
  greet(): void {
    const s = this.stream
    if (!s || this.mode !== 'rom') return
    setTimeout(() => { if (radioStreamActive(this, s)) this.push(s, Uint8Array.from([0x02, 0x24, 0x00, 0x03])) }, 30)
  }

  private push(stream: PracticeStream, bytes: Uint8Array): void { stream.buf = concat(stream.buf, bytes) }

  private frame(status: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
    return concat(Uint8Array.of(2, status, payload.length >> 8, payload.length & 0xff, sum8(payload), 3), payload)
  }

  private handle(data: Uint8Array, stream: PracticeStream): void {
    if (data[0] !== 2) return
    const op = data[1]
    if (this.mode === 'rom') { this.handleRom(op, data.subarray(4), stream); return }
    const len = (data[2] << 8) | data[3]
    const payload = data.subarray(6, 6 + len)
    if (data[5] !== 3 || data.length !== 6 + len) return
    this.handleOp(op, payload, stream)
  }

  private handleRom(op: number, p: Uint8Array, stream: PracticeStream): void {
    if (op === 0x14) { this.push(stream, Uint8Array.from([2, 5, 0, 3])); return }
    if (op === 0x18) { this.writes++; this.push(stream, Uint8Array.from([2, 5, 0, 3])); return }
    if (op === 0x1b) {
      // A real ROM jumps to the uploaded stub at the address in the payload; the simulated one switches mode.
      void u32be(p, 0)
      this.mode = 'stub'
      this.push(stream, Uint8Array.from([2, 5, 0, 3]))
    }
  }

  private handleOp(op: number, p: Uint8Array, stream: PracticeStream): void {
    const reply = (status: number, payload: Uint8Array = new Uint8Array(0)) => this.push(stream, this.frame(status, payload))
    const empty = new Uint8Array(0)
    const txAddr = (tx: Uint8Array): number => (tx[1] << 16) | (tx[2] << 8) | tx[3]
    switch (op) {
      case 0x01: {
        const r = new Uint8Array(43)
        r.set(enc.encode('C7STUB'), 0)
        r[6] = WRITE_VERSION
        r[7] = 0x04; r[8] = 0x08
        r.set(be32(0x10000), 9)
        r[17] = this.board; r[18] = this.flags
        r.set(be32(0x10000), 19); r.set(be32(0x10000 + 8192), 23); r.set(be32(0x12000), 27)
        r.set(be32(0x12000), 31); r.set(be32(0x14000), 35); r.set(be32(0x1111), 39)
        reply(0x05, r); return
      }
      case 0x0d: this.board = p[12]; this.flags = p[13]; reply(0x05, empty); return
      case 0x08: reply(0x05, empty); return
      case 0x02: {
        if (u32be(p, 0) === 0x14000018) {
          const v = (0x80000000 - ((performance.now() - this.t0) * this.timerHz / 1000)) >>> 0
          reply(0x05, le32(v)); return
        }
        reply(0x05, new Uint8Array(u16be(p, 4))); return
      }
      case 0x03: {
        if (u32be(p, 0) === 0x11000000) this.resetAt = performance.now()
        reply(0x05, empty); return
      }
      case 0x05: {
        const args = p[4], txLen = u16be(p, 6), rxLen = u16be(p, 8), tx = p.subarray(10, 10 + txLen)
        const which = this.isData(args) ? 'data' : 'prog'
        const f = this.flash(args)
        let rx = new Uint8Array(rxLen)
        if (tx[0] === 0x9f) rx = Uint8Array.from(this.jedec(args).slice(0, rxLen))
        else if (tx[0] === 0x05) rx[0] = this.wel[which] ? 0x02 : 0x00
        else if (tx[0] === 0x06) { this.wel[which] = true; rx = empty }
        else if (tx[0] === 0x20) { const a = txAddr(tx); f.fill(0xff, a, a + SECTOR); this.wel[which] = false; rx = empty }
        else if (tx[0] === 0x02) { const a = txAddr(tx); f.set(tx.subarray(4), a); this.wel[which] = false; rx = empty }
        else if (tx[0] === 0x03) { const a = txAddr(tx); rx = f.slice(a, Math.min(f.length, a + rxLen)) }
        reply(0x05, rx); return
      }
      case 0x07: {
        const args = p[4], a = u32be(p, 6), count = u16be(p, 10), f = this.flash(args)
        if (a + count * SECTOR > f.length) { reply(0x0b, empty); return }
        const out = new Uint8Array(count * 5)
        for (let i = 0; i < count; i++) {
          const sec = f.subarray(a + i * SECTOR, a + (i + 1) * SECTOR)
          out.set(be32(crc32(sec)), i * 5); out[i * 5 + 4] = sec.every((x) => x === 0xff) ? 1 : 0
        }
        reply(0x05, out); return
      }
      case 0x09: {
        const args = p[4], a = u32be(p, 6), count = p[10], compress = p[11], f = this.flash(args)
        if (a + count * SECTOR > f.length) { reply(0x0b, empty); return }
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
      case 0x0e: {
        const args = p[4], a = u32be(p, 6), data = p.subarray(10)
        if (args !== 1 && args !== 3) { reply(0x0b, empty); return }
        if (a % SECTOR || (data.length !== 0 && data.length !== SECTOR) || a + SECTOR > this.flash(args).length) { reply(0x0b, empty); return }
        const f = this.flash(args)
        if (data.length === 0) f.fill(0xff, a, a + SECTOR)
        else { f.set(data, a); this.writes++ }
        reply(0x05, be32(crc32(f.subarray(a, a + SECTOR)))); return
      }
      default: reply(0x0b, empty)
    }
  }
}