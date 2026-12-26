// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Linton LD-6100 (HR_C7000 + FD6818) flash layout and image checks for the web flasher.
//
// Measured layout (docs/spec/hardware-ld6100.md, boards/ld6100/memory.ld, board.toml [flash.stub]). All addresses are
// offsets in the 2 MiB program SPI NOR (the flash mapped at 0x03000000), as the stub and the flash commands use them;
// only progBase and romEntry (the boot ROM flag's entry address) are absolute:
//   0x000000..0x000FFF  boot ROM flag sector ("thd\x0c" + entry); stock firmware's on-disk flag names 0x03001000
//   0x001000..0x00BFFF  factory IAP block (only in a whole program flash backup; never written by an install)
//   0x00C000..0x1E8000  application region (0x1DC000 = 1,949,696 bytes)
//   0x1E8000..0x200000  codec slot (96 KiB; merged from the local stock read or left as it is)
// 2 MiB program SPI NOR; 16 MiB data SPI NOR with the RF calibration page at 0x020000..0x021FFF.
// Constants match build/site/data/flash-boards.json ("c7000" / boards.ld6100), generated from boards/ld6100/board.toml.

import { crc32, sha256, u32le } from './bytes.ts'
import { hasRomFlag, SECTOR, romFlagSector } from './stub.ts'
import type { StampConfig } from './stamp.ts'

export const LD6100 = {
  id: 'ld6100',
  name: 'Linton LD-6100',
  progBase: 0x03000000, // where the program flash is mapped in the CPU's address space
  progSize: 0x200000,
  appStart: 0xc000,
  appOffset: 0xc000,
  appRegionEnd: 0x1e8000,
  slotStart: 0x1e8000,
  slotEnd: 0x200000,
  appRoom: 0x1dc000, // appRegionEnd - appStart; a firmware .bin without a codec slot must fit in it
  imageMax: 0x1f4000, // slotEnd - appStart: whole program from the application base, codec slot included
  romEntry: 0x0300c000, // the boot ROM flag's entry: the application base in the CPU's address space
  sector: SECTOR,
  dataSize: 0x1000000,
  calAddress: 0x020000,
  calSize: 0x2000,
  calBlockSize: 0x4d0,
  calMagic: 'FEI_JIE_',
  serialBaud: 115200,
} as const

// HR_C7000 codec slot header fields (tools/boards.py / flash-boards.json c7000.*)
const SLOT_MAGIC = 0x43524444
const SLOT_VERSION = 2
const SLOT_HEADER = 128
const SLOT_REL_MAX = 64
const CODEC_SIG = [354751704, 1959229133] as const
const RUN_WINDOW = [276992, 360448] as const
const TABLES_WINDOW = [402666208, 402678192] as const

export type FirmwareKind = 'rfoundry' | 'stock' | 'empty' | 'unknown'

export interface SlotInfo {
  valid: boolean
  version: number
  tag: number
  length: number
  reason?: string
}

export interface ProgramAnalysis {
  kind: FirmwareKind
  flagEntry: number | null
  flagPresent: boolean
  slot: SlotInfo
  appBlank: boolean
}

export interface CalibrationInfo {
  valid: boolean
  bandEdgeHz: number | null
  reason?: string
}

export interface CodecProfile {
  id: string
  codeSha256: string
  tablesSha256: string
  codeLength?: number
  tablesLength?: number
}

// The ld6100-2307 codec from the stock program flash read (boards/ld6100/board.toml [flash.codec], c7000 profile
// "Linton LD-6100 stock program flash read"): code 76,576 bytes and tables 11,600 bytes with their SHA-256.
export const LD6100_CODEC_PROFILE: CodecProfile = {
  id: 'ld6100-2307',
  codeLength: 76576,
  tablesLength: 11600,
  codeSha256: '078eac07feb08ea2f433b78008e8f05f29389e8a563a63912441f7500b5ad35b',
  tablesSha256: 'e1e435822471894c437048396f2ea96bea5803acc08446b8f1073714978e219e',
}

// boards/ld6100/board.toml has no flash stamp entry: flash-boards.json boards.ld6100.stamp is null, so the flasher
// stamps nothing on this board (stamp.ts still implements the shared image-stamp record for boards that stamp).
export const LD6100_STAMP: StampConfig | null = null

export interface CodecCheck {
  valid: boolean
  profile: string
  reason?: string
  codeSha256?: string
  tablesSha256?: string
}

const asciiIncludes = (bytes: Uint8Array, text: string): boolean => {
  const pat = new TextEncoder().encode(text)
  outer: for (let i = 0; i + pat.length <= bytes.length; i++) {
    for (let k = 0; k < pat.length; k++) if (bytes[i + k] !== pat[k]) continue outer
    return true
  }
  return false
}

// A slot's own checks (c7000.js readSlot): magic, version 2, parts inside the slot, relocation table, CRC over code,
// tables and relocations, the codec signature, and the board's codec window limits.
export function parseSlot(slot: Uint8Array): SlotInfo {
  const bad = (reason: string, version = 0, tag = 0): SlotInfo => ({ valid: false, version, tag, length: 0, reason })
  if (slot.length < SLOT_HEADER) return bad('short')
  const w = (i: number): number => u32le(slot, 4 * i)
  const version = w(1), tag = w(15)
  if (w(0) !== SLOT_MAGIC || version !== SLOT_VERSION) return bad('no slot header', version, tag)
  const codeOff = w(2), codeLen = w(3), run = w(4), tabOff = w(5), tabLen = w(6), tabRam = w(7)
  if (codeOff < SLOT_HEADER || !codeLen || codeOff + codeLen > slot.length || tabOff + tabLen > slot.length) return bad('parts outside the slot', version, tag)
  const relOff = w(17), relCount = w(18)
  if (relCount > SLOT_REL_MAX || relOff % 4 || relOff + 4 * relCount > slot.length) return bad('relocation table invalid', version, tag)
  const code = slot.subarray(codeOff, codeOff + codeLen), tables = slot.subarray(tabOff, tabOff + tabLen)
  const rels = slot.subarray(relOff, relOff + 4 * relCount)
  const crc = crc32(rels, crc32(tables, crc32(code)))
  if (crc !== w(16)) return bad('CRC mismatch', version, tag)
  if (u32le(code, 0) !== CODEC_SIG[0] || u32le(code, 4) !== CODEC_SIG[1]) return bad('codec signature mismatch', version, tag)
  if (codeLen > RUN_WINDOW[1] - RUN_WINDOW[0]) return bad('codec window mismatch', version, tag)
  if (tabRam < TABLES_WINDOW[0] || tabRam + tabLen > TABLES_WINDOW[1]) return bad('tables window mismatch', version, tag)
  return { valid: true, version, tag, length: Math.max(tabOff + tabLen, relOff + 4 * relCount) }
}

// The code and tables bytes a slot header points at, or null when the header/offsets are unusable.
export function slotParts(slot: Uint8Array): { code: Uint8Array; tables: Uint8Array } | null {
  if (slot.length < SLOT_HEADER) return null
  const w = (i: number): number => u32le(slot, 4 * i)
  if (w(0) !== SLOT_MAGIC || w(1) !== SLOT_VERSION) return null
  const codeOff = w(2), codeLen = w(3), tabOff = w(5), tabLen = w(6)
  if (codeOff < SLOT_HEADER || !codeLen || codeOff + codeLen > slot.length || tabOff + tabLen > slot.length) return null
  return { code: slot.subarray(codeOff, codeOff + codeLen), tables: slot.subarray(tabOff, tabOff + tabLen) }
}

// Structural slot check only (no profile hash): used by the browser practice mode whose simulated radio carries a
// synthetic structurally valid slot instead of real codec bytes.
export function structuralCodecCheck(slot: Uint8Array): CodecCheck {
  const parsed = parseSlot(slot)
  return parsed.valid
    ? { valid: true, profile: 'structural-only' }
    : { valid: false, profile: 'structural-only', reason: parsed.reason || 'invalid codec slot' }
}

// A codec slot checked structurally (parseSlot: header, CRC, signature, windows) and against the board's codec
// profile hashes (decide.js/codecsave.js verify the codec against the stock profile before it is kept or written).
export async function verifyCodecSlot(slot: Uint8Array, profile: CodecProfile = LD6100_CODEC_PROFILE): Promise<CodecCheck> {
  const parsed = parseSlot(slot)
  if (!parsed.valid) return { valid: false, profile: profile.id, reason: parsed.reason || 'invalid codec slot' }
  const parts = slotParts(slot)
  if (!parts) return { valid: false, profile: profile.id, reason: 'codec slot parts are unusable' }
  const codeSha256 = await sha256(parts.code)
  const tablesSha256 = await sha256(parts.tables)
  if (profile.codeLength && parts.code.length !== profile.codeLength)
    return { valid: false, profile: profile.id, reason: `codec code is ${parts.code.length} bytes, profile ${profile.id} expects ${profile.codeLength}`, codeSha256, tablesSha256 }
  if (profile.tablesLength && parts.tables.length !== profile.tablesLength)
    return { valid: false, profile: profile.id, reason: `codec tables are ${parts.tables.length} bytes, profile ${profile.id} expects ${profile.tablesLength}`, codeSha256, tablesSha256 }
  if (codeSha256 !== profile.codeSha256)
    return { valid: false, profile: profile.id, reason: `codec code SHA-256 does not match profile ${profile.id}`, codeSha256, tablesSha256 }
  if (tablesSha256 !== profile.tablesSha256)
    return { valid: false, profile: profile.id, reason: `codec tables SHA-256 do not match profile ${profile.id}`, codeSha256, tablesSha256 }
  return { valid: true, profile: profile.id, codeSha256, tablesSha256 }
}

// What a whole 2 MiB program flash read holds: the boot flag's entry, whether the application is blank, and the
// codec slot's state.
export function analyzeProgram(prog: Uint8Array): ProgramAnalysis {
  if (prog.length < LD6100.progSize) throw new Error('Program flash image must be the full 2 MiB (0x03000000–0x03200000).')
  const flagPresent = hasRomFlag(prog)
  const flagEntry = flagPresent ? u32le(prog, 4) : null
  const app = prog.subarray(LD6100.appOffset, LD6100.slotStart)
  const appBlank = app.subarray(0, SECTOR).every((b) => b === 0xff)
  const kind: FirmwareKind = appBlank ? 'empty' : (asciiIncludes(app, 'RadioFoundry') || asciiIncludes(app, 'OpenDigitalRadio')) ? 'rfoundry' : 'unknown'
  const slot = parseSlot(prog.subarray(LD6100.slotStart, LD6100.progSize))
  return { kind, flagEntry, flagPresent, slot, appBlank }
}

// What the three regions read for a quick scan hold: the boot flag sector, the application's first sector and the
// codec slot. A full program flash is only read for backups; a valid codec slot identifies a RadioFoundry install,
// while stock firmware has no slot header.
export function analyzeProgramRegions({ flag, appStart, slotBytes }: { flag: Uint8Array; appStart: Uint8Array; slotBytes: Uint8Array }): ProgramAnalysis {
  const flagPresent = hasRomFlag(flag)
  const flagEntry = flagPresent ? u32le(flag, 4) : null
  const appBlank = appStart.subarray(0, SECTOR).every((b) => b === 0xff)
  const slot = parseSlot(slotBytes)
  const kind: FirmwareKind = appBlank ? 'empty' : slot.valid ? 'rfoundry' : 'unknown'
  return { kind, flagEntry, flagPresent, slot, appBlank }
}

// The RF calibration block at data flash 0x20000 (boards/ld6100/cal_ld6100.c ld6100_cal_parse): version 1 layout.
export function checkCalibration(cal: Uint8Array): CalibrationInfo {
  if (cal.length < LD6100.calBlockSize) return { valid: false, bandEdgeHz: null, reason: 'short' }
  const b = cal
  if (String.fromCharCode(...b.subarray(0, 8)) !== LD6100.calMagic) return { valid: false, bandEdgeHz: null, reason: 'signature' }
  if (b[0x20] !== 0x45 || b[0x21] !== 0) return { valid: false, bandEdgeHz: null, reason: 'version' }
  const edge = u32le(b, 0x2c)
  if (edge !== 400000000 || u32le(b, 0x120) !== 400000000 || u32le(b, 0x124) !== 440000000 || u32le(b, 0x128) !== 479975000) return { valid: false, bandEdgeHz: null, reason: 'band anchors' }
  for (let i = 0x110; i < 0x120; i++) if (b[i] !== 0xff) return { valid: false, bandEdgeHz: null, reason: 'signed layout' }
  const v = [0, 1, 2].map((i) => u32le(b, 0x130 + 4 * i))
  if (!(v[0] < v[1] && v[1] < v[2])) return { valid: false, bandEdgeHz: null, reason: 'VHF anchors' }
  if (edge < 176000000 || edge > 520000000) return { valid: false, bandEdgeHz: null, reason: 'band edge' }
  return { valid: true, bandEdgeHz: edge }
}

export interface FirmwareInspection {
  size: number
  mode: 'app' | 'full'
  hasSlot: boolean
  modelFound: boolean
  rfoundryMark: boolean
  warnings: string[]
}

// Validate a local firmware .bin before anything is written. Rules:
//  - a RadioFoundry LD-6100 application image fits the application region (<= 0x1DC000) and leaves the codec slot
//    alone, or is a full image from the application base with the codec slot merged in (up to 0x1F4000 bytes; the
//    build's _codec.bin ends where the codec slot's parts end, often before the end of the 96 KiB slot);
//  - a whole 2 MiB program flash dump is not a firmware image (restore takes backups, not this path);
//  - the image must carry the RadioFoundry mark and the LD-6100 model name.
export function inspectFirmware(bytes: Uint8Array): FirmwareInspection {
  const warnings: string[] = []
  if (!bytes.length) throw new Error('Firmware file is empty.')
  if (bytes.length > LD6100.imageMax) {
    if (bytes.length === LD6100.progSize) throw new Error('This is a full 2 MiB program flash dump, not a firmware file. Use Restore to load a backup bundle.')
    throw new Error(`Firmware is too large: ${bytes.length} bytes exceeds the LD-6100 0x1F4000 bytes from the application base to the end of the codec slot.`)
  }
  if (u32le(bytes, 0) === 0 || new Set(bytes.subarray(0, 64)).size < 2) throw new Error('This does not look like a firmware image (starts with zeros or repeated bytes).')
  const rfoundryMark = asciiIncludes(bytes, 'RadioFoundry') || asciiIncludes(bytes, 'OpenDigitalRadio')
  const modelFound = asciiIncludes(bytes, 'Linton LD-6100') || asciiIncludes(bytes, 'ld6100')
  if (!rfoundryMark) throw new Error('RadioFoundry mark not found in the image: this flasher only writes RadioFoundry LD-6100 firmware.')
  if (!modelFound) throw new Error('Linton LD-6100 model mark not found in the image: it may be firmware for another model and was rejected.')
  const hasSlot = bytes.length > LD6100.appRoom
  if (hasSlot) {
    const slot = parseSlot(bytes.subarray(LD6100.appRoom))
    if (!slot.valid) throw new Error(`The codec slot in the image is invalid (${slot.reason}): the firmware file is incomplete or the codec was not merged. An application-only image must not exceed 0x1DC000 bytes; a full image with the codec slot may be up to 0x1F4000 bytes.`)
  } else warnings.push('This is an application-only image: the codec slot (0x031E8000–0x03200000) will keep the current radio contents.')
  return { size: bytes.length, mode: hasSlot ? 'full' : 'app', hasSlot, modelFound, rfoundryMark, warnings }
}

// The codec slot of a full image, padded with 0xFF to the full 96 KiB slot when the build's _codec.bin ends where
// the slot's parts end (the same trailing bytes the radio has after the merged slot).
export function codecSlotFromImage(bytes: Uint8Array): Uint8Array {
  const slot = new Uint8Array(LD6100.slotEnd - LD6100.slotStart).fill(0xff)
  slot.set(bytes.subarray(LD6100.appRoom, Math.min(bytes.length, LD6100.imageMax)))
  return slot
}

export interface FirmwareWritePlan {
  start: number
  appEnd: number
  data: Uint8Array
  sectors: number
  inspection: FirmwareInspection
}

// What will be written for a firmware .bin: whole 4 KB sectors from the application base, 0xFF padded. An app-only
// image stops at the end of its last sector (the codec slot is untouched); a full image covers the slot sectors its
// codec data reaches (the build's _codec.bin may end before the end of the 96 KiB slot).
export function firmwareWritePlan(bytes: Uint8Array): FirmwareWritePlan {
  const inspection = inspectFirmware(bytes)
  const padded = new Uint8Array(Math.ceil(bytes.length / SECTOR) * SECTOR).fill(0xff)
  padded.set(bytes)
  return { start: LD6100.appStart, appEnd: LD6100.appStart + padded.length, data: padded, sectors: padded.length / SECTOR, inspection }
}

export interface RestoreWritePlan {
  start: number
  appEnd: number
  data: Uint8Array
  flagSector: Uint8Array
  sectors: number
}

// A backup bundle's program-memory.bin (2 MiB from 0x03000000) restored: the application and codec slot from the
// application base to the end of flash, and the backup's own flag sector at 0 (the boot flag written last).
export function programRestorePlan(progmem: Uint8Array): RestoreWritePlan {
  if (progmem.length !== LD6100.progSize) throw new Error(`Program flash in the backup is not 2 MiB (${progmem.length} bytes).`)
  const data = progmem.slice(LD6100.appOffset, LD6100.progSize)
  let flagSector = progmem.slice(0, SECTOR)
  if (!hasRomFlag(flagSector)) flagSector = romFlagSector(flagSector, LD6100.romEntry)
  return { start: LD6100.appStart, appEnd: LD6100.slotEnd, data, flagSector, sectors: data.length / SECTOR }
}