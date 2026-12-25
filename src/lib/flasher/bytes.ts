// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Byte helpers shared by the flasher modules. Migrated from the RadioFoundry site's flasher/bytes.js; runs in
// browsers and in Node (tests).

export const hex = (n: number, width = 8): string => '0x' + (n >>> 0).toString(16).toUpperCase().padStart(width, '0')

export function toHex(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

export function fromHex(s: string): Uint8Array {
  const out = new Uint8Array(s.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(2 * i, 2), 16)
  return out
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource)))
}

export const u32le = (b: Uint8Array, off: number): number => (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0
export const u16le = (b: Uint8Array, off: number): number => b[off] | (b[off + 1] << 8)
export const u16be = (b: Uint8Array, off: number): number => (b[off] << 8) | b[off + 1]
export const u32be = (b: Uint8Array, off: number): number => ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0

export function le32(n: number): Uint8Array {
  return new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff])
}

export function be32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff])
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((a, p) => a + p.length, 0)
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export function filled(n: number, value = 0xff): Uint8Array {
  return new Uint8Array(n).fill(value)
}

export function startsWith(bytes: Uint8Array, ascii: string): boolean {
  for (let i = 0; i < ascii.length; i++) if (bytes[i] !== ascii.charCodeAt(i)) return false
  return true
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

let crcTable: Uint32Array | null = null
export function crc32(bytes: Uint8Array, crc = 0): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  crc = ~crc >>> 0
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return ~crc >>> 0
}

// A worker's timers keep their pace while the browser tab is in the background: the radio's loader gives up in the
// middle of a write when a background tab's timers are throttled. Without a worker (Node, a browser that refuses it)
// the page's own timer is used.
let clock: Worker | null | undefined
const waits = new Map<number, () => void>()
function workerClock(): Worker | null {
  if (clock !== undefined) return clock
  clock = null
  try {
    const url = URL.createObjectURL(new Blob(['onmessage = (e) => setTimeout(() => postMessage(e.data[0]), e.data[1]);'], { type: 'text/javascript' }))
    const w = new Worker(url)
    const wake = (id: number) => { waits.get(id)?.(); waits.delete(id) }
    w.onmessage = (e) => wake(e.data as number)
    w.onerror = () => {
      clock = null
      for (const id of [...waits.keys()]) wake(id)
    }
    clock = w
  } catch {
    /* the page's timers, then */
  }
  return clock
}

let waitId = 0
export const sleep = (ms: number): Promise<void> => new Promise((r) => {
  const w = typeof document !== 'undefined' && document.hidden ? workerClock() : null
  if (!w) return void setTimeout(r, ms)
  waits.set(++waitId, r)
  w.postMessage([waitId, ms])
})

export const ascii = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes)