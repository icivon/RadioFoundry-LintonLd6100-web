// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The codeplug settings area (docs/spec/codeplug-settings.md): keyed values in one 4 KB sector of the EEPROM image,
// for settings the open-firmware layout has no field for. Entries are {key, value: Uint8Array}, in the area's order.
// A writer keeps the keys it doesn't know byte for byte and never writes over an area of a version it doesn't know.

import { crc32 } from '../flasher/bytes.ts'

export const KV_ADDR = 0x0E000
export const KV_SIZE = 0x1000
export const KV_VERSION = 1
export const KV_HDR = 16 // the header length this version writes
const MAGIC = [0x52, 0x46, 0x4B, 0x56] // "RFKV"

// The highest DMR ID a key may hold (CODEPLUG_DMR_ID_MAX); above it the key reads as absent
export const ID_MAX = 16776415

export interface KvEntry {
  key: number
  value: Uint8Array
}

export type KvState = 'valid' | 'empty' | 'bad' | 'newer'

export interface KvArea {
  state: KvState
  entries: KvEntry[]
}

export interface KvScalarRow {
  name: string
  key: number
  type: 'uint' | 'int' | 'bool' | 'enum' | 'id'
  size: number
  min: number
  max: number
}

export interface KvRecordRow {
  name: string
  key: number
  type: 'record'
  air: boolean
  fmAir: boolean
}

export type KvScalarValue = number | boolean

export interface SigToneRecord {
  dmr: number
  fm: number
  hz: number[]
  ms: number[]
}

export type KvValue = KvScalarValue | SigToneRecord | null

// The scalar keys the editor knows (3), one row each: the codeplug model's field, the key, its type (3.1: uint, int,
// bool, enum or id), the bytes a writer stores and the setting's range. A key's meaning never changes. A new key is
// a row here, a row in the spec's table and a field on the Radio tab; decoding, encoding and validation follow the row
export const KEYS: ReadonlyArray<KvScalarRow> = [
  { name: 'arsServer', key: 0x0001, type: 'id', size: 4, min: 0, max: ID_MAX },
  { name: 'ipGateway', key: 0x0002, type: 'id', size: 4, min: 0, max: ID_MAX },
  { name: 'callEndTone', key: 0x0003, type: 'bool', size: 1, min: 0, max: 1 },
  { name: 'totWarnTone', key: 0x0004, type: 'bool', size: 1, min: 0, max: 1 },
  { name: 'batteryTone', key: 0x0005, type: 'bool', size: 1, min: 0, max: 1 },
  { name: 'txDenyTone', key: 0x0006, type: 'bool', size: 1, min: 0, max: 1 },
]

export const KEY: Record<string, number> = Object.fromEntries(KEYS.map((row) => [row.name, row.key]))

// The record keys the editor knows (3.2): one per signaling tone event (Settings > Signaling tones), 32 bytes each: the
// outputs for DMR and FM (0 the radio's own sound, 1 off, 2 speaker, 3 on air, 4 both), then ten frequencies (u16) and ten
// lengths in 10 ms units; the first five of each come first, as the first version's 17 byte record had them, and the
// other five follow. In the model a record is {dmr, fm, hz: [10], ms: [10]}, the lengths in ms (0 ends the chain);
// null is an absent key. air: the event has an on-air copy (the end of a reception has none); fmAir: and FM sends it
export const SIG_STEPS = 10
export const SIG_BASE = 5 // the steps laid out as the first version's record had them
export const SIG_HZ_MAX = 3400
export const SIG_HZ_UNIT = 10 // frequencies are multiples of this
export const SIG_MS_MAX = 900 // a step's length, and the chain's total: the radio cuts it to this
export const SIG_REC_LEN = 2 + 3 * SIG_STEPS
// Byte offsets of step i's frequency and length in a record
const recHz = (i: number): number => i < SIG_BASE ? 2 + 2 * i : 2 + 3 * SIG_BASE + 2 * (i - SIG_BASE)
const recMs = (i: number): number => i < SIG_BASE ? 2 + 2 * SIG_BASE + i : 2 + 3 * SIG_BASE + 2 * (SIG_STEPS - SIG_BASE) + (i - SIG_BASE)

export const RECORD_KEYS: ReadonlyArray<KvRecordRow> = [
  { name: 'sigBegin', key: 0x0007, type: 'record', air: true, fmAir: true },
  { name: 'sigEnd', key: 0x0008, type: 'record', air: true, fmAir: true },
  { name: 'sigIdle', key: 0x0009, type: 'record', air: false, fmAir: false },
]

const SCALAR_MAX = 8 // a scalar's widest value

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8)
const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0

// The area in an image's bytes: {state, entries}. state: "valid"; "empty" (an erased sector); "bad" (anything else
// that isn't a valid area, version 0 too); "newer" (our magic with a later version). Only a valid area has entries
export function decodeArea(bytes: Uint8Array): KvArea {
  const s = bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE)
  if (s.length < KV_SIZE) return { state: 'empty', entries: [] }
  if (!MAGIC.every((x, i) => s[i] === x)) return { state: s.every((x) => x === 0xFF) ? 'empty' : 'bad', entries: [] }
  // no version 0 was ever written: a damaged byte, not a later version's area that must be left alone
  if (s[4] !== KV_VERSION) return { state: s[4] > KV_VERSION ? 'newer' : 'bad', entries: [] }
  const hdr = s[5]
  const len = u16(s, 6)
  if (hdr < KV_HDR || hdr + len > KV_SIZE) return { state: 'bad', entries: [] }
  const data = s.subarray(hdr, hdr + len)
  if (crc32(data) !== u32(s, 8)) return { state: 'bad', entries: [] }
  const entries: KvEntry[] = []
  for (let o = 0; o < len;) {
    if (o + 4 > len) return { state: 'bad', entries: [] }
    const key = u16(data, o)
    const n = u16(data, o + 2)
    if (o + 4 + n > len) return { state: 'bad', entries: [] }
    entries.push({ key, value: data.slice(o + 4, o + 4 + n) })
    o += 4 + n
  }
  return { state: 'valid', entries }
}

// A key's value: the first entry's (4, "one entry per key"), or null when absent
export function getValue(entries: ReadonlyArray<KvEntry>, key: number): Uint8Array | null {
  return entries.find((entry) => entry.key === key)?.value ?? null
}

// Entries with key set to value: replaced in place, appended when new; later entries of the key dropped
export function setValue(entries: ReadonlyArray<KvEntry>, key: number, value: Uint8Array): KvEntry[] {
  const out: KvEntry[] = []
  let done = false
  for (const entry of entries) {
    if (entry.key !== key) out.push(entry)
    else if (!done) {
      out.push({ key, value: Uint8Array.from(value) })
      done = true
    }
  }
  if (!done) out.push({ key, value: Uint8Array.from(value) })
  return out
}

// Entries without key (every entry of it)
export function deleteValue(entries: ReadonlyArray<KvEntry>, key: number): KvEntry[] {
  return entries.filter((entry) => entry.key !== key)
}

// Entries as a writer keeps them: the first of each key, in order
export function dedupe(entries: ReadonlyArray<KvEntry>): KvEntry[] {
  const seen = new Set<number>()
  return entries.filter((entry) => !seen.has(entry.key) && seen.add(entry.key))
}

// Whether v is a value row's setting takes: a bool is true or false, the others an integer in the row's range
export function keyValid(row: KvScalarRow, v: unknown): v is KvScalarValue {
  return row.type === 'bool' ? typeof v === 'boolean' : typeof v === 'number' && Number.isInteger(v) && v >= row.min && v <= row.max
}

// A scalar key's setting as row describes it: a number, or true or false for a bool; null when the key is absent or
// holds a value the setting can't take (empty, longer than a scalar, past 32 bits, outside the range), which reads as
// absent (3.1). A shorter value zero-extends, an int sign-extends from its stored length
export function getKey(entries: ReadonlyArray<KvEntry>, row: KvScalarRow): KvScalarValue | null {
  const v = getValue(entries, row.key)
  if (!v || v.length === 0 || v.length > SCALAR_MAX) return null
  if (row.type === 'bool') return v.some((x) => x !== 0)
  const fill = row.type === 'int' && (v[v.length - 1] & 0x80) ? 0xFF : 0
  let n = 0
  for (let i = 0; i < 4; i++) n += (i < v.length ? v[i] : fill) * 2 ** (8 * i)
  for (let i = 4; i < v.length; i++) if (v[i] !== fill) return null
  if (row.type === 'int') {
    if (v.length > 4 && (n >= 2 ** 31) !== (fill !== 0)) return null
    if (n >= 2 ** 31) n -= 2 ** 32
  }
  return keyValid(row, n) ? n : null
}

// The value a writer stores for a scalar: row.size bytes, little endian. A scalar is written whole (4)
export function keyValue(row: KvScalarRow, v: KvScalarValue): Uint8Array {
  const n = row.type === 'bool' ? (v ? 1 : 0) : Number(v)
  return Uint8Array.from({ length: row.size }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 0xFF)
}

export function idValue(id: number): Uint8Array {
  return Uint8Array.of(id & 0xFF, (id >>> 8) & 0xFF, (id >>> 16) & 0xFF, (id >>> 24) & 0xFF)
}

// Whether rec is a record row's setting takes: the outputs the event has, a frequency up to 3400 Hz in steps of 10, each
// length a multiple of 10 ms up to 900
export function recordValid(row: KvRecordRow, rec: SigToneRecord | null | undefined): rec is SigToneRecord {
  if (!rec || !Array.isArray(rec.hz) || !Array.isArray(rec.ms) || rec.hz.length !== SIG_STEPS || rec.ms.length !== SIG_STEPS) return false
  const out = (v: number, air: boolean): boolean => Number.isInteger(v) && v >= 0 && v <= 4 && (air || (v !== 3 && v !== 4))
  return out(rec.dmr, row.air) && out(rec.fm, row.fmAir)
    && rec.hz.every((x) => Number.isInteger(x) && x >= 0 && x <= SIG_HZ_MAX && x % SIG_HZ_UNIT === 0)
    && rec.ms.every((x) => Number.isInteger(x) && x >= 0 && x <= SIG_MS_MAX && x % 10 === 0)
}

// A record key's setting: null when the key is absent or holds what the setting can't take, which reads as absent
// (3.1). A shorter value reads with the missing fields zero, a longer one (a later version's) from the front
export function getRecord(entries: ReadonlyArray<KvEntry>, row: KvRecordRow): SigToneRecord | null {
  const v = getValue(entries, row.key)
  if (!v || v.length === 0) return null
  const b = new Uint8Array(SIG_REC_LEN)
  b.set(v.subarray(0, SIG_REC_LEN))
  const rec: SigToneRecord = { dmr: b[0], fm: b[1], hz: [], ms: [] }
  for (let i = 0; i < SIG_STEPS; i++) {
    rec.hz.push(u16(b, recHz(i)))
    rec.ms.push(b[recMs(i)] * 10)
  }
  return recordValid(row, rec) ? rec : null
}

// The value a writer stores for a record: its 32 bytes. A stored value longer than that keeps the bytes after them (4)
export function recordValue(rec: SigToneRecord, old: Uint8Array | null = null): Uint8Array {
  const b = new Uint8Array(Math.max(SIG_REC_LEN, old ? old.length : 0))
  if (old) b.set(old)
  b[0] = rec.dmr
  b[1] = rec.fm
  for (let i = 0; i < SIG_STEPS; i++) {
    b[recHz(i)] = rec.hz[i] & 0xFF
    b[recHz(i) + 1] = rec.hz[i] >> 8
    b[recMs(i)] = rec.ms[i] / 10
  }
  return b
}

export const sameRecord = (a: SigToneRecord | null, b: SigToneRecord | null): boolean => a === b || (a != null && b != null && a.dmr === b.dmr && a.fm === b.fm
  && a.hz.every((x, i) => x === b.hz[i]) && a.ms.every((x, i) => x === b.ms[i]))

// The sector for entries (duplicates dropped): header, entries, 0xFF to the end. Throws when they don't fit. prev, a
// valid area's sector, gives its header length and the header bytes past the CRC, kept as found (2.4: a later
// version's fields and the continuation); a new area has them 0
export function encodeArea(entries: ReadonlyArray<KvEntry>, prev: Uint8Array | null = null): Uint8Array {
  const unique = dedupe(entries)
  const hdr = prev && prev.length >= 6 ? prev[5] : KV_HDR
  const len = unique.reduce((n, entry) => n + 4 + entry.value.length, 0)
  if (hdr + len > KV_SIZE) throw new RangeError('codeplug settings area full')
  const s = new Uint8Array(KV_SIZE).fill(0xFF)
  let o = hdr
  for (const entry of unique) {
    if (!Number.isInteger(entry.key) || entry.key < 1 || entry.key > 0xFFFE) throw new RangeError('invalid settings key')
    s[o] = entry.key & 0xFF
    s[o + 1] = entry.key >> 8
    s[o + 2] = entry.value.length & 0xFF
    s[o + 3] = entry.value.length >> 8
    s.set(entry.value, o + 4)
    o += 4 + entry.value.length
  }
  s.set(MAGIC, 0)
  s[4] = KV_VERSION
  s[5] = hdr
  s[6] = len & 0xFF
  s[7] = len >> 8
  const crc = crc32(s.subarray(hdr, hdr + len))
  s.set(idValue(crc), 8)
  if (prev) s.set(prev.subarray(12, hdr), 12)
  else s.fill(0, 12, hdr)
  return s
}

// Write entries into an image's bytes as the area, only when the sector's bytes change. Refuses (returns false,
// writes nothing) over an area of a newer version. True when the sector holds the entries afterwards
export function putArea(bytes: Uint8Array, entries: ReadonlyArray<KvEntry>): boolean {
  if (bytes.length < KV_ADDR + KV_SIZE) return false
  const state = decodeArea(bytes).state
  if (state === 'newer') return false
  const have = bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE)
  const s = encodeArea(entries, state === 'valid' ? have : null)
  if (!s.every((x, i) => x === have[i])) have.set(s)
  return true
}

// The keys an edit changes, written onto the area: vals is {name: value, or null for absent}, the names KEYS'. The
// area is left alone when every key already reads as asked, and refused when it is newer (false)
export function putKeys(bytes: Uint8Array, vals: Record<string, KvValue>): boolean {
  const area = decodeArea(bytes)
  const todo = KEYS.filter((row) => row.name in vals && getKey(area.entries, row) !== vals[row.name])
  const recs = RECORD_KEYS.filter((row) => row.name in vals && !sameRecord(getRecord(area.entries, row), vals[row.name] as SigToneRecord | null))
  if (!todo.length && !recs.length) return true
  if (area.state === 'newer') return false
  // an invalid area starts a new one: nothing in it could be read (4)
  let entries = dedupe(area.entries)
  for (const row of todo) {
    const v = vals[row.name]
    if (v == null) entries = deleteValue(entries, row.key)
    else if (row.type === 'bool' && typeof v === 'boolean') entries = setValue(entries, row.key, keyValue(row, v))
    else if (typeof v === 'number' && keyValid(row, v)) entries = setValue(entries, row.key, keyValue(row, v))
    else throw new RangeError(`invalid value for ${row.name}`)
  }
  for (const row of recs) {
    const v = vals[row.name] as SigToneRecord | null
    if (v == null) entries = deleteValue(entries, row.key)
    else if (recordValid(row, v)) entries = setValue(entries, row.key, recordValue(v, getValue(entries, row.key)))
    else throw new RangeError(`invalid value for ${row.name}`)
  }
  return putArea(bytes, entries)
}

const sameBytes = (a: Uint8Array | null, b: Uint8Array | null): boolean => a === b || (a != null && b != null && a.length === b.length && a.every((x, i) => x === b[i]))

// The area a write to a radio sends (6, 7), put into file's bytes. base is the image the editor opened.
// - The radio's area is of a newer version: the radio's, as it is.
// - The edit didn't change the area from base, or the file's isn't valid: the radio's. A file without an area
//   (another tool's, 0xFF there) never erases the keys.
// - The edit changed it and the radio has a valid area: the radio's area with only the keys the edit changed, set or
//   removed. A key the radio's menu or debug link changed since the file was read keeps the radio's value.
// - The radio has no valid area, or no base is given (a file sent as it is): the file's.
// Throws RangeError when the radio's keys and the edit's don't fit together
export function areaForWrite(file: Uint8Array, radio: Uint8Array, base: Uint8Array | null = null): void {
  const sector = (b: Uint8Array): Uint8Array => b.subarray(KV_ADDR, KV_ADDR + KV_SIZE)
  const f = decodeArea(file)
  const r = decodeArea(radio)
  const edited = !base || !sector(file).every((x, i) => x === sector(base)[i])
  if (r.state === 'newer' || !edited || f.state !== 'valid') {
    sector(file).set(sector(radio))
    return
  }
  if (!base || r.state !== 'valid') return
  const was = decodeArea(base).entries
  let entries = dedupe(r.entries)
  for (const key of new Set([...was, ...f.entries].map((entry) => entry.key))) {
    const now = getValue(f.entries, key)
    if (sameBytes(getValue(was, key), now)) continue
    entries = now == null ? deleteValue(entries, key) : setValue(entries, key, now)
  }
  sector(file).set(encodeArea(entries, sector(radio)))
}