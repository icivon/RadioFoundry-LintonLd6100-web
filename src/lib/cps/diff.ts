// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Pre-write summary for the LD-6100 CPS: how many allowlisted bytes change, in which 4 KB blocks and tables. The same
// write allowlist as serial.ts; bytes outside it are never written and ignored here.

import { KV_ADDR, KV_SIZE } from './kv.ts'
import { BOOT_TEXT, GENERAL } from './tables.ts'

export interface WriteAreas {
  channels: number
  contacts: number
  zones: number
  rxLists: number
  lists: number
  general: number
  settings: number
  other: number
}

export interface WritePreview {
  changedBytes: number
  blocks: number[]
  areas: WriteAreas
  keepIdentity: boolean
  noChanges: boolean
}

export const WRITE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00080, 0x0604b], [0x07500, 0x07524], [0x07538, 0x07590], [0x07600, 0x0b000],
  [KV_ADDR, KV_ADDR + KV_SIZE], [0x20000, 0x211a0], [0x9b000, 0xaee60],
]

const BLOCK = 4096
const CHANNEL_BANK_SIZE = 16 + 128 * 56
const AREA_RANGES: ReadonlyArray<readonly [keyof WriteAreas, number, number]> = [
  ['general', GENERAL, GENERAL + 0x1a],
  ['general', BOOT_TEXT, BOOT_TEXT + 32],
  ['lists', 0x1588, 0x1588 + 8 * 0x40], // APRS
  ['lists', 0x2f88, 0x2f88 + 63 * 32], // DTMF
  ['settings', KV_ADDR, KV_ADDR + KV_SIZE],
  ['zones', 0x8010, 0x8030 + 68 * 0xb0],
  ['channels', 0x3780, 0x3780 + CHANNEL_BANK_SIZE], // bank 0
  ...Array.from({ length: 7 }, (_, index) => ['channels', 0x9b1b0 + index * CHANNEL_BANK_SIZE, 0x9b1b0 + (index + 1) * CHANNEL_BANK_SIZE] as const),
  ['contacts', 0xa7620, 0xa7620 + 1024 * 24],
  ['rxLists', 0xad620, 0xaee60],
]

function areaOf(offset: number): keyof WriteAreas {
  for (const [name, start, end] of AREA_RANGES) if (offset >= start && offset < end) return name
  return 'other'
}

export function summarizeWrite(base: Uint8Array, wanted: Uint8Array, options: { keepIdentity?: boolean } = {}): WritePreview {
  const areas: WriteAreas = { channels: 0, contacts: 0, zones: 0, rxLists: 0, lists: 0, general: 0, settings: 0, other: 0 }
  const blocks = new Set<number>()
  let changedBytes = 0
  for (const [start, end] of WRITE_RANGES) {
    for (let offset = start; offset < end; offset++) {
      if (wanted[offset] === base[offset]) continue
      changedBytes++
      areas[areaOf(offset)]++
      blocks.add(Math.floor(offset / BLOCK) * BLOCK)
    }
  }
  return { changedBytes, blocks: [...blocks].sort((a, b) => a - b), areas, keepIdentity: !!options.keepIdentity, noChanges: changedBytes === 0 }
}