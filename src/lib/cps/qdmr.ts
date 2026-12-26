// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// qdmr's YAML codeplug (docs/spec/qdmr-yaml.md) into the LD-6100 editor model. Migrated from the RadioFoundry site's
// codeplug/qdmr.js (import side): radio IDs/default DMR ID, contacts, RX group lists, DTMF contacts, APRS systems,
// channels, zones and the general settings the LD-6100 holds. Fields the LD-6100 record layout doesn't carry yet are
// reported in notes rather than dropped silently.

import { parse, Tag } from './yaml.ts'
import type { YamlValue } from './yaml.ts'
import type { ChannelRecord, ContactRecord, ZoneRecord } from './codeplug.ts'
import { validDtmf } from './tables.ts'
import type { AprsRecord, DtmfContactRecord, GeneralRecord, RxListRecord } from './tables.ts'

export class QdmrError extends Error {
  code: string
  detail: string
  constructor(code: string, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'QdmrError'
    this.code = code
    this.detail = detail
  }
}

export const QDMR_VERSION = '0.15.1'

export interface ImportNote { code: string; n: number }
export interface QdmrImport {
  channels: ChannelRecord[]
  contacts: ContactRecord[]
  rxLists: RxListRecord[]
  dtmfContacts: DtmfContactRecord[]
  aprs: AprsRecord[]
  zones: ZoneRecord[]
  general: Partial<GeneralRecord>
  notes: ImportNote[]
}

const CHANNELS_MAX = 1024
const CONTACTS_MAX = 1024
const RX_LISTS_MAX = 76
const RX_LIST_CONTACTS = 32
const DTMF_MAX = 63
const APRS_MAX = 8
const ZONES_MAX = 68
const ZONE_CHANNELS_MAX = 80
const NAME_BYTES = 16
const RADIO_NAME_BYTES = 8
const BOOT_BYTES = 16
const APRS_NAME_BYTES = 8
const APRS_COMMENT_BYTES = 23

const POWER: { [key: string]: number } = { Min: 1, Low: 3, Mid: 6, High: 9, Max: 10 }
const CALL: { [key: string]: ContactRecord['type'] } = { GroupCall: 'Group', PrivateCall: 'Private', AllCall: 'All' }
const ALL_CALL_ID = 0xffffff

// qdmr's APRS icon names and the symbol each stands for in the primary table ('/')
const ICONS: { [key: string]: string } = {
  PoliceStation: '!', None: '"', Digipeater: '#', Phone: '$', DXCluster: '%', HFGateway: '&', SmallPlane: "'",
  MobileSatelliteStation: '(', WheelChair: ')', Snowmobile: '*', RedCross: '+', BoyScout: ',', Home: '-', X: '.',
  RedDot: '/', Circle0: '0', Circle1: '1', Circle2: '2', Circle3: '3', Circle4: '4', Circle5: '5', Circle6: '6',
  Circle7: '7', Circle8: '8', Circle9: '9', Fire: ':', Campground: ';', Motorcycle: '<', RailEngine: '=', Car: '>',
  FileServer: '?', HCFuture: '@', AidStation: 'A', BBS: 'B', Canoe: 'C', Eyeball: 'E', Tractor: 'F', GridSquare: 'G',
  Hotel: 'H', TCPIP: 'I', School: 'K', Logon: 'L', MacOS: 'M', NTSStation: 'N', Balloon: 'O', PoliceCar: 'P', TBD: 'Q',
  RV: 'R', Shuttle: 'S', SSTV: 'T', Bus: 'U', ATV: 'V', WXService: 'W', Helo: 'X', Yacht: 'Y', Windows: 'Z',
  Jogger: '[', Triangle: '\\', PBBS: ']', LargePlane: '^', WXStation: '_', DishAntenna: '`', Ambulance: 'a', Bike: 'b',
  ICP: 'c', FireStation: 'd', Horse: 'e', FireTruck: 'f', Glider: 'g', Hospital: 'h', IOTA: 'i', Jeep: 'j',
  SmallTruck: 'k', Laptop: 'l', MicE: 'm', Node: 'n', EOC: 'o', Rover: 'p', Grid: 'q', Antenna: 'r', PowerBoat: 's',
  TruckStop: 't', TruckLarge: 'u', Van: 'v', Water: 'w', XAPRS: 'x', Yagi: 'y', Shelter: 'z',
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const isTag = (value: YamlValue | undefined, tag?: string): value is Tag => value instanceof Tag && (tag === undefined || value.tag === tag)
const untag = (value: YamlValue | undefined): YamlValue | undefined => (value instanceof Tag ? value.value : value)
const isMap = (value: YamlValue | undefined): value is { [key: string]: YamlValue } =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Tag)
const text = (value: YamlValue | undefined): string => {
  const v = untag(value)
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') return ''
  return String(v)
}
const num = (value: YamlValue | undefined): number => Number(untag(value)) || 0

const clipBytes = (value: string, max: number, note: (code: string) => void): string => {
  const bytes = encoder.encode(value)
  if (bytes.length <= max) return value
  note('shortened')
  let size = max
  while (size > 0 && (bytes[size] & 0xc0) === 0x80) size--
  return decoder.decode(bytes.subarray(0, size))
}

// A frequency in Hz on the 10 Hz grid: "439.5625 MHz", "145 kHz", or a bare number in MHz; null if not one
export function parseFrequency(value: YamlValue | undefined): number | null {
  const v = untag(value)
  if (typeof v === 'number') return v > 0 ? Math.round(v * 1e5) * 10 : null
  const m = /^\s*([0-9]*\.?[0-9]+)\s*(GHz|MHz|kHz|Hz)?\s*$/i.exec(String(v ?? ''))
  if (!m) return null
  const scale = ({ ghz: 1e9, mhz: 1e6, khz: 1e3, hz: 1 } as { [key: string]: number })[(m[2] || 'MHz').toLowerCase()]
  const hz = Math.round((Number(m[1]) * scale) / 10) * 10
  return hz > 0 && hz < 1e10 ? hz : null
}

// A duration in milliseconds: "3 min", "45 s", "500 ms", a bare number in seconds; 0 for off/infinite; null for
// !default or nothing
export function parseDuration(value: YamlValue | undefined): number | null {
  if (value == null || isTag(value, '!default')) return null
  const v = untag(value)
  if (typeof v === 'number') return v * 1000
  const s = String(v).trim()
  if (/^(infinite|off|none|disabled?)$/i.test(s)) return 0
  const m = /^([0-9]*\.?[0-9]+)\s*(ms|s|sec|min|h)?$/i.exec(s)
  if (!m) return null
  const scale = ({ ms: 1, s: 1000, sec: 1000, min: 60000, h: 3600000 } as { [key: string]: number })[(m[2] || 's').toLowerCase()]
  return Number(m[1]) * scale
}

const round4 = (x: number): number => Math.round(x * 10000) / 10000

// Maidenhead locator (4, 6 or 8 characters) to the center of its square; null if not a locator
export function fromLocator(loc: string): { lat: number; lon: number } | null {
  const s = String(loc ?? '').trim().toUpperCase()
  if (!/^[A-R]{2}[0-9]{2}([A-X]{2}([0-9]{2})?)?$/.test(s)) return null
  let lon = (s.charCodeAt(0) - 65) * 20 - 180 + Number(s[2]) * 2
  let lat = (s.charCodeAt(1) - 65) * 10 - 90 + Number(s[3])
  let w = 2, h = 1
  if (s.length >= 6) {
    w = 2 / 24; h = 1 / 24
    lon += (s.charCodeAt(4) - 65) * w
    lat += (s.charCodeAt(5) - 65) * h
  }
  if (s.length === 8) {
    w /= 10; h /= 10
    lon += Number(s[6]) * w
    lat += Number(s[7]) * h
  }
  return { lat: round4(lat + h / 2), lon: round4(lon + w / 2) }
}

// A sub-tone object to the LD-6100 tone string: CTCSS "88.5" or DCS "D023N"/"D023I"; "" for none; null if invalid
function parseSubTone(value: YamlValue | undefined): string | null {
  const v = untag(value)
  if (v == null || v === '') return ''
  if (!isMap(v)) return null
  if ('ctcss' in v) {
    const f = parseFloat(String(untag(v.ctcss)))
    if (!Number.isFinite(f)) return null
    const tenths = Math.round(f * 10)
    return tenths >= 300 && tenths <= 3000 ? (tenths / 10).toFixed(1) : null
  }
  if ('dcs' in v) {
    const raw = String(untag(v.dcs) ?? '').trim()
    const m = /^([-+niNI])?0*([0-7]{1,3})$/.exec(raw)
    if (!m) return null
    return `D${m[2].padStart(3, '0')}${m[1] === '-' || /i/i.test(m[1] || '') ? 'I' : 'N'}`
  }
  return null
}

// A call sign and SSID: "Q0TST-7" to {call, ssid}
function callSsid(value: string): { call: string; ssid: number } {
  const [call, ssid] = value.toUpperCase().split('-')
  const n = Number(ssid)
  return { call: call || '', ssid: Number.isInteger(n) && n >= 0 && n <= 15 ? n : 0 }
}

// The single element of {dmr: {...}} and its type
function element(x: YamlValue | undefined): { type: string; v: { [key: string]: YamlValue } } | null {
  if (!isMap(x)) return null
  const keys = Object.keys(x)
  if (keys.length !== 1 || !isMap(x[keys[0]])) return null
  return { type: keys[0], v: x[keys[0]] as { [key: string]: YamlValue } }
}

export function isQdmrYaml(textIn: string): boolean {
  try {
    const doc = parse(textIn)
    if (!isMap(doc)) return false
    return Boolean(doc.channels || doc.contacts || doc.radioIDs)
  } catch {
    return false
  }
}

export function importQdmr(yamlText: string): QdmrImport {
  let docValue: YamlValue
  try {
    docValue = parse(yamlText)
  } catch (error) {
    throw new QdmrError('bad_yaml', error instanceof Error ? error.message : String(error))
  }
  if (!isMap(docValue) || !(docValue.channels || docValue.contacts || docValue.radioIDs)) throw new QdmrError('not_qdmr')
  const doc = docValue
  const notes = new Map<string, number>()
  const note = (code: string, n = 1): void => { notes.set(code, (notes.get(code) || 0) + n) }
  const list = (key: string): YamlValue[] => (Array.isArray(doc[key]) ? doc[key] as YamlValue[] : [])
  const settings = isMap(doc.settings) ? doc.settings : {}

  // Radio IDs: the default one becomes the radio's DMR ID and name
  const ids = new Map<string, { name: string; number: number }>()
  for (const x of list('radioIDs')) {
    const e = element(x)
    if (e && (e.type === 'dmr' || e.type === 'digital')) ids.set(text(e.v.id), { name: text(e.v.name), number: num(e.v.number) })
    else note('radio_id_type')
  }
  const defId = ids.get(text(settings.defaultID)) || [...ids.values()][0] || null

  // Contacts and DTMF contacts
  const contacts: ContactRecord[] = []
  const dtmfContacts: DtmfContactRecord[] = []
  const contactById = new Map<string, ContactRecord>()
  for (const x of list('contacts')) {
    const e = element(x)
    if (!e) continue
    if (e.type === 'dmr' || e.type === 'digital') {
      const type = CALL[text(e.v.type)]
      if (!type) { note('contact_type'); continue }
      if (contacts.length >= CONTACTS_MAX) { note('too_many_contacts'); continue }
      const contact: ContactRecord = {
        number: contacts.length + 1,
        name: clipBytes(text(e.v.name), NAME_BYTES, note),
        id: type === 'All' ? ALL_CALL_ID : Math.max(1, Math.min(ALL_CALL_ID, Math.round(num(e.v.number)) || 1)),
        type,
      }
      contacts.push(contact)
      contactById.set(text(e.v.id), contact)
    } else if (e.type === 'dtmf') {
      const code = text(e.v.number).trim().toUpperCase()
      if (!validDtmf(code)) { note('dtmf_code'); continue }
      if (dtmfContacts.length >= DTMF_MAX) { note('too_many_dtmf'); continue }
      dtmfContacts.push({ number: dtmfContacts.length + 1, name: clipBytes(text(e.v.name), NAME_BYTES, note), code })
    } else note('contact_type')
  }

  // RX group lists reference contacts by qdmr id
  const rxLists: RxListRecord[] = []
  const rxListById = new Map<string, RxListRecord>()
  for (const g of list('groupLists')) {
    if (!isMap(g)) continue
    const refs = Array.isArray(g.contacts) ? g.contacts : []
    const members = refs.map((ref) => contactById.get(text(ref))).filter((c): c is ContactRecord => Boolean(c)).map((c) => c.number)
    if (members.length > RX_LIST_CONTACTS) note('list_cut', members.length - RX_LIST_CONTACTS)
    if (rxLists.length >= RX_LISTS_MAX) { note('too_many_rxlists'); continue }
    const rxList: RxListRecord = {
      number: rxLists.length + 1,
      name: clipBytes(text(g.name) || `List ${rxLists.length + 1}`, NAME_BYTES, note),
      contacts: members.slice(0, RX_LIST_CONTACTS),
    }
    rxLists.push(rxList)
    rxListById.set(text(g.id), rxList)
  }

  // Positioning: APRS systems become APRS profiles; fixed position comes from settings.gnss
  const gnss = isMap(settings.gnss) ? settings.gnss : {}
  const fixed = gnss.fixedPositionEnabled === true ? fromLocator(text(gnss.fixedPosition)) : null
  const aprs: AprsRecord[] = []
  for (const x of list('positioning')) {
    const e = element(x)
    if (!e) continue
    if (e.type !== 'aprs') { note('dmr_positioning'); continue }
    if (aprs.length >= APRS_MAX) { note('too_many_aprs'); continue }
    const v = e.v
    const path = (Array.isArray(v.path) ? v.path : []).map((part) => text(part).toUpperCase())
    if (path.length > 2) note('path_cut', path.length - 2)
    const icon = ICONS[text(v.icon)]
    if (v.icon != null && icon === undefined) note('icon_unknown')
    if (parseDuration(v.period)) note('aprs_period')
    const og = isMap(v.opengd77) ? v.opengd77 : (isMap(v.openGD77) ? v.openGD77 : {})
    const source = callSsid(text(v.source))
    const profile: AprsRecord = {
      number: aprs.length + 1,
      name: clipBytes(text(v.name) || `APRS ${aprs.length + 1}`, APRS_NAME_BYTES, note),
      ssid: source.ssid,
      lat: fixed ? fixed.lat : 0,
      lon: fixed ? fixed.lon : 0,
      path1: clipBytes(path[0] || '', 9, note),
      path2: clipBytes(path[1] || '', 9, note),
      symTable: '/',
      symCode: icon && icon !== '"' ? icon : '>',
      comment: clipBytes(text(v.message), APRS_COMMENT_BYTES, note),
      txMHz: 0,
      baud300: num(og.baud) === 300,
      useFixed: Boolean(fixed),
      qsy: og.transmitQSY === true,
      silent: false,
      ambiguity: 0,
    }
    aprs.push(profile)
  }

  // Channels
  const channels: ChannelRecord[] = []
  const channelById = new Map<string, ChannelRecord>()
  for (const x of list('channels')) {
    const e = element(x)
    if (!e) continue
    const digital = e.type === 'dmr' || e.type === 'digital'
    if (!digital && e.type !== 'fm' && e.type !== 'analog') { note('channel_type'); continue }
    const v = e.v
    const rxHz = parseFrequency(v.rxFrequency), txHz = parseFrequency(v.txFrequency ?? v.rxFrequency)
    if (!rxHz || !txHz) { note('bad_frequency'); continue }
    if (channels.length >= CHANNELS_MAX) { note('too_many_channels'); continue }
    // Fields the LD-6100 channel layout doesn't carry yet are counted, not silently dropped.
    if (v.scanList != null || v.vox != null || v.aprs != null ||
      (digital && (v.roaming != null || (isMap(v.extended) && v.extended.talkaround === true))) ||
      (!digital && num(v.squelch) > 0)) note('channel_options')
    let rxTone = '', txTone = ''
    if (!digital) {
      const rx = parseSubTone(v.rxTone), tx = parseSubTone(v.txTone)
      if (rx === null || tx === null) note('bad_tone')
      else { rxTone = rx; txTone = tx }
    }
    const name = clipBytes(text(v.name) || `${(rxHz / 1e6).toFixed(4)}`, NAME_BYTES, note)
    const channel: ChannelRecord = {
      number: channels.length + 1,
      name,
      rxMHz: rxHz / 1e6,
      txMHz: txHz / 1e6,
      mode: digital ? 'DMR' : 'FM',
      bandwidth: !digital && /^wide$/i.test(text(v.bandwidth)) ? '25k' : '12.5k',
      power: POWER[text(v.power)] ?? 0,
      rxTone,
      txTone,
      rxOnly: v.rxOnly === true,
      colorCode: digital ? Math.max(0, Math.min(15, Math.round(num(v.colorCode)) || 0)) : 0,
      timeslot: digital && text(v.timeSlot) === 'TS2' ? 2 : 1,
      contact: digital && v.contact != null ? contactById.get(text(v.contact))?.number ?? 0 : 0,
      rxList: digital && v.groupList != null ? rxListById.get(text(v.groupList))?.number ?? 0 : 0,
    }
    channels.push(channel)
    channelById.set(text(v.id), channel)
  }

  // Zones: qdmr's A and B lists; a zone with both becomes "<name> A" and "<name> B"
  const zones: ZoneRecord[] = []
  const pushZone = (name: string, refs: YamlValue[]): void => {
    if (zones.length >= ZONES_MAX) { note('too_many_zones'); return }
    const numbers: number[] = []
    let dropped = 0
    for (const ref of refs) {
      const channel = channelById.get(text(ref))
      if (channel) numbers.push(channel.number)
      else dropped++
    }
    if (dropped) note('zone_refs', dropped)
    if (numbers.length > ZONE_CHANNELS_MAX) note('zone_cut', numbers.length - ZONE_CHANNELS_MAX)
    zones.push({
      slot: zones.length,
      name: clipBytes(name || `Zone ${zones.length + 1}`, NAME_BYTES, note),
      channels: numbers.slice(0, ZONE_CHANNELS_MAX),
    })
  }
  for (const z of list('zones')) {
    if (!isMap(z)) continue
    const pick = (key: string): YamlValue[] => (Array.isArray(z[key]) ? z[key] as YamlValue[] : [])
    const a = pick('A'), b = pick('B')
    const name = text(z.name) || `Zone ${zones.length + 1}`
    if (b.length) {
      pushZone(`${name} A`, a)
      pushZone(`${name} B`, b)
    } else pushZone(name, a)
  }

  if (doc.scanLists && (Array.isArray(doc.scanLists) ? doc.scanLists.length : Object.values(doc.scanLists).some((x) => (Array.isArray(x) ? x.length > 0 : Boolean(x))))) note('scan_lists')
  if (doc.roaming && (Array.isArray(doc.roaming) ? doc.roaming.length : Object.keys(doc.roaming).length)) note('roaming')
  if (isMap(doc.commercial) && Array.isArray(doc.commercial.encryptionKeys) && doc.commercial.encryptionKeys.length) note('encryption')
  if (doc.radioFoundry != null) note('radiofoundry_modes')
  if (isMap(settings.audio) && settings.audio.vox != null) note('channel_options')

  const general: Partial<GeneralRecord> = {}
  if (defId) {
    if (Number.isInteger(defId.number) && defId.number >= 0 && defId.number <= ALL_CALL_ID) general.dmrId = defId.number
    general.radioName = clipBytes(defId.name || String(defId.number || ''), RADIO_NAME_BYTES, note)
  }
  const boot = isMap(settings.boot) ? settings.boot : {}
  if (boot.message1 != null) general.bootLine1 = clipBytes(text(boot.message1), BOOT_BYTES, note)
  if (boot.message2 != null) general.bootLine2 = clipBytes(text(boot.message2), BOOT_BYTES, note)
  const dmrSet = isMap(settings.dmr) ? settings.dmr : {}
  const hang = (value: YamlValue | undefined): number | null => {
    const ms = parseDuration(value)
    return ms == null ? null : Math.min(Math.round(ms / 500), 255)
  }
  const groupHang = hang(dmrSet.groupCallHangTime)
  if (groupHang !== null) general.groupHang = groupHang
  const privateHang = hang(dmrSet.privateCallHangTime)
  if (privateHang !== null) general.privateHang = privateHang

  return {
    channels, contacts, rxLists, dtmfContacts, aprs, zones, general,
    notes: [...notes].map(([code, n]) => ({ code, n })),
  }
}