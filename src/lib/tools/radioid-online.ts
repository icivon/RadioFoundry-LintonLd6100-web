// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Online RadioID (DMR ID) user database loader for the tools page. Fetches the public RadioID user dump,
// accepts both the official CSV export and the headerless mirror dump, and derives country/region choices.

import { cleanText, type IddbRecord } from '../cps/iddb.ts'
import { formatRecord, parseCsvRows, type RadioIdEntry } from '../cps/radioid.ts'

export interface RadioIdOnlineSource {
  id: string
  label: string
  url: string
  format: 'radioid-csv' | 'mirror-dump'
}

export interface RadioIdOnlineRow {
  id: number
  text: string
  country: string
}

export interface RadioIdCountry {
  name: string
  count: number
}

export interface RadioIdOnlineDatabase {
  rows: RadioIdOnlineRow[]
  countries: RadioIdCountry[]
  total: number
  source: string
}

// RadioID's own export is tried first. Browsers currently get no CORS header from radioid.net, so the
// open DMR-Database mirror of the same RadioID dump (jsDelivr then GitHub raw, both CORS-enabled) is used
// when the direct request is blocked. Both are the same RadioID user records; nothing is uploaded.
export const RADIOID_ONLINE_SOURCES: ReadonlyArray<RadioIdOnlineSource> = Object.freeze([
  Object.freeze({ id: 'radioid', label: 'RadioID', url: 'https://radioid.net/static/user.csv', format: 'radioid-csv' as const }),
  Object.freeze({ id: 'jsdelivr', label: 'RadioID mirror (jsDelivr)', url: 'https://cdn.jsdelivr.net/gh/DMR-Database/database-beta@master/user.bin', format: 'mirror-dump' as const }),
  Object.freeze({ id: 'github-raw', label: 'RadioID mirror (GitHub)', url: 'https://raw.githubusercontent.com/DMR-Database/database-beta/master/user.bin', format: 'mirror-dump' as const }),
])

export const ALL_COUNTRIES = '__all__'
const TEMPLATE = '{call} {name}'
const TEXT_MAX = 48

let cachedDatabase: RadioIdOnlineDatabase | null = null

export function cachedRadioIdDatabase(): RadioIdOnlineDatabase | null {
  return cachedDatabase
}

const headerKey = (value: string): string => value.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
const validId = (value: unknown): number => {
  const n = Number(String(value ?? '').replace(/[^0-9]/g, ''))
  return Number.isInteger(n) && n >= 1 && n <= 0xffffff ? n : 0
}

function addRow(byId: Map<number, RadioIdOnlineRow>, entry: RadioIdEntry, countryCounts: Map<string, number>): void {
  if (!entry.id || !entry.callsign || byId.has(entry.id)) return
  const country = entry.country.trim() || 'Unknown'
  const text = cleanText(formatRecord(entry, TEMPLATE, { max: TEXT_MAX })).slice(0, TEXT_MAX).trim()
  if (!text) return
  byId.set(entry.id, { id: entry.id, text, country })
  countryCounts.set(country, (countryCounts.get(country) || 0) + 1)
}

function parseRows(rows: string[][], format: RadioIdOnlineSource['format'] | 'auto'): RadioIdOnlineDatabase {
  const byId = new Map<number, RadioIdOnlineRow>()
  const countryCounts = new Map<string, number>()
  if (!rows.length) throw new Error('RadioID data is empty.')

  const first = rows[0].map(headerKey)
  const hasHeader = format === 'radioid-csv' || (format === 'auto' && first.includes('radio id'))
  if (hasHeader) {
    const col = (...names: string[]): number => first.findIndex((h) => names.includes(h))
    const cId = col('radio id', 'id', 'dmr id')
    if (cId < 0) throw new Error('RadioID CSV is missing the "Radio ID" column.')
    const cCall = col('callsign', 'call')
    const cFirst = col('first name', 'first', 'name')
    const cLast = col('last name', 'last', 'surname')
    const cCity = col('city')
    const cState = col('state', 'province')
    const cCountry = col('country')
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i]
      if (row.length < 2) continue
      addRow(byId, {
        id: validId(row[cId]), callsign: (cCall >= 0 ? row[cCall] || '' : '').trim(),
        firstName: (cFirst >= 0 ? row[cFirst] || '' : '').trim(), lastName: (cLast >= 0 ? row[cLast] || '' : '').trim(),
        city: (cCity >= 0 ? row[cCity] || '' : '').trim(), state: (cState >= 0 ? row[cState] || '' : '').trim(),
        country: (cCountry >= 0 ? row[cCountry] || '' : '').trim(),
      }, countryCounts)
    }
  } else {
    // Headerless RadioID mirror dump: id, callsign, first name, city, state, <unused>, country.
    for (const row of rows) {
      if (row.length < 7) continue
      addRow(byId, {
        id: validId(row[0]), callsign: (row[1] || '').trim(), firstName: (row[2] || '').trim(), lastName: '',
        city: (row[3] || '').trim(), state: (row[4] || '').trim(), country: (row[row.length - 1] || '').trim(),
      }, countryCounts)
    }
  }
  if (!byId.size) throw new Error('No DMR ID records found in the RadioID data.')
  const list = [...byId.values()].sort((a, b) => a.id - b.id)
  const countries = [...countryCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
  return { rows: list, countries, total: list.length, source: '' }
}

// Parse RadioID user.csv or the mirror user.bin dump text. "auto" sniffs the official CSV header.
export function parseRadioIdOnlineData(text: string, format: RadioIdOnlineSource['format'] | 'auto' = 'auto'): RadioIdOnlineDatabase {
  if (typeof text !== 'string' || !text.trim()) throw new Error('RadioID data is empty.')
  return parseRows(parseCsvRows(text), format)
}

export function selectRadioIdRecords(database: RadioIdOnlineDatabase, country: string): IddbRecord[] {
  const wanted = country === ALL_COUNTRIES ? null : country
  const out: IddbRecord[] = []
  for (const row of database.rows) {
    if (wanted === null || row.country === wanted) out.push({ id: row.id, text: row.text })
  }
  return out
}

export interface FetchRadioIdOptions {
  fetchImpl?: typeof fetch
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
}

const abortError = (): Error => new DOMException('Aborted', 'AbortError')

async function readResponseText(response: Response, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw abortError()
  const total = Number(response.headers.get('content-length')) || 0
  if (!response.body || !onProgress) return response.text()
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  try {
    for (;;) {
      if (signal?.aborted) throw abortError()
      const { done, value } = await reader.read()
      if (done) break
      if (value) { chunks.push(value); loaded += value.length; onProgress(loaded, total) }
    }
  } catch (cause) {
    if (signal?.aborted) {
      try { await reader.cancel() } catch { /* already cancelled */ }
      throw abortError()
    }
    throw cause
  }
  if (signal?.aborted) throw abortError()
  const merged = new Uint8Array(loaded)
  let at = 0
  for (const chunk of chunks) { merged.set(chunk, at); at += chunk.length }
  return new TextDecoder().decode(merged)
}

export async function fetchRadioIdOnline({ fetchImpl = fetch, onProgress, signal }: FetchRadioIdOptions = {}): Promise<RadioIdOnlineDatabase> {
  const failures: string[] = []
  for (const source of RADIOID_ONLINE_SOURCES) {
    if (signal?.aborted) throw abortError()
    try {
      const response = await fetchImpl(source.url, { cache: 'no-store', signal })
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
      const text = await readResponseText(response, onProgress, signal)
      if (signal?.aborted) throw abortError()
      const database = parseRadioIdOnlineData(text, source.format)
      database.source = source.label
      cachedDatabase = database
      return database
    } catch (cause) {
      if (signal?.aborted) throw abortError()
      failures.push(`${source.label}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  throw new Error(failures.join('; ') || 'No RadioID online source available')
}