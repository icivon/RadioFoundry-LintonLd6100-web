// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// DMR ID sources and text formats for the ID database editor: RadioID (radioid.net) user CSV/JSON exports and templates
// ("{call} {name} {city}"), plus the editor's own id,text CSV and JSON. Migrated from the RadioFoundry site's
// codeplug/sources/radioid.js (types and the offline formats; no network requests).

import type { IddbRecord } from './iddb.ts'

export interface RadioIdEntry {
  id: number
  callsign: string
  firstName: string
  lastName: string
  city: string
  state: string
  country: string
}

export const TOKENS = ['call', 'name', 'first', 'last', 'city', 'state', 'st', 'country', 'cc', 'id'] as const
export const DEFAULT_TEMPLATE = '{call} {name} {city}'
export const TEMPLATES = ['{call} {name} {city}', '{call} {name}', '{name} {call} {city}', '{call} {city} {state}', '{call}'] as const

export class RadioIdError extends Error {}

// RFC 4180 CSV: quoted fields may hold commas, quotes ("") and newlines
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += c
    } else if (c === '"' && field === '') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some((x) => x !== '')) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some((x) => x !== '')) rows.push(row)
  return rows
}

const headerKey = (s: string): string => s.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
const idValue = (v: unknown): number => {
  const n = Number(String(v ?? '').replace(/[^0-9]/g, ''))
  return Number.isInteger(n) && n >= 1 && n <= 0xffffff ? n : 0
}

// RadioID's user.csv ("Radio ID,Callsign,First Name,Last Name,City,State,Country"), or the JSON API/export
// ({results: [{id, callsign, fname, surname, city, state, country}]} or a plain array). Unknown shapes throw.
export function parseRadioId(text: string): RadioIdEntry[] {
  const trimmed = text.trim()
  const out: RadioIdEntry[] = []
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let j: unknown
    try { j = JSON.parse(trimmed) } catch { throw new RadioIdError('JSON parse failed: not a valid RadioID JSON file.') }
    const list = Array.isArray(j) ? j : Array.isArray((j as { results?: unknown }).results) ? (j as { results: unknown[] }).results : Array.isArray((j as { users?: unknown }).users) ? (j as { users: unknown[] }).users : null
    if (!list) throw new RadioIdError('JSON has no results/users list.')
    for (const raw of list as Array<Record<string, unknown>>) {
      const id = idValue(raw.id ?? raw.radio_id ?? raw.radioId)
      const callsign = String(raw.callsign ?? raw.call ?? '').trim()
      if (!id || !callsign) continue
      out.push({
        id, callsign,
        firstName: String(raw.fname ?? raw.first_name ?? raw.firstName ?? '').trim(),
        lastName: String(raw.surname ?? raw.last_name ?? raw.lastName ?? '').trim(),
        city: String(raw.city ?? '').trim(), state: String(raw.state ?? '').trim(), country: String(raw.country ?? '').trim(),
      })
    }
    return out
  }
  const rows = parseCsvRows(text)
  if (!rows.length) throw new RadioIdError('CSV file is empty.')
  const head = rows[0].map(headerKey)
  const col = (...names: string[]): number => head.findIndex((h) => names.includes(h))
  const cId = col('radio id', 'id', 'dmr id')
  if (cId < 0) throw new RadioIdError('CSV is missing the "Radio ID" column: choose the RadioID user.csv export.')
  const cCall = col('callsign', 'call'), cFirst = col('first name', 'first'), cLast = col('last name', 'last', 'surname'),
    cCity = col('city'), cState = col('state', 'province'), cCountry = col('country')
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    const id = idValue(r[cId])
    const callsign = (cCall >= 0 ? r[cCall] || '' : '').trim()
    if (!id || !callsign) continue
    out.push({
      id, callsign,
      firstName: (cFirst >= 0 ? r[cFirst] || '' : '').trim(), lastName: (cLast >= 0 ? r[cLast] || '' : '').trim(),
      city: (cCity >= 0 ? r[cCity] || '' : '').trim(), state: (cState >= 0 ? r[cState] || '' : '').trim(),
      country: (cCountry >= 0 ? r[cCountry] || '' : '').trim(),
    })
  }
  return out
}

// The template with each {token} replaced. An empty value drops out with the text just before it, so
// "{call}, {city} {st}" gives "Q0TST OH" for a user without a city. upper: all capitals; then cut to max characters
export function formatRecord(u: RadioIdEntry, template = DEFAULT_TEMPLATE, { upper = false, max = 0 }: { upper?: boolean; max?: number } = {}): string {
  const name = `${u.firstName} ${u.lastName}`.replace(/\s+/g, ' ').trim()
  const v: Record<string, string> = {
    call: u.callsign, name, first: u.firstName, last: u.lastName, city: u.city, state: u.state, st: u.state,
    country: u.country, cc: u.country, id: String(u.id),
  }
  const segs = String(template).split(/(\{[a-z]+\})/)
  let out = '', shown = false
  for (let i = 1; i < segs.length; i += 2) {
    const name2 = segs[i].slice(1, -1)
    const val = (TOKENS as readonly string[]).includes(name2) ? v[name2] : segs[i]
    if (!val) continue
    out += (shown ? segs[i - 1] : '') + val
    shown = true
  }
  if (shown) {
    const lastTok = segs.length - 2
    const lastName = lastTok > 0 ? segs[lastTok].slice(1, -1) : ''
    out = segs[0] + out + (lastTok > 0 && (!(TOKENS as readonly string[]).includes(lastName) || v[lastName]) ? segs[segs.length - 1] : '')
  } else if (segs.length === 1) out = segs[0]
  out = out.replace(/\s+/g, ' ').trim()
  if (upper) out = out.toUpperCase()
  return max ? out.slice(0, max).trim() : out
}

export interface ToIddbOptions { template?: string; upper?: boolean; max?: number; callsOnly?: boolean }

// RadioID entries -> ID database records: unique IDs (first kept), entries without a callsign dropped, formatted by
// template and cut to max characters (48 is the radio's limit).
export function toIddbRecords(entries: RadioIdEntry[], { template = DEFAULT_TEMPLATE, upper = false, max = 48, callsOnly = false }: ToIddbOptions = {}): IddbRecord[] {
  const seen = new Set<number>()
  const out: IddbRecord[] = []
  for (const e of [...entries].sort((a, b) => a.id - b.id)) {
    if (seen.has(e.id) || (callsOnly && !e.callsign)) continue
    seen.add(e.id)
    const text = formatRecord(e, template, { upper, max })
    if (text) out.push({ id: e.id, text })
  }
  return out
}

function idFromText(v: unknown): number {
  const n = Number(String(v ?? '').trim().replace(/[^0-9]/g, ''))
  return Number.isInteger(n) && n >= 1 && n <= 0xffffff ? n : 0
}

// The editor's own id,text CSV ("id,text" header optional) or a RadioID CSV when it has a Radio ID column
export function parseIddbCsv(text: string): IddbRecord[] {
  const rows = parseCsvRows(text)
  if (!rows.length) return []
  const head = rows[0].map(headerKey)
  if (head.includes('radio id')) return toIddbRecords(parseRadioId(text))
  const first = idValue(rows[0][0])
  const start = first && rows[0].length <= 2 && !/^id$/i.test(rows[0][0].trim()) ? 0 : 1
  const out: IddbRecord[] = []
  for (let i = start; i < rows.length; i++) {
    const id = idFromText(rows[i][0])
    if (!id) continue
    out.push({ id, text: (rows[i][1] ?? '').trim() })
  }
  return out
}

// [{id, text}] or {records: [...]}
export function parseIddbJson(text: string): IddbRecord[] {
  const j = JSON.parse(text) as unknown
  const list = Array.isArray(j) ? j : (j as { records?: unknown }).records
  if (!Array.isArray(list)) throw new RadioIdError('JSON has no records array.')
  const out: IddbRecord[] = []
  for (const raw of list as Array<Record<string, unknown>>) {
    const id = idFromText(raw.id ?? raw.radio_id)
    if (id) out.push({ id, text: String(raw.text ?? raw.name ?? '').trim() })
  }
  return out
}

export function recordsToCsv(records: IddbRecord[]): string {
  const esc = (s: string): string => /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  return ['id,text', ...records.map((r) => `${r.id},${esc(r.text)}`)].join('\n') + '\n'
}

export function radioIdToCsv(entries: RadioIdEntry[]): string {
  const esc = (s: string): string => /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const head = 'Radio ID,Callsign,First Name,Last Name,City,State,Country'
  return [head, ...entries.map((e) => [e.id, e.callsign, e.firstName, e.lastName, e.city, e.state, e.country].map((x) => esc(String(x))).join(','))].join('\n') + '\n'
}