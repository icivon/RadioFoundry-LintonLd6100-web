// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Standalone DMR ID database builder: RadioID CSV/JSON or id,text CSV/JSON -> LD-6100 IDDB image (.bin, N or C).

import {
  IDDB_END, TEXT_LENGTHS, cleanText, createIddbImage, estimateIddb, writeIddb,
  type IddbRecord,
} from '../cps/iddb.ts'
import {
  RadioIdError, parseIddbCsv, parseIddbJson, parseRadioId, recordsToCsv, toIddbRecords,
  type RadioIdEntry,
} from '../cps/radioid.ts'

export type IddbSourceKind = 'radioid' | 'records'

export interface IddbBuildOptions {
  format: 'N' | 'C'
  textLen: 16 | 24 | 32 | 48
  template?: string
  upper?: boolean
  callsOnly?: boolean
  country?: string
  query?: string
}

export interface IddbBuildResult {
  source: IddbSourceKind
  records: IddbRecord[]
  csv: string
  bytes: Uint8Array
  count: number
  dropped: number
  bytesUsed: number
  capacity: number
  textLen: number
  format: 'N' | 'C'
  total: number
}

export class IddbBuildError extends Error {
  code: 'empty' | 'no-records' | 'too-large' | 'invalid'
  constructor(code: IddbBuildError['code'], message: string) {
    super(message)
    this.name = 'IddbBuildError'
    this.code = code
  }
}

interface ParsedSource {
  source: IddbSourceKind
  entries: RadioIdEntry[]
  records: IddbRecord[]
  total: number
}

// RadioID exports carry callsigns; the editor's own files carry id,text. JSON is sniffed by shape, CSV by header.
function parseSource(fileName: string, text: string): ParsedSource {
  const trimmed = text.replace(/^\uFEFF/, '').trim()
  if (!trimmed) throw new IddbBuildError('empty', 'The selected file is empty.')
  const isJson = /\.json$/i.test(fileName) || trimmed.startsWith('[') || trimmed.startsWith('{')
  if (isJson) {
    let raw: unknown
    try { raw = JSON.parse(trimmed) } catch { throw new IddbBuildError('invalid', 'JSON parse failed: not a valid JSON file.') }
    const list: unknown[] | null = Array.isArray(raw) ? raw
      : Array.isArray((raw as { records?: unknown }).records) ? (raw as { records: unknown[] }).records
      : Array.isArray((raw as { results?: unknown }).results) ? (raw as { results: unknown[] }).results
      : Array.isArray((raw as { users?: unknown }).users) ? (raw as { users: unknown[] }).users
      : null
    if (!list) throw new IddbBuildError('invalid', 'JSON has no records/results/users list.')
    const recordStyle = list.some((item) => {
      const row = item as Record<string, unknown>
      return !!row && typeof row === 'object' && ('text' in row || 'name' in row) && !('callsign' in row) && !('call' in row)
    }) || (raw as { records?: unknown }).records !== undefined
    if (recordStyle) {
      const records = parseIddbJson(trimmed)
      return { source: 'records', entries: [], records, total: list.length }
    }
    const entries = parseRadioId(trimmed)
    return { source: 'radioid', entries, records: [], total: list.length }
  }
  const entries = (() => {
    try { return parseRadioId(text) } catch (error) {
      if (error instanceof RadioIdError && /missing the "Radio ID" column/.test(error.message)) return null
      throw error
    }
  })()
  if (entries) return { source: 'radioid', entries, records: [], total: entries.length }
  const records = parseIddbCsv(text)
  return { source: 'records', entries: [], records, total: records.length }
}

export function parseIddbSource(fileName: string, text: string): ParsedSource {
  return parseSource(fileName, text)
}

export function buildIddbDatabase(fileName: string, text: string, options: IddbBuildOptions): IddbBuildResult {
  const textLen = TEXT_LENGTHS.includes(options.textLen) ? options.textLen : 32
  const parsed = parseSource(fileName, text)
  const country = (options.country ?? '').trim().toLocaleLowerCase()
  const query = (options.query ?? '').trim().toLocaleLowerCase()
  let records: IddbRecord[]
  if (parsed.source === 'radioid') {
    let entries = parsed.entries
    if (country) entries = entries.filter((entry) => entry.country.toLocaleLowerCase().includes(country))
    if (query) {
      entries = entries.filter((entry) =>
        `${entry.id} ${entry.callsign} ${entry.firstName} ${entry.lastName} ${entry.city} ${entry.country}`
          .toLocaleLowerCase().includes(query))
    }
    records = toIddbRecords(entries, {
      template: options.template, upper: options.upper, max: textLen, callsOnly: options.callsOnly,
    })
  } else {
    records = parsed.records
      .map((record) => ({ id: record.id, text: cleanText(record.text).slice(0, textLen).trim() }))
      .filter((record) => record.id >= 1 && record.id <= 0xffffff)
    if (query) records = records.filter((record) => `${record.id} ${record.text}`.toLocaleLowerCase().includes(query))
  }
  // Unique, ascending by DMR ID, as the radio's lookup table expects.
  const byId = new Map<number, IddbRecord>()
  for (const record of records.sort((a, b) => a.id - b.id)) if (!byId.has(record.id)) byId.set(record.id, record)
  records = [...byId.values()]
  if (!records.length) throw new IddbBuildError('no-records', 'No DMR ID records match the selected source and filters.')
  const estimate = estimateIddb(records, { format: options.format, textLen, end: IDDB_END })
  if (estimate.bytes > IDDB_END || (options.format === 'N' && estimate.fit < records.length)) {
    throw new IddbBuildError('too-large', `The selected records need ${estimate.bytes} bytes; the LD-6100 database holds ${estimate.capacity} records at ${textLen} characters.`)
  }
  const image = createIddbImage(IDDB_END)
  const result = writeIddb(image, records, { format: options.format, textLen, end: IDDB_END, fresh: true })
  const kept = records.slice(0, result.count)
  return {
    source: parsed.source,
    records: kept,
    csv: recordsToCsv(kept),
    bytes: image.bytes,
    count: kept.length,
    dropped: Math.max(0, records.length - kept.length),
    bytesUsed: result.top,
    capacity: estimate.capacity,
    textLen,
    format: options.format,
    total: parsed.total,
  }
}