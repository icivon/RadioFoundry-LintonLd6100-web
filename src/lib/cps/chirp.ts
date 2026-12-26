// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// CHIRP's CSV channel list for the LD-6100 editor (migrated from the RadioFoundry site's codeplug/chirp.js). An
// import replaces the channels and zones with the supported FM channels in zones named after the file; an export
// writes the analog channels in CHIRP's documented column layout. Notes count rows or fields the radio can't hold.

import { parseCsvRows } from './radioid.ts'
import type { ChannelRecord, ZoneRecord } from './codeplug.ts'

export class ChirpError extends Error {
  code: string
  constructor(code: string, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'ChirpError'
    this.code = code
  }
}

export interface ImportNote { code: string; n: number }
export interface ChirpImport {
  channels: ChannelRecord[]
  zones: Omit<ZoneRecord, 'slot'>[]
  notes: ImportNote[]
}

const REQUIRED = ['location', 'name', 'frequency', 'duplex', 'offset', 'tone', 'mode']
const CHANNELS_MAX = 1024
const ZONES_MAX = 68
const ZONE_CHANNELS_MAX = 80
const NAME_BYTES = 16
const ZONE_BYTES = 16
const encoder = new TextEncoder()
const decoder = new TextDecoder()

const clipBytes = (text: string, max: number): string => {
  const bytes = encoder.encode(text)
  if (bytes.length <= max) return text
  let size = max
  while (size > 0 && (bytes[size] & 0xc0) === 0x80) size--
  return decoder.decode(bytes.subarray(0, size))
}

const headerOf = (text: string): string[] => (parseCsvRows(text)[0] || []).map((value) => value.trim().toLowerCase())
export const isChirpCsv = (text: string): boolean => {
  const head = headerOf(text)
  return REQUIRED.every((key) => head.includes(key))
}

// MHz with the 10 Hz grid the radio stores: 446.00625 -> 446006250 Hz
const mhz = (value: string | undefined): number | null => {
  const n = Number(String(value ?? '').trim())
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1e5) * 10 : null
}

// CHIRP's power column: W or a level name. 0 keeps the radio's setting; values match the qdmr levels (1/3/6/9/10).
function power(value: string | undefined): number {
  const s = String(value ?? '').trim().toLowerCase()
  if (!s) return 0
  const w = /^([0-9]*\.?[0-9]+)\s*w/.exec(s)
  if (w) return Number(w[1]) <= 2 ? 3 : Number(w[1]) <= 5 ? 6 : 9
  if (/^(l|low|min)/.test(s)) return 3
  if (/^(m|mid|med)/.test(s)) return 6
  if (/^(h|high|max)/.test(s)) return 9
  return 0
}

function ctcss(value: string): string | null {
  const n = Number(String(value ?? '').trim())
  if (!Number.isFinite(n)) return null
  const tenths = Math.round(n * 10)
  if (tenths < 300 || tenths > 3000) return null
  return (tenths / 10).toFixed(1)
}

function code(value: string, polarity: string | undefined): string | null {
  const digits = String(value ?? '').trim().padStart(3, '0')
  if (!/^[0-7]{1,3}$/.test(digits)) return null
  return `D${digits}${polarity === 'R' ? 'I' : 'N'}`
}

// The radio's TX and RX tones for a CHIRP row; the chip stores the same CTCSS/DCS strings the editor edits.
function tones(row: Record<string, string>, note: (code: string) => void): { tx: string; rx: string } {
  const polarity = (row.dtcspolarity || 'NN').toUpperCase().padEnd(2, 'N')
  const mode = (row.tone || '').trim()
  const cross = (row.crossmode || '').trim()
  let tx: string | null = '', rx: string | null = ''
  if (mode === 'Tone') {
    tx = ctcss(row.rtonefreq)
  } else if (mode === 'TSQL') {
    tx = ctcss(row.ctonefreq)
    rx = tx
  } else if (mode === 'DTCS') {
    tx = code(row.dtcscode, polarity[0])
    rx = code(row.dtcscode, polarity[1])
  } else if (mode === 'Cross') {
    const [a, b] = cross.split('->')
    const one = (kind: string, toneKey: string, codeKey: string, pol: string): string | null => {
      if (kind === 'Tone') return ctcss(row[toneKey])
      if (kind === 'DTCS') return code(row[codeKey], pol)
      return ''
    }
    tx = one(a, 'rtonefreq', 'dtcscode', polarity[0])
    rx = one(b, 'ctonefreq', row.rxdtcscode ? 'rxdtcscode' : 'dtcscode', polarity[1])
  } else if (mode) {
    note('bad_tone')
    return { tx: '', rx: '' }
  }
  if (tx === null || rx === null) {
    note('bad_tone')
    return { tx: '', rx: '' }
  }
  if (mode === 'Tone' && !tx) { note('bad_tone'); return { tx: '', rx: '' } }
  if ((mode === 'TSQL' || mode === 'DTCS') && (!tx || !rx)) { note('bad_tone'); return { tx: '', rx: '' } }
  return { tx, rx }
}

export function importChirpCsv(text: string, zoneName = 'CHIRP'): ChirpImport {
  const rows = parseCsvRows(text)
  const head = (rows[0] || []).map((h) => h.trim().toLowerCase())
  if (!REQUIRED.every((key) => head.includes(key))) throw new ChirpError('not_chirp')
  const notes = new Map<string, number>()
  const note = (key: string, n = 1): void => { notes.set(key, (notes.get(key) || 0) + n) }
  const modeAt = head.indexOf('mode')
  const made: ChannelRecord[] = []
  for (const cells of rows.slice(1)) {
    if (cells.length <= modeAt || cells.some((cell) => /[\r\n]/.test(cell))) { note('unreadable'); continue }
    const r: Record<string, string> = {}
    head.forEach((key, index) => { r[key] = (cells[index] ?? '').trim() })
    if (!r.frequency && !r.name) continue
    const mode = (r.mode || '').toUpperCase()
    const rxHz = mhz(r.frequency)
    if (!rxHz) { note('bad_frequency'); continue }
    if (mode !== 'FM' && mode !== 'NFM') { note('mode'); continue }
    let txHz = rxHz
    if (r.duplex === '+' || r.duplex === '-' || r.duplex === 'split') {
      const offset = mhz(r.offset)
      const tx = offset === null ? null : r.duplex === 'split' ? offset : r.duplex === '+' ? rxHz + offset : rxHz - offset
      if (tx === null || tx <= 0) { note('bad_frequency'); txHz = rxHz } else txHz = tx
    } else if ((r.duplex || '').toLowerCase() === 'off') note('rx_only')
    const t = tones(r, note)
    let name = r.name || (rxHz / 1e6).toFixed(4)
    if (name.length > NAME_BYTES || encoder.encode(name).length > NAME_BYTES) { name = clipBytes(name, NAME_BYTES); note('shortened') }
    if (!name.trim()) name = (rxHz / 1e6).toFixed(4)
    const record: ChannelRecord = {
      number: made.length + 1,
      name,
      rxMHz: rxHz / 1e6,
      txMHz: txHz / 1e6,
      mode: 'FM',
      bandwidth: mode === 'NFM' ? '12.5k' : '25k',
      power: power(r.power),
      rxTone: t.rx,
      txTone: t.tx,
      rxOnly: false,
      colorCode: 0,
      timeslot: 1,
      contact: 0,
      rxList: 0,
    }
    if (made.length < CHANNELS_MAX) made.push(record)
    else { note('too_many_channels'); break }
  }
  if (!made.length) throw new ChirpError('empty')
  const zones: Omit<ZoneRecord, 'slot'>[] = []
  for (let start = 0; start < made.length; start += ZONE_CHANNELS_MAX) {
    if (zones.length >= ZONES_MAX) { note('too_many_zones'); break }
    const n = start / ZONE_CHANNELS_MAX + 1
    const suffix = n > 1 ? ` ${n}` : ''
    zones.push({
      name: clipBytes(zoneName || 'CHIRP', ZONE_BYTES - suffix.length) + suffix,
      channels: made.slice(start, start + ZONE_CHANNELS_MAX).map((channel) => channel.number),
    })
  }
  return { channels: made, zones, notes: [...notes].map(([code, n]) => ({ code, n })) }
}

const HEAD = ['Location', 'Name', 'Frequency', 'Duplex', 'Offset', 'Tone', 'rToneFreq', 'cToneFreq', 'DtcsCode', 'DtcsPolarity',
  'RxDtcsCode', 'CrossMode', 'Mode', 'TStep', 'Skip', 'Power', 'Comment']
const WATTS: Record<number, string> = { 1: '1.0W', 3: '2.0W', 6: '5.0W', 9: '10.0W', 10: '10.0W' }
const mhzText = (hz: number): string => (hz / 1e6).toFixed(6)
const isDcs = (tone: string): boolean => /^D[0-7]{3}[NI]$/.test(tone)
const dcsCode = (tone: string): string => tone.slice(1, 4)
const toneFreq = (tone: string): string => {
  const n = Number(tone)
  return Number.isFinite(n) ? n.toFixed(1) : tone
}

function toneColumns(rxTone: string, txTone: string) {
  const out = { Tone: '', rToneFreq: '88.5', cToneFreq: '88.5', DtcsCode: '023', DtcsPolarity: 'NN', RxDtcsCode: '023', CrossMode: 'Tone->Tone' }
  const tx = txTone.trim().toUpperCase(), rx = rxTone.trim().toUpperCase()
  if (!tx && !rx) return out
  if (tx && !isDcs(tx) && !rx) return { ...out, Tone: 'Tone', rToneFreq: toneFreq(tx) }
  if (tx && !isDcs(tx) && tx === rx) return { ...out, Tone: 'TSQL', rToneFreq: toneFreq(tx), cToneFreq: toneFreq(tx) }
  if (tx && rx && isDcs(tx) && isDcs(rx) && dcsCode(tx) === dcsCode(rx)) {
    return {
      ...out, Tone: 'DTCS', DtcsCode: dcsCode(tx), RxDtcsCode: dcsCode(rx),
      DtcsPolarity: `${tx.endsWith('I') ? 'R' : 'N'}${rx.endsWith('I') ? 'R' : 'N'}`,
    }
  }
  const kind = (tone: string): string => (!tone ? '' : isDcs(tone) ? 'DTCS' : 'Tone')
  return {
    ...out,
    Tone: 'Cross',
    CrossMode: `${kind(tx)}->${kind(rx)}`,
    rToneFreq: tx && !isDcs(tx) ? toneFreq(tx) : out.rToneFreq,
    cToneFreq: rx && !isDcs(rx) ? toneFreq(rx) : out.cToneFreq,
    DtcsCode: tx && isDcs(tx) ? dcsCode(tx) : rx && isDcs(rx) ? dcsCode(rx) : out.DtcsCode,
    RxDtcsCode: rx && isDcs(rx) ? dcsCode(rx) : out.RxDtcsCode,
    DtcsPolarity: `${tx.endsWith('I') ? 'R' : 'N'}${rx.endsWith('I') ? 'R' : 'N'}`,
  }
}

export function exportChirpCsv(channels: ChannelRecord[]): { text: string; notes: ImportNote[] } {
  const notes = new Map<string, number>()
  const note = (key: string, n = 1): void => { notes.set(key, (notes.get(key) || 0) + n) }
  const rows: Array<Array<string | number>> = [HEAD]
  for (const channel of channels) {
    if (channel.mode !== 'FM') { note('dmr'); continue }
    const rxHz = Math.round(Number(channel.rxMHz) * 1e6)
    const txHz = Math.round(Number(channel.txMHz) * 1e6)
    if (!(rxHz > 0) || !(txHz > 0)) { note('bad_frequency'); continue }
    const diff = txHz - rxHz
    const duplex = diff === 0 ? '' : Math.abs(diff) < 1e8 ? (diff > 0 ? '+' : '-') : 'split'
    const t = toneColumns(channel.rxTone, channel.txTone)
    rows.push([
      channel.number, channel.name, mhzText(rxHz), duplex, duplex === 'split' ? mhzText(txHz) : mhzText(Math.abs(diff)),
      t.Tone, t.rToneFreq, t.cToneFreq, t.DtcsCode, t.DtcsPolarity, t.RxDtcsCode, t.CrossMode, channel.bandwidth === '12.5k' ? 'NFM' : 'FM', '5.00', '',
      WATTS[channel.power] || '', '',
    ])
  }
  const quote = (value: string | number): string => (/[",\r\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value))
  return {
    text: rows.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n',
    notes: [...notes].map(([code, n]) => ({ code, n })),
  }
}