// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// LD-6100 offline codeplug editor primitives. Unknown bytes remain untouched when a codeplug is re-encoded.
// Channels, contacts and zones live here; general settings, RX group lists, DTMF contacts and APRS configurations
// come from tables.ts (migrated from the RadioFoundry site's codeplug/records.js).

import { parseCsvRows } from './radioid.ts'
import { readAprs, readDtmfContacts, readGeneral, readRxLists, writeAprs, writeDtmfContacts, writeGeneral, writeRxLists } from './tables.ts'
import type { AprsRecord, DtmfContactRecord, GeneralRecord, RxListRecord } from './tables.ts'
import { MODE_TAG_KEY, TAG_BASE_OWN, TAG_FALLBACK, TAG_TX, decodeKindParams, decodeTag, encodeKindParams, encodeTag, nameCheck, sameKindParams, tagLive } from './channel-kinds.ts'
import type { ChannelKindParams, ChannelTag } from './channel-kinds.ts'
import { decodeArea, dedupe, deleteValue, getValue, putArea, setValue } from './kv.ts'

export type { AprsRecord, DtmfContactRecord, GeneralRecord, RxListRecord } from './tables.ts'
export type { ChannelKindParams } from './channel-kinds.ts'

export const CODEPLUG_SIZE = 0x120000
/** Standard DMR All Call ID (0xFFFFFF); contact records of type 'All' always use it. */
export const ALL_CALL_ID = 0xffffff
const EE = 0
const FL = 0x20000
const CHANNELS = 1024
const CHANNEL_SIZE = 56
const CHANNELS_PER_BANK = 128
const BANK0 = 0x3780
const BANK1 = FL + 0x7b1b0
const BANK_STRIDE = 16 + CHANNELS_PER_BANK * CHANNEL_SIZE
const CONTACTS = FL + 0x87620
const CONTACT_SIZE = 24
const ZONE_BITMAP = 0x8010
const ZONE_DATA = 0x8030
const ZONE_SIZE = 0xb0
const ZONES = 68
const decoder = new TextDecoder('utf-8', { fatal: false })
const encoder = new TextEncoder()

export type ChannelBandwidth = '12.5k' | '25k'

export interface ChannelRecord {
  number: number
  name: string
  rxMHz: number
  txMHz: number
  /** Base record mode. A native kind channel (P25/NXDN/YSF…) keeps the DMR stand-in record in this field. */
  mode: 'FM' | 'DMR'
  /** FM filter bandwidth: bit 0x02 of channel byte 0x33 (0 = 12.5 kHz narrow, 1 = 25 kHz wide). Digital modes use 12.5 kHz. */
  bandwidth: ChannelBandwidth
  power: number
  rxTone: string
  txTone: string
  rxOnly: boolean
  colorCode: number
  timeslot: 1 | 2
  contact: number
  rxList: number
  /** Native RFKV channel tag kind (0/absent = plain FM/DMR channel). */
  kind?: number
  kindTx?: boolean
  kindBaseOwn?: boolean
  kindParams?: ChannelKindParams | null
  /** Original tag bytes, kept so unchanged parameters round-trip byte for byte. */
  kindRaw?: number[]
}

export interface ContactRecord {
  number: number
  name: string
  id: number
  type: 'Group' | 'Private' | 'All'
}

export interface ZoneRecord {
  slot: number
  name: string
  channels: number[]
}

export interface CodeplugDocument {
  bytes: Uint8Array
  channels: ChannelRecord[]
  contacts: ContactRecord[]
  zones: ZoneRecord[]
  general: GeneralRecord
  rxLists: RxListRecord[]
  dtmfContacts: DtmfContactRecord[]
  aprs: AprsRecord[]
}

const channelBitmap = (bank: number) => bank === 0 ? BANK0 : BANK1 + (bank - 1) * BANK_STRIDE
const channelAddress = (number: number) => channelBitmap(Math.floor((number - 1) / CHANNELS_PER_BANK)) + 16 + ((number - 1) % CHANNELS_PER_BANK) * CHANNEL_SIZE
const u16 = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8)
const put16 = (bytes: Uint8Array, offset: number, value: number) => { bytes[offset] = value & 0xff; bytes[offset + 1] = (value >>> 8) & 0xff }
const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(Number(n) || 0)))

function decodeBcd(bytes: Uint8Array, offset: number, digits = 8): number | null {
  let value = 0
  let word = (bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16 | bytes[offset + 3] << 24) >>> 0
  for (let index = 0; index < digits; index++) {
    const digit = word & 0xf
    if (digit > 9) return null
    value += digit * 10 ** index
    word >>>= 4
  }
  return value
}

function decodeBcdId(bytes: Uint8Array, offset: number): number | null {
  let word = (bytes[offset] << 24 | bytes[offset + 1] << 16 | bytes[offset + 2] << 8 | bytes[offset + 3]) >>> 0
  let value = 0
  for (let index = 7; index >= 0; index--) {
    const digit = word >>> (index * 4) & 0xf
    if (digit > 9) return null
    value = value * 10 + digit
  }
  return value
}

function encodeBcd(value: number, digits = 8): number {
  let packed = 0
  let n = Math.round(value)
  for (let i = 0; i < digits; i++) { packed |= (n % 10) << (4 * i); n = Math.floor(n / 10) }
  return packed >>> 0
}

function readName(bytes: Uint8Array, offset: number, length: number): string {
  const part = bytes.subarray(offset, offset + length)
  let end = part.findIndex((byte) => byte === 0 || byte === 0xff)
  if (end < 0) end = part.length
  return decoder.decode(part.subarray(0, end))
}

function writeName(bytes: Uint8Array, offset: number, length: number, text: string): void {
  bytes.fill(0xff, offset, offset + length)
  const encoded = encoder.encode(text)
  let size = Math.min(length, encoded.length)
  while (size > 0 && (encoded[size] & 0xc0) === 0x80) size--
  bytes.set(encoded.subarray(0, size), offset)
}

function readTone(bytes: Uint8Array, offset: number): string {
  const word = u16(bytes, offset)
  if (word === 0 || word === 0xffff) return ''
  if (word & 0x8000) {
    const digits = [8, 4, 0].map((shift) => (word >>> shift) & 0xf)
    if (digits.some((digit) => digit > 7)) return ''
    return `D${digits.join('')}${word & 0x4000 ? 'I' : 'N'}`
  }
  if (word & 0x4000) return ''
  const digits = [12, 8, 4, 0].map((shift) => (word >>> shift) & 0xf)
  if (digits.some((digit) => digit > 9)) return ''
  const value = Number(digits.join('')) / 10
  return value >= 30 && value <= 300 ? value.toFixed(1) : ''
}

function writeTone(bytes: Uint8Array, offset: number, tone: string): void {
  const value = tone.trim().toUpperCase()
  let word = 0xffff
  const dcs = /^D?([0-7]{1,3})([NI])?$/.exec(value)
  const ctcss = /^(\d{2,3})(?:\.(\d))?$/.exec(value)
  if (dcs) {
    const code = dcs[1].padStart(3, '0')
    word = 0x8000 | (dcs[2] === 'I' ? 0x4000 : 0) | (Number(code[0]) << 8) | (Number(code[1]) << 4) | Number(code[2])
  } else if (ctcss) {
    const tenthHz = Number(ctcss[1]) * 10 + Number(ctcss[2] || 0)
    if (tenthHz >= 300 && tenthHz <= 3000) word = encodeBcd(tenthHz, 4) & 0xffff
  } else if (value) throw new Error(`Invalid CTCSS/DCS tone: ${tone}`)
  put16(bytes, offset, word)
}

function isChannelUsed(bytes: Uint8Array, number: number): boolean {
  const bit = number - 1
  return (bytes[channelBitmap(Math.floor(bit / 128)) + (bit % 128 >> 3)] & (1 << (bit & 7))) !== 0
}

function readChannels(bytes: Uint8Array): ChannelRecord[] {
  const channels: ChannelRecord[] = []
  for (let number = 1; number <= CHANNELS; number++) {
    if (!isChannelUsed(bytes, number)) continue
    const address = channelAddress(number)
    const rx = decodeBcd(bytes, address + 0x10)
    const tx = decodeBcd(bytes, address + 0x14)
    if (!rx || !tx) continue
    channels.push({
      number, name: readName(bytes, address, 16), rxMHz: rx / 100_000, txMHz: tx / 100_000,
      mode: bytes[address + 0x18] === 1 ? 'DMR' : 'FM',
      bandwidth: (bytes[address + 0x33] & 0x02) !== 0 ? '25k' : '12.5k',
      power: bytes[address + 0x19],
      rxTone: readTone(bytes, address + 0x20), txTone: readTone(bytes, address + 0x22),
      rxOnly: (bytes[address + 0x33] & 0x04) !== 0,
      colorCode: bytes[address + 0x2c] & 0x0f,
      timeslot: bytes[address + 0x31] & 0x40 ? 2 : 1,
      contact: u16(bytes, address + 0x2e),
      rxList: bytes[address + 0x2b],
    })
  }
  return channels
}

// Native P25/NXDN/YSF/trunk channels keep a safe DMR stand-in record plus a tag in the settings area. Read the tags
// after the base records so a tagged channel is not mistaken for plain DMR.
function readChannelKinds(bytes: Uint8Array, channels: ChannelRecord[]): void {
  const area = decodeArea(bytes)
  if (area.state !== 'valid') return
  const entries = dedupe(area.entries)
  for (const channel of channels) {
    const raw = getValue(entries, MODE_TAG_KEY + channel.number - 1)
    const tag = decodeTag(raw)
    if (!raw || !tag || !tagLive(tag, channel)) continue
    channel.kind = tag.kind
    channel.kindTx = (tag.flags & TAG_TX) !== 0
    channel.kindBaseOwn = (tag.flags & TAG_BASE_OWN) !== 0
    channel.kindRaw = Array.from(raw)
    channel.kindParams = decodeKindParams(tag.kind, tag.params)
  }
}

function readContacts(bytes: Uint8Array): ContactRecord[] {
  const contacts: ContactRecord[] = []
  for (let number = 1; number <= 1024; number++) {
    const offset = CONTACTS + (number - 1) * CONTACT_SIZE
    if (bytes[offset] === 0xff || bytes[offset + 0x14] > 2) continue
    const typeIndex = bytes[offset + 0x14]
    const id = typeIndex === 2 ? ALL_CALL_ID : ((decodeBcdId(bytes, offset + 0x10) ?? 0) > 0xffffff ? 0 : decodeBcdId(bytes, offset + 0x10) ?? 0)
    if (!id) continue
    contacts.push({ number, name: readName(bytes, offset, 16), id, type: (['Group', 'Private', 'All'] as const)[typeIndex] })
  }
  return contacts
}

function readZones(bytes: Uint8Array): ZoneRecord[] {
  const zones: ZoneRecord[] = []
  for (let slot = 0; slot < ZONES; slot++) {
    if (!(bytes[ZONE_BITMAP + (slot >> 3)] & (1 << (slot & 7)))) continue
    const offset = ZONE_DATA + slot * ZONE_SIZE
    if (bytes[offset] === 0 || bytes[offset] === 0xff) continue
    const channels: number[] = []
    for (let i = 0; i < 80; i++) {
      const number = u16(bytes, offset + 16 + i * 2)
      if (!number) break
      channels.push(number)
    }
    zones.push({ slot, name: readName(bytes, offset, 16), channels })
  }
  return zones
}

export function decodeCodeplug(source: Uint8Array): CodeplugDocument {
  if (source.length < 0x80000) throw new Error('File is too small to be a supported RadioFoundry codeplug image.')
  const bytes = new Uint8Array(Math.max(source.length, CODEPLUG_SIZE)).fill(0xff)
  bytes.set(source)
  const channels = readChannels(bytes)
  readChannelKinds(bytes, channels)
  return { bytes, channels, contacts: readContacts(bytes), zones: readZones(bytes),
    general: readGeneral(bytes), rxLists: readRxLists(bytes), dtmfContacts: readDtmfContacts(bytes), aprs: readAprs(bytes) }
}

export function blankCodeplug(): CodeplugDocument {
  const bytes = new Uint8Array(CODEPLUG_SIZE).fill(0xff)
  bytes.fill(0, BANK0, BANK0 + 16)
  for (let bank = 1; bank < 8; bank++) bytes.fill(0, BANK1 + (bank - 1) * BANK_STRIDE, BANK1 + (bank - 1) * BANK_STRIDE + 16)
  bytes.fill(0, ZONE_BITMAP, ZONE_BITMAP + Math.ceil(ZONES / 8))
  bytes.fill(0, ZONE_DATA, ZONE_DATA + ZONES * ZONE_SIZE)
  bytes.fill(0, FL + 0x8d620, FL + 0x8d620 + 76)
  return decodeCodeplug(bytes)
}

function writeChannel(bytes: Uint8Array, channel: ChannelRecord): void {
  if (!Number.isInteger(channel.number) || channel.number < 1 || channel.number > CHANNELS) throw new Error('Channel number is out of range.')
  if (!channel.name.trim() || encoder.encode(channel.name).length > 16) throw new Error(`Channel ${channel.number} name must be 1–16 bytes.`)
  const address = channelAddress(channel.number)
  const rxHz = Math.round(Number(channel.rxMHz) * 1_000_000)
  const txHz = Math.round(Number(channel.txMHz) * 1_000_000)
  if (!(rxHz > 0 && rxHz < 1_000_000_000 && txHz > 0 && txHz < 1_000_000_000)) throw new Error(`Channel ${channel.number} frequency is invalid.`)
  if (decodeBcd(bytes, address + 0x10) === null || decodeBcd(bytes, address + 0x14) === null) {
    bytes.fill(0, address, address + CHANNEL_SIZE)
    bytes.fill(0xff, address, address + 16)
    put16(bytes, address + 0x20, 0xffff)
    put16(bytes, address + 0x22, 0xffff)
    bytes[address + 0x28] = 0x16
  }
  writeName(bytes, address, 16, channel.name)
  for (const [at, hz] of [[0x10, rxHz], [0x14, txHz]] as const) {
    const packed = encodeBcd(Math.round(hz / 10))
    bytes[address + at] = packed & 0xff
    bytes[address + at + 1] = packed >>> 8 & 0xff
    bytes[address + at + 2] = packed >>> 16 & 0xff
    bytes[address + at + 3] = packed >>> 24 & 0xff
  }
  bytes[address + 0x18] = channel.kind || channel.mode === 'DMR' ? 1 : 0
  bytes[address + 0x19] = clampByte(channel.power)
  writeTone(bytes, address + 0x20, channel.rxTone)
  writeTone(bytes, address + 0x22, channel.txTone)
  const colorCode = Number.isInteger(channel.colorCode) ? Math.max(0, Math.min(15, channel.colorCode)) : 0
  bytes[address + 0x2c] = (bytes[address + 0x2c] & 0xf0) | colorCode
  bytes[address + 0x31] = (bytes[address + 0x31] & ~0x40) | (channel.timeslot === 2 ? 0x40 : 0)
  put16(bytes, address + 0x2e, Math.max(0, Math.min(0xffff, Math.round(Number(channel.contact) || 0))))
  bytes[address + 0x2b] = clampByte(channel.rxList)
  bytes[address + 0x33] = (bytes[address + 0x33] & ~(0x04 | 0x02)) | (channel.rxOnly ? 0x04 : 0) | (channel.bandwidth === '25k' ? 0x02 : 0)
  const bank = Math.floor((channel.number - 1) / CHANNELS_PER_BANK)
  const bit = channel.number - 1 - bank * CHANNELS_PER_BANK
  bytes[channelBitmap(bank) + (bit >> 3)] |= 1 << (bit & 7)
}

function writeContact(bytes: Uint8Array, contact: ContactRecord): void {
  if (!Number.isInteger(contact.number) || contact.number < 1 || contact.number > 1024) throw new Error('Contact number is out of range.')
  if (!contact.name.trim() || encoder.encode(contact.name).length > 16) throw new Error(`Contact ${contact.number} name must be 1–16 bytes.`)
  const id = contact.type === 'All' ? ALL_CALL_ID : contact.id
  if (!Number.isInteger(id) || id < 1 || id > ALL_CALL_ID) throw new Error(`Contact ${contact.number} DMR ID is invalid.`)
  const offset = CONTACTS + (contact.number - 1) * CONTACT_SIZE
  writeName(bytes, offset, 16, contact.name)
  const packed = encodeBcd(id)
  bytes[offset + 0x10] = packed >>> 24 & 0xff
  bytes[offset + 0x11] = packed >>> 16 & 0xff
  bytes[offset + 0x12] = packed >>> 8 & 0xff
  bytes[offset + 0x13] = packed & 0xff
  bytes[offset + 0x14] = ['Group', 'Private', 'All'].indexOf(contact.type)
}

function encodeChannelKindTag(channel: ChannelRecord, previous: ChannelTag | null): Uint8Array {
  const kind = channel.kind as number
  const src = previous && previous.kind === kind ? previous : null
  const decoded = src ? decodeKindParams(kind, src.params) : null
  let params: Uint8Array
  if (src && decoded && sameKindParams(channel.kindParams ?? decoded, decoded)) params = src.params.slice()
  else if (src && !decoded) params = src.params.slice()
  else params = encodeKindParams(kind, channel.kindParams ?? null, src?.params ?? null)
  let flags = src ? src.flags : TAG_TX
  flags = (flags & ~(TAG_TX | TAG_BASE_OWN)) | (channel.kindTx ? TAG_TX : 0) | (channel.kindBaseOwn ? TAG_BASE_OWN : 0)
  const fallback = (flags & TAG_FALLBACK) !== 0
  return encodeTag({
    kind, system: src ? src.system : 0xff, check: nameCheck(channel.name), flags,
    fbChan: fallback ? src?.fbChan ?? 0 : 0, fbCheck: fallback ? src?.fbCheck ?? 0 : 0, params,
  })
}

// Keep the settings area's channel tags in sync with channels: tagged channels get their tag (with the kind's
// parameters and the new name check), and tags of channels switched back to plain FM/DMR are removed. Unrelated keys
// and stale tags are untouched; a newer-version settings area is never rewritten.
function writeChannelKinds(bytes: Uint8Array, document: CodeplugDocument): void {
  const area = decodeArea(bytes)
  if (area.state === 'newer') return
  const have = area.state === 'valid' ? dedupe(area.entries) : []
  let entries = have
  const baseChannels = readChannels(document.bytes)
  const baseNames = new Map(baseChannels.map((channel) => [channel.number, channel.name]))
  const baseArea = decodeArea(document.bytes)
  const baseEntries = baseArea.state === 'valid' ? dedupe(baseArea.entries) : []
  const baseTagged = new Set<number>()
  if (baseArea.state === 'valid') {
    for (const channel of baseChannels) {
      const key = MODE_TAG_KEY + channel.number - 1
      const tag = decodeTag(getValue(baseEntries, key))
      if (tag && tagLive(tag, channel)) baseTagged.add(key)
    }
  }
  const current = new Map(document.channels.map((channel) => [channel.number, channel]))
  const tagged = new Map<number, ChannelRecord>()
  for (const channel of document.channels) if (channel.kind) tagged.set(MODE_TAG_KEY + channel.number - 1, channel)
  for (const entry of have) {
    if (!baseTagged.has(entry.key) || tagged.has(entry.key)) continue
    const number = entry.key - MODE_TAG_KEY + 1
    const tag = decodeTag(entry.value)
    const now = current.get(number)
    const oldName = baseNames.get(number)
    if (!now || (tag && (tag.check === nameCheck(now.name) || (oldName != null && tag.check === nameCheck(oldName))))) {
      entries = deleteValue(entries, entry.key)
    }
  }
  for (const [key, channel] of tagged) {
    if (channel.number < 1 || channel.number > CHANNELS) continue
    const previous = decodeTag(getValue(entries, key))
    const value = encodeChannelKindTag(channel, previous)
    const old = getValue(entries, key)
    if (!old || old.length !== value.length || !old.every((byte, index) => byte === value[index])) entries = setValue(entries, key, value)
  }
  if (entries !== have) putArea(bytes, entries)
}

export function encodeCodeplug(document: CodeplugDocument): Uint8Array {
  const bytes = document.bytes.slice()
  const wanted = new Set(document.channels.map((channel) => channel.number))
  for (let number = 1; number <= CHANNELS; number++) {
    if (isChannelUsed(bytes, number) && !wanted.has(number)) {
      const bit = number - 1
      bytes[channelBitmap(Math.floor(bit / 128)) + (bit % 128 >> 3)] &= ~(1 << (bit & 7))
    }
  }
  document.channels.forEach((channel) => writeChannel(bytes, channel))
  writeChannelKinds(bytes, document)
  const keptContacts = new Set(document.contacts.map((contact) => contact.number))
  for (const contact of readContacts(document.bytes)) {
    if (!keptContacts.has(contact.number)) {
      bytes.fill(0xff, CONTACTS + (contact.number - 1) * CONTACT_SIZE, CONTACTS + contact.number * CONTACT_SIZE)
      for (const channel of document.channels) {
        const address = channelAddress(channel.number)
        if (u16(bytes, address + 0x2e) === contact.number) put16(bytes, address + 0x2e, 0)
      }
    }
  }
  document.contacts.forEach((contact) => writeContact(bytes, contact))
  if (document.zones.length > ZONES) throw new Error(`At most ${ZONES} zones are supported.`)
  bytes.fill(0, ZONE_BITMAP, ZONE_BITMAP + Math.ceil(ZONES / 8))
  for (let slot = 0; slot < ZONES; slot++) {
    const zone = document.zones[slot]
    if (!zone) continue
    if (!zone.name.trim() || encoder.encode(zone.name).length > 16) throw new Error(`Zone ${slot + 1} name must be 1–16 bytes.`)
    if (zone.channels.length > 80) throw new Error(`Zone "${zone.name}" supports at most 80 channels.`)
    const offset = ZONE_DATA + slot * ZONE_SIZE
    const previous = bytes.subarray(offset, offset + ZONE_SIZE)
    const same = zone.slot === slot && readName(previous, 0, 16) === zone.name && readZones(document.bytes).find((item) => item.slot === slot)?.channels.join() === zone.channels.join()
    if (!same) {
      bytes.fill(0, offset, offset + ZONE_SIZE)
      writeName(bytes, offset, 16, zone.name)
      zone.channels.forEach((number, index) => put16(bytes, offset + 16 + 2 * index, number))
    }
    zone.slot = slot
    bytes[ZONE_BITMAP + (slot >> 3)] |= 1 << (slot & 7)
  }
  if (String.fromCharCode(...bytes.subarray(0x6000, 0x6004)) === 'LUCZ') {
    document.zones.forEach((zone, slot) => {
      if (bytes[0x6004 + slot] >= zone.channels.length) bytes[0x6004 + slot] = 0
    })
    const allChannels = bytes[0x6048] | (bytes[0x6049] << 8)
    if (!document.channels.some((channel) => channel.number === allChannels + 1)) {
      bytes[0x6048] = 0
      bytes[0x6049] = 0
    }
  }
  writeGeneral(bytes, document.general)
  writeRxLists(bytes, document.rxLists, readRxLists(document.bytes))
  writeDtmfContacts(bytes, document.dtmfContacts)
  writeAprs(bytes, document.aprs)
  return bytes
}

export function parseChannelCsv(text: string): ChannelRecord[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim())
  if (lines.length < 2) throw new Error('CSV file needs a header row and at least one channel row.')
  const parseLine = (line: string) => {
    const cells: string[] = []
    let value = '', quoted = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"' && quoted && line[i + 1] === '"') { value += '"'; i++ }
      else if (ch === '"') quoted = !quoted
      else if (ch === ',' && !quoted) { cells.push(value); value = '' }
      else value += ch
    }
    cells.push(value)
    return cells
  }
  const header = parseLine(lines[0]).map((cell) => cell.trim().toLowerCase())
  const column = (...names: string[]) => header.findIndex((name) => names.includes(name))
  const index = { name: column('name', 'channel name'), rx: column('rx mhz', 'rx', 'rx frequency'), tx: column('tx mhz', 'tx', 'tx frequency'), mode: column('mode', 'type'), bw: column('bandwidth', 'bw'), power: column('power'), rxTone: column('rx tone'), txTone: column('tx tone') }
  if (index.name < 0 || index.rx < 0 || index.tx < 0) throw new Error('CSV header must include Name, RX MHz and TX MHz.')
  const bandwidth = (value: string | undefined): ChannelBandwidth => /^(25|25\s*k|25\s*khz|wide)$/i.test((value || '').trim()) ? '25k' : '12.5k'
  return lines.slice(1).map((line, row) => {
    const cells = parseLine(line)
    const numeric = (at: number, fallback: number) => at < 0 || !cells[at]?.trim() ? fallback : Number(cells[at])
    return { number: row + 1, name: cells[index.name]?.trim() || `Channel ${row + 1}`, rxMHz: numeric(index.rx, NaN), txMHz: numeric(index.tx, NaN),
      mode: cells[index.mode]?.trim().toUpperCase() === 'DMR' ? 'DMR' : 'FM', bandwidth: bandwidth(index.bw < 0 ? undefined : cells[index.bw]), power: numeric(index.power, 0), rxTone: index.rxTone < 0 ? '' : cells[index.rxTone]?.trim() || '', txTone: index.txTone < 0 ? '' : cells[index.txTone]?.trim() || '',
      rxOnly: false, colorCode: 0, timeslot: 1, contact: 0, rxList: 0 }
  })
}

export function channelsToCsv(channels: ChannelRecord[]): string {
  const quote = (value: string | number) => { const text = String(value); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text }
  return [['Name', 'RX MHz', 'TX MHz', 'Mode', 'Bandwidth', 'Power', 'RX Tone', 'TX Tone'], ...channels.map(({ name, rxMHz, txMHz, mode, bandwidth, power, rxTone, txTone }) => [name, rxMHz.toFixed(5), txMHz.toFixed(5), mode, bandwidth === '25k' ? '25 kHz' : '12.5 kHz', power, rxTone, txTone])].map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n'
}

const csvQuote = (value: string | number): string => { const text = String(value); return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text }
const csvCol = (head: string[], ...names: string[]): number => head.findIndex((h) => names.includes(h))

export function parseContactsCsv(text: string, startNumber = 1): ContactRecord[] {
  const rows = parseCsvRows(text)
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one contact row.')
  const head = rows[0].map((h) => h.trim().toLowerCase())
  const cName = csvCol(head, 'name', 'contact name'), cId = csvCol(head, 'dmr id', 'id', 'radio id'), cType = csvCol(head, 'type', 'call type'), cNum = csvCol(head, 'number', 'no')
  if (cName < 0 || cId < 0) throw new Error('CSV header must include Name and DMR ID (optional Number, Type).')
  const types: Record<string, ContactRecord['type']> = { group: 'Group', private: 'Private', all: 'All' }
  return rows.slice(1).map((cells, row) => {
    const typeText = (cType >= 0 ? cells[cType] || '' : '').trim().toLowerCase()
    const type = types[typeText] || 'Group'
    const id = type === 'All' ? ALL_CALL_ID : Number(cells[cId])
    const number = cNum >= 0 && cells[cNum]?.trim() ? Number(cells[cNum]) : startNumber + row
    if (!Number.isInteger(id) || id < 1 || id > ALL_CALL_ID) throw new Error(`Contact ${number} DMR ID is invalid.`)
    return { number, name: (cells[cName] || '').trim() || `Contact ${number}`, id, type }
  })
}

export function contactsToCsv(contacts: ContactRecord[]): string {
  return [['Number', 'Name', 'DMR ID', 'Type'], ...contacts.map((c) => [c.number, c.name, c.type === 'All' ? ALL_CALL_ID : c.id, c.type])].map((row) => row.map(csvQuote).join(',')).join('\r\n') + '\r\n'
}

// Zones CSV: one row per zone, Channel 1..N columns hold channel numbers
export function parseZonesCsv(text: string): ZoneRecord[] {
  const rows = parseCsvRows(text)
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one zone row.')
  const head = rows[0].map((h) => h.trim().toLowerCase())
  const cName = csvCol(head, 'name', 'zone name')
  const channelCols = head.map((h, i) => (/^(channel|ch)\s*\d+$/.test(h) ? i : -1)).filter((i) => i >= 0)
  if (cName < 0 || !channelCols.length) throw new Error('CSV header must include Name and Channel 1..N columns.')
  return rows.slice(1).map((cells, slot) => ({
    slot, name: (cells[cName] || '').trim() || `Zone ${slot + 1}`,
    channels: channelCols.map((i) => Number(cells[i])).filter((n) => Number.isInteger(n) && n >= 1 && n <= 1024),
  }))
}

export function zonesToCsv(zones: ZoneRecord[]): string {
  const width = Math.max(1, ...zones.map((z) => z.channels.length))
  const head = ['Name', ...Array.from({ length: width }, (_, i) => `Channel ${i + 1}`)]
  return [head, ...zones.map((z) => [z.name, ...Array.from({ length: width }, (_, i) => z.channels[i] ?? '')])].map((row) => row.map(csvQuote).join(',')).join('\r\n') + '\r\n'
}
