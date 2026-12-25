// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The open-firmware codeplug's remaining tables for the LD-6100 editor (docs/spec/open-firmware-cps.md 7.2-7.3,
// migrated from the RadioFoundry site's codeplug/records.js): general settings and boot text, RX group lists, DTMF
// contacts and APRS configurations, with CSV import/export for the list tables. Encoders touch only their own bytes.

export const LIST_COUNTS = 0x20000 + 0x8d620 // FL + 0x8D620
export const LISTS = 0x20000 + 0x8d6a0 // FL + 0x8D6A0
export const LIST_SIZE = 80
export const LIST_COUNT = 76
export const RX_LIST_CONTACTS = 32
export const DTMF_CONTACTS = 0x2f88
export const DTMF_SIZE = 32
export const DTMF_COUNT = 63
export const APRS_BASE = 0x1588
export const APRS_SIZE = 0x40
export const APRS_COUNT = 8
export const GENERAL = 0x00e0
export const GENERAL_SIZE = 0x28
export const BOOT_TEXT = 0x7540

import { parseCsvRows } from './radioid.ts'

const decoder = new TextDecoder('utf-8', { fatal: false })
const encoder = new TextEncoder()
const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8)
const put16 = (b: Uint8Array, o: number, v: number): void => { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff }

function readName(b: Uint8Array, o: number, len: number): string {
  const part = b.subarray(o, o + len)
  let end = part.findIndex((x) => x === 0 || x === 0xff)
  if (end < 0) end = part.length
  return decoder.decode(part.subarray(0, end))
}
function writeName(b: Uint8Array, o: number, len: number, text: string): void {
  b.fill(0xff, o, o + len)
  const enc = encoder.encode(text)
  let size = Math.min(len, enc.length)
  while (size > 0 && (enc[size] & 0xc0) === 0x80) size--
  b.set(enc.subarray(0, size), o)
}

function decodeBcdId(b: Uint8Array, o: number): number {
  let w = ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
  let v = 0
  for (let i = 7; i >= 0; i--) {
    const d = w >>> (i * 4) & 0xf
    if (d > 9) return 0
    v = v * 10 + d
  }
  return v > 0xffffff ? 0 : v
}
function encodeBcdId(v: number): number[] {
  let n = Math.round(v)
  const out = [0, 0, 0, 0]
  for (let i = 0; i < 8; i++) {
    const d = n % 10
    n = Math.floor(n / 10)
    const byte = 3 - (i >> 1)
    out[byte] |= d << ((i & 1) * 4)
  }
  return out
}
// BCD frequency at 10 Hz in 4 bytes little-endian (fields.js getFreq/putFreq)
function getFreq(b: Uint8Array, o: number): number {
  let w = (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
  let v = 0
  for (let i = 0; i < 8; i++) { const d = w & 0xf; if (d > 9) return 0; v += d * 10 ** i; w >>>= 4 }
  return v ? v * 10 : 0
}
function putFreq(b: Uint8Array, o: number, hz: number): void {
  let n = Math.round(hz / 10), w = 0
  for (let i = 0; i < 8; i++) { w |= (n % 10) << (4 * i); n = Math.floor(n / 10) }
  b[o] = w & 0xff; b[o + 1] = (w >>> 8) & 0xff; b[o + 2] = (w >>> 16) & 0xff; b[o + 3] = (w >>> 24) & 0xff
}
function getCoord(hi: number, mid: number, lo: number): number {
  const v = (hi << 16) | (mid << 8) | lo
  const deg = (v >> 15) & 0xff, frac = Math.min(v & 0x7fff, 9999)
  const x = deg + frac / 10000
  return v & 0x800000 ? -x : x
}
function coordBytes(x: number): [number, number, number] {
  const a = Math.min(Math.abs(Number(x) || 0), 255.9999)
  let deg = Math.floor(a), frac = Math.round((a - deg) * 10000)
  if (frac > 9999) { deg++; frac = 0 }
  const v = (x < 0 ? 0x800000 : 0) | (deg << 15) | frac
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]
}

// --- General settings and boot text (7.3.2, 7.2) ---

export interface GeneralRecord {
  radioName: string
  dmrId: number
  groupHang: number
  privateHang: number
  bootLine1: string
  bootLine2: string
}

export function readGeneral(b: Uint8Array): GeneralRecord {
  const g = b.subarray(GENERAL, GENERAL + GENERAL_SIZE)
  return {
    radioName: readName(g, 0, 8), dmrId: decodeBcdId(g, 8),
    groupHang: g[0x18] === 0xff ? 0 : g[0x18], privateHang: g[0x19] === 0xff ? 0 : g[0x19],
    bootLine1: readName(b, BOOT_TEXT, 16), bootLine2: readName(b, BOOT_TEXT + 16, 16),
  }
}

export function writeGeneral(b: Uint8Array, s: GeneralRecord): void {
  if (encoder.encode(s.radioName).length > 8) throw new Error('Radio name must be at most 8 bytes.')
  if (!Number.isInteger(s.dmrId) || s.dmrId < 0 || s.dmrId > 0xffffff) throw new Error('Radio DMR ID must be between 0 and 16777215 (0 leaves it unset).')
  for (const [k, n] of [['bootLine1', s.bootLine1], ['bootLine2', s.bootLine2]] as const) if (encoder.encode(n).length > 16) throw new Error(`Boot text line ${k === 'bootLine1' ? 1 : 2} must be at most 16 bytes.`)
  const g = b.subarray(GENERAL, GENERAL + GENERAL_SIZE)
  writeName(g, 0, 8, s.radioName)
  if (s.dmrId) g.set(encodeBcdId(s.dmrId), 8)
  else g.fill(0xff, 8, 12)
  g[0x18] = Math.max(0, Math.min(255, Math.round(s.groupHang || 0)))
  g[0x19] = Math.max(0, Math.min(255, Math.round(s.privateHang || 0)))
  writeName(b, BOOT_TEXT, 16, s.bootLine1)
  writeName(b, BOOT_TEXT + 16, 16, s.bootLine2)
}

// --- RX group lists (7.3.6): 76 lists of up to 32 contact numbers, the count byte makes a list visible ---

export interface RxListRecord {
  number: number
  name: string
  contacts: number[]
}

export function readRxLists(b: Uint8Array): RxListRecord[] {
  const out: RxListRecord[] = []
  for (let n = 1; n <= LIST_COUNT; n++) {
    const count = b[LIST_COUNTS + n - 1]
    if (count === 0 || count === 0xff) continue
    const o = LISTS + (n - 1) * LIST_SIZE
    const contacts: number[] = []
    for (let i = 0; i < Math.min(count - 1, RX_LIST_CONTACTS); i++) {
      const c = u16(b, o + 16 + 2 * i)
      if (c === 0 || c > 1024) break
      contacts.push(c)
    }
    out.push({ number: n, name: readName(b, o, 16), contacts })
  }
  return out
}

export function writeRxLists(b: Uint8Array, lists: RxListRecord[], previous: RxListRecord[] = readRxLists(b)): void {
  const seen = new Set<number>()
  for (const l of lists) {
    if (!Number.isInteger(l.number) || l.number < 1 || l.number > LIST_COUNT) throw new Error(`RX list number must be between 1 and ${LIST_COUNT}.`)
    if (seen.has(l.number)) throw new Error(`RX list number ${l.number} is duplicated.`)
    seen.add(l.number)
    if (!l.name.trim() || encoder.encode(l.name).length > 16) throw new Error(`RX list ${l.number} name must be 1–16 bytes.`)
    if (l.contacts.length > RX_LIST_CONTACTS) throw new Error(`RX list "${l.name}" supports at most 32 contacts.`)
    if (l.contacts.some((n) => !Number.isInteger(n) || n < 1 || n > 1024)) throw new Error(`RX list "${l.name}" contact numbers must be between 1 and 1024.`)
  }
  const prev = new Map(previous.map((l) => [l.number, l]))
  const want = new Map(lists.map((l) => [l.number, l]))
  for (let n = 1; n <= LIST_COUNT; n++) {
    const o = LISTS + (n - 1) * LIST_SIZE
    const l = want.get(n), count = b[LIST_COUNTS + n - 1]
    if (!l) {
      if (count !== 0 && count !== 0xff) b[LIST_COUNTS + n - 1] = 0
      continue
    }
    const have = prev.get(n)
    if (!have || have.name !== l.name || have.contacts.join() !== l.contacts.join()) {
      b.fill(0, o, o + LIST_SIZE)
      writeName(b, o, 16, l.name)
      l.contacts.forEach((c, i) => put16(b, o + 16 + 2 * i, c))
      b[LIST_COUNTS + n - 1] = l.contacts.length + 1
    }
  }
}

// --- DTMF contacts (7.3.7): 63 entries, 16-byte name then up to 16 code digits in nibbles ---

export interface DtmfContactRecord {
  number: number
  name: string
  code: string
}

const DTMF = '0123456789ABCD*#'
export const validDtmf = (code: string): boolean => /^[0-9A-D*#]{1,16}$/i.test(String(code || ''))

function decodeDtmf(r: Uint8Array): { name: string; code: string } | null {
  if (r[0] === 0xff || r[0] === 0x00) return null
  let code = ''
  for (let i = 16; i < 32 && r[i] < 16; i++) code += DTMF[r[i]]
  return { name: readName(r, 0, 16), code }
}

export function readDtmfContacts(b: Uint8Array): DtmfContactRecord[] {
  const out: DtmfContactRecord[] = []
  for (let n = 1; n <= DTMF_COUNT; n++) {
    const d = decodeDtmf(b.subarray(DTMF_CONTACTS + (n - 1) * DTMF_SIZE, DTMF_CONTACTS + n * DTMF_SIZE))
    if (d) out.push({ number: n, ...d })
  }
  return out
}

export function writeDtmfContacts(b: Uint8Array, list: DtmfContactRecord[]): void {
  const seen = new Set<number>()
  for (const d of list) {
    if (!Number.isInteger(d.number) || d.number < 1 || d.number > DTMF_COUNT) throw new Error(`DTMF contact number must be between 1 and ${DTMF_COUNT}.`)
    if (seen.has(d.number)) throw new Error(`DTMF contact number ${d.number} is duplicated.`)
    seen.add(d.number)
    if (!d.name.trim() || encoder.encode(d.name).length > 16) throw new Error(`DTMF contact ${d.number} name must be 1–16 bytes.`)
    if (!validDtmf(d.code)) throw new Error(`DTMF contact "${d.name}" code must be 1–16 characters (0-9, A-D, *, #).`)
  }
  for (let n = 1; n <= DTMF_COUNT; n++) {
    const o = DTMF_CONTACTS + (n - 1) * DTMF_SIZE
    const r = b.subarray(o, o + DTMF_SIZE)
    const d = list.find((x) => x.number === n)
    if (!d) { r.fill(0xff); continue }
    const been = decodeDtmf(r)
    if (been && been.name === d.name && been.code === d.code.toUpperCase()) continue
    writeName(r, 0, 16, d.name)
    r.fill(0xff, 16, 32)
    let i = 0
    for (const ch of d.code.toUpperCase()) if (i < 16) r[16 + i++] = DTMF.indexOf(ch)
  }
}

// --- APRS configurations (7.3.8): 8 entries of 64 bytes ---

export interface AprsRecord {
  number: number
  name: string
  ssid: number
  lat: number
  lon: number
  path1: string
  path2: string
  symTable: string
  symCode: string
  comment: string
  txMHz: number
  baud300: boolean
  useFixed: boolean
  qsy: boolean
  silent: boolean
  ambiguity: number
}

const APRS_MAGIC = 0x4153

function getPath(r: Uint8Array, off: number): string {
  const call = readName(r, off, 6).replace(/ +$/, '')
  if (!call) return ''
  const ssid = r[off + 6]
  return ssid >= 1 && ssid <= 15 ? `${call}-${ssid}` : call
}
function putPath(r: Uint8Array, off: number, text: string): void {
  const [call, ssid] = String(text || '').toUpperCase().split('-')
  r.fill(0x20, off, off + 6)
  for (let i = 0; i < 6 && i < call.length; i++) r[off + i] = call.charCodeAt(i) & 0x7f
  const s = Number(ssid)
  r[off + 6] = s >= 1 && s <= 15 ? s : 0
}

function decodeAprs(r: Uint8Array): Omit<AprsRecord, 'number'> | null {
  const magic = u16(r, 0x3e)
  if (r[0] === 0xff || r[0] === 0x00 || (magic !== APRS_MAGIC && magic !== APRS_MAGIC - 1)) return null
  const flags = r[0x3d]
  const amb = magic === APRS_MAGIC ? flags >> 5 : (flags >> 4) & 7
  return {
    name: readName(r, 0, 8), ssid: r[0x08] <= 15 ? r[0x08] : 0,
    lat: getCoord(r[0x09], r[0x0a], r[0x0b]), lon: getCoord(r[0x0c], r[0x0d], r[0x0e]),
    path1: getPath(r, 0x0f), path2: getPath(r, 0x16),
    symTable: String.fromCharCode(r[0x1d]) || '/', symCode: String.fromCharCode(r[0x1e]) || '>',
    comment: readName(r, 0x1f, 23), txMHz: getFreq(r, 0x37) / 1e6,
    baud300: (flags & 0x01) !== 0, useFixed: (flags & 0x02) !== 0, qsy: (flags & 0x04) !== 0, silent: (flags & 0x08) !== 0,
    ambiguity: Math.min(amb, 4),
  }
}

export function readAprs(b: Uint8Array): AprsRecord[] {
  const out: AprsRecord[] = []
  for (let n = 1; n <= APRS_COUNT; n++) {
    const a = decodeAprs(b.subarray(APRS_BASE + (n - 1) * APRS_SIZE, APRS_BASE + n * APRS_SIZE))
    if (a) out.push({ number: n, ...a })
  }
  return out
}

function encodeAprs(a: AprsRecord, r: Uint8Array): void {
  const was = decodeAprs(r)
  if (!was) r.fill(0)
  writeName(r, 0, 8, a.name)
  r[0x08] = a.ssid & 0x0f
  if (!was || was.lat !== a.lat || was.lon !== a.lon) {
    r.set(coordBytes(a.lat), 0x09)
    r.set(coordBytes(a.lon), 0x0c)
  }
  if (!was || was.path1 !== a.path1) putPath(r, 0x0f, a.path1)
  if (!was || was.path2 !== a.path2) putPath(r, 0x16, a.path2)
  r[0x1d] = (a.symTable || '/').charCodeAt(0) & 0xff
  r[0x1e] = (a.symCode || '>').charCodeAt(0) & 0xff
  if (!was || was.comment !== a.comment) writeName(r, 0x1f, 24, a.comment)
  if (a.txMHz > 0) putFreq(r, 0x37, Math.round(a.txMHz * 1e6))
  else r.fill(0, 0x37, 0x3b)
  // Always the current layout: an old (0x4152) record is upgraded, as the firmware does
  r[0x3d] = (a.baud300 ? 1 : 0) | (a.useFixed ? 2 : 0) | (a.qsy ? 4 : 0) | (a.silent ? 8 : 0) | ((a.ambiguity & 7) << 5)
  put16(r, 0x3e, APRS_MAGIC)
}

export function writeAprs(b: Uint8Array, list: AprsRecord[]): void {
  const seen = new Set<number>()
  for (const a of list) {
    if (!Number.isInteger(a.number) || a.number < 1 || a.number > APRS_COUNT) throw new Error(`APRS profile number must be between 1 and ${APRS_COUNT}.`)
    if (seen.has(a.number)) throw new Error(`APRS profile number ${a.number} is duplicated.`)
    seen.add(a.number)
    if (!a.name.trim() || encoder.encode(a.name).length > 8) throw new Error(`APRS profile ${a.number} name must be 1–8 bytes.`)
    if (!Number.isFinite(a.lat) || Math.abs(a.lat) > 90 || !Number.isFinite(a.lon) || Math.abs(a.lon) > 180) throw new Error(`APRS profile "${a.name}" latitude/longitude is invalid.`)
    if (encoder.encode(a.comment).length > 23) throw new Error(`APRS profile "${a.name}" comment must be at most 23 bytes.`)
  }
  const want = new Map(list.map((a) => [a.number, a]))
  for (let n = 1; n <= APRS_COUNT; n++) {
    const o = APRS_BASE + (n - 1) * APRS_SIZE
    const r = b.subarray(o, o + APRS_SIZE)
    const a = want.get(n)
    if (!a) { if (decodeAprs(r)) r.fill(0xff); continue }
    encodeAprs(a, r)
  }
}

// --- CSV for the list tables ---

const quote = (v: string | number): string => { const s = String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
const headerIndex = (rows: string[][], ...names: string[]): number => (rows[0] || []).map((h) => h.trim().toLowerCase()).findIndex((h) => names.includes(h))

export function rxListsToCsv(lists: RxListRecord[]): string {
  return ['Number,Name,Contacts', ...lists.map((l) => [l.number, quote(l.name), quote(l.contacts.join(' '))].join(','))].join('\r\n') + '\r\n'
}

export function parseRxListsCsv(text: string): RxListRecord[] {
  const rows = parseCsvRows(text)
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one RX list row.')
  const cNum = headerIndex(rows, 'number', 'number (1-76)', 'no'), cName = headerIndex(rows, 'name'), cContacts = headerIndex(rows, 'contacts', 'contact numbers', 'members')
  if (cName < 0) throw new Error('CSV header must include Name (optional Number, Contacts).')
  const out: RxListRecord[] = []
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    const number = cNum >= 0 && r[cNum]?.trim() ? Number(r[cNum]) : i
    const contacts = (cContacts >= 0 ? r[cContacts] || '' : '').split(/[\s;|]+/).filter(Boolean).map(Number)
    out.push({ number, name: (r[cName] || '').trim(), contacts })
  }
  return out
}

export function dtmfToCsv(list: DtmfContactRecord[]): string {
  return ['Number,Name,Code', ...list.map((d) => `${d.number},${quote(d.name)},${quote(d.code)}`)].join('\r\n') + '\r\n'
}

export function parseDtmfCsv(text: string): DtmfContactRecord[] {
  const rows = parseCsvRows(text)
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one DTMF contact row.')
  const cNum = headerIndex(rows, 'number', 'no'), cName = headerIndex(rows, 'name'), cCode = headerIndex(rows, 'code', 'dtmf')
  if (cName < 0 || cCode < 0) throw new Error('CSV header must include Name and Code (optional Number).')
  return rows.slice(1).map((r, i) => ({ number: cNum >= 0 && r[cNum]?.trim() ? Number(r[cNum]) : i + 1, name: (r[cName] || '').trim(), code: (r[cCode] || '').trim().toUpperCase() }))
}

export function aprsToCsv(list: AprsRecord[]): string {
  const head = 'Number,Name,SSID,Lat,Lon,Path1,Path2,Symbol Table,Symbol Code,Comment,TX MHz,300 baud,Fixed,QSY,Silent,Ambiguity'
  return [head, ...list.map((a) => [a.number, quote(a.name), a.ssid, a.lat, a.lon, quote(a.path1), quote(a.path2), quote(a.symTable), quote(a.symCode), quote(a.comment), a.txMHz || '', a.baud300 ? 1 : 0, a.useFixed ? 1 : 0, a.qsy ? 1 : 0, a.silent ? 1 : 0, a.ambiguity].join(','))].join('\r\n') + '\r\n'
}

export function parseAprsCsv(text: string): AprsRecord[] {
  const rows = parseCsvRows(text)
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one APRS profile row.')
  const c = (...names: string[]) => headerIndex(rows, ...names)
  const idx = { num: c('number', 'no'), name: c('name'), ssid: c('ssid'), lat: c('lat', 'latitude'), lon: c('lon', 'longitude'), p1: c('path1'), p2: c('path2'), st: c('symbol table'), sc: c('symbol code'), cm: c('comment'), tx: c('tx mhz', 'tx'), b300: c('300 baud'), fixed: c('fixed'), qsy: c('qsy'), silent: c('silent'), amb: c('ambiguity') }
  if (idx.name < 0) throw new Error('CSV header must include Name.')
  const cell = (r: string[], at: number) => (at >= 0 ? (r[at] || '').trim() : '')
  return rows.slice(1).map((r, i) => ({
    number: idx.num >= 0 && cell(r, idx.num) ? Number(cell(r, idx.num)) : i + 1, name: cell(r, idx.name), ssid: Number(cell(r, idx.ssid) || 0),
    lat: Number(cell(r, idx.lat) || 0), lon: Number(cell(r, idx.lon) || 0), path1: cell(r, idx.p1), path2: cell(r, idx.p2),
    symTable: cell(r, idx.st) || '/', symCode: cell(r, idx.sc) || '>', comment: cell(r, idx.cm),
    txMHz: Number(cell(r, idx.tx) || 0), baud300: cell(r, idx.b300) === '1', useFixed: cell(r, idx.fixed) === '1',
    qsy: cell(r, idx.qsy) === '1', silent: cell(r, idx.silent) === '1', ambiguity: Math.max(0, Math.min(4, Number(cell(r, idx.amb) || 0))),
  }))
}