// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readIddb } from '../src/lib/cps/iddb.ts'
import { buildIddbDatabase, IddbBuildError } from '../src/lib/tools/iddb-build.ts'
import {
  AMSAT_BULLETIN, AMSAT_TLE_SNAPSHOT, ONLINE_TLE_SOURCES,
  SATELLITE_FREQUENCY_CATALOG, SATELLITE_FREQUENCY_CATALOG_INFO, buildTleBundle, fetchCustomTle,
  fetchOnlineTle, matchedProfileById, parseTleCatalog, tleEpochMilliseconds,
} from '../src/lib/tools/satellite.ts'
import { countAmsatTleRecords, syncAmsatTle } from '../scripts/sync-amsat-tle.mjs'
import { ALL_COUNTRIES, RADIOID_ONLINE_SOURCES, fetchRadioIdOnline, parseRadioIdOnlineData, selectRadioIdRecords } from '../src/lib/tools/radioid-online.ts'
import { LD6100_SATELLITE_STORE, SatelliteRadioError, encodeSatelliteRecords, pushSatelliteBundle, satelliteCrc32, supportsSatellitePush } from '../src/lib/tools/satellite-radio.ts'
import { inspectLocalFile, extractArchiveEntry } from '../src/lib/tools/inspect.ts'
import { probeReportLines, summarizeProbe } from '../src/lib/tools/diagnose.ts'
import { makeBundle } from '../src/lib/flasher/backup.ts'
import { LD6100 } from '../src/lib/flasher/ld6100.ts'

// Build syntactically valid TLE lines around the known ISS orbit, swapping catalog IDs as needed.
function checksum(line68) {
  let sum = 0
  for (const char of line68) {
    if (char >= '0' && char <= '9') sum += Number(char)
    else if (char === '-') sum++
  }
  return (sum % 10).toString()
}
function tlePair(id, name) {
  const padded = String(id).padStart(5, '0')
  const l1 = `1 ${padded}U 98067A   26001.50000000  .00016717  00000-0  10270-3 0  999`
  const l2 = `2 ${padded}  51.6416 247.4627 0006703 130.5360 325.0288 15.7212539156353`
  assert.equal(l1.length, 68)
  assert.equal(l2.length, 68)
  return { catalog_id: id, name, line1: l1 + checksum(l1), line2: l2 + checksum(l2) }
}
const ISS = tlePair(25544, 'ISS (ZARYA)')
const SO50 = tlePair(27607, 'SO-50')
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0)

test('IDDB builder: RadioID CSV filters, encodes format N and round-trips through readIddb', () => {
  const csv = [
    'Radio ID,Callsign,First Name,Last Name,City,State,Country',
    '310001,AB1CD,Alice,Smith,New York,NY,United States',
    '460001,BG2LNY,Lin,Wang,Changchun,Jilin,China',
    '460002,BG2XYZ,Bob,Li,Beijing,Beijing,China',
  ].join('\n')
  const result = buildIddbDatabase('radioid.csv', csv, { format: 'N', textLen: 24, country: 'china', template: '{call} {first}', upper: false, callsOnly: true })
  assert.equal(result.source, 'radioid')
  assert.equal(result.total, 3)
  assert.equal(result.count, 2)
  assert.equal(result.format, 'N')
  assert.equal(result.textLen, 24)
  assert.deepEqual(readIddb(result.bytes), [
    { id: 460001, text: 'BG2LNY Lin' },
    { id: 460002, text: 'BG2XYZ Bob' },
  ])
  assert.match(result.csv, /460001,BG2LNY Lin/)
  assert.equal(result.capacity > 0, true)
  assert.equal(result.bytesUsed > 0, true)
})

test('IDDB builder: id,text JSON supports format C, query filtering and reports empty/unknown input', () => {
  const json = JSON.stringify({ records: [
    { id: 20, text: 'Second' }, { id: 10, text: 'First' }, { id: 10, text: 'Duplicate' }, { id: 30, text: 'Third' },
  ] })
  const result = buildIddbDatabase('records.json', json, { format: 'C', textLen: 16 })
  assert.equal(result.source, 'records')
  assert.equal(result.count, 3)
  assert.deepEqual(readIddb(result.bytes).map((record) => record.id), [10, 20, 30])
  assert.throws(() => buildIddbDatabase('x.csv', '   ', { format: 'N', textLen: 16 }),
    (error) => error instanceof IddbBuildError && error.code === 'empty')
  assert.throws(() => buildIddbDatabase('x.json', 'not json', { format: 'N', textLen: 16 }),
    (error) => error instanceof IddbBuildError && error.code === 'invalid')
  assert.throws(() => buildIddbDatabase('radioid.csv', 'Radio ID,Callsign,Country\n1,AA,Nowhere', { format: 'N', textLen: 16, country: 'china' }),
    (error) => error instanceof IddbBuildError && error.code === 'no-records')
})

test('RadioID online data parses official CSV and mirror dumps, counts countries and selects records', () => {
  const official = [
    'RADIO_ID,CALLSIGN,FIRST_NAME,LAST_NAME,CITY,STATE,COUNTRY',
    '310001,AB1CD,Alice,Smith,New York,NY,United States',
    '460001,BG2LNY,Lin,Wang,Changchun,Jilin,China',
    '460002,BG2XYZ,Bob,Li,Beijing,Beijing,China',
    '460002,DUP,Bad,Row,Beijing,Beijing,China',
    '0,BAD,No,Id,Nowhere,XX,China',
  ].join('\n')
  const parsed = parseRadioIdOnlineData(official, 'radioid-csv')
  assert.equal(parsed.total, 3)
  assert.deepEqual(parsed.countries, [
    { name: 'China', count: 2 },
    { name: 'United States', count: 1 },
  ])
  assert.deepEqual(selectRadioIdRecords(parsed, 'China'), [
    { id: 460001, text: 'BG2LNY Lin Wang' },
    { id: 460002, text: 'BG2XYZ Bob Li' },
  ])
  assert.equal(selectRadioIdRecords(parsed, ALL_COUNTRIES).length, 3)

  // Headerless RadioID mirror dump: id, call, first name, city, state, unused, country.
  const mirror = '460001,BG2LNY,Lin,Changchun,Jilin,,China\n310001,AB1CD,Alice,New York,NY,,United States\n'
  const fromMirror = parseRadioIdOnlineData(mirror, 'mirror-dump')
  assert.equal(fromMirror.total, 2)
  assert.deepEqual(selectRadioIdRecords(fromMirror, 'United States'), [{ id: 310001, text: 'AB1CD Alice' }])
  assert.equal(fromMirror.rows.find((row) => row.id === 460001)?.country, 'China')
  assert.throws(() => parseRadioIdOnlineData('   '), /empty/)
})

test('RadioID online fetch prefers the official site, falls back to CORS mirrors and reports progress', async () => {
  const dump = '460001,BG2LNY,Lin,Changchun,Jilin,,China\n'
  const calls = []
  const progress = []
  const db = await fetchRadioIdOnline({
    fetchImpl: async (url) => {
      calls.push(url)
      if (url === RADIOID_ONLINE_SOURCES[0].url) throw new TypeError('Failed to fetch')
      return new Response(dump, { status: 200 })
    },
    onProgress: (loaded, total) => progress.push([loaded, total]),
  })
  assert.deepEqual(calls, [RADIOID_ONLINE_SOURCES[0].url, RADIOID_ONLINE_SOURCES[1].url])
  assert.equal(db.source, RADIOID_ONLINE_SOURCES[1].label)
  assert.deepEqual(db.rows, [{ id: 460001, text: 'BG2LNY Lin', country: 'China' }])
  assert.deepEqual(progress, [[dump.length, 0]])

  await assert.rejects(
    fetchRadioIdOnline({ fetchImpl: async () => new Response('down', { status: 503, statusText: 'Service Unavailable' }) }),
    (error) => error instanceof Error && error.message.includes('RadioID: HTTP 503') && error.message.includes('mirror (jsDelivr): HTTP 503'),
  )
  assert.equal(RADIOID_ONLINE_SOURCES.some((source) => source.url.includes('radioid.net/static/user.csv')), true)
  assert.equal(RADIOID_ONLINE_SOURCES.length >= 2, true)
})

test('online TLE fetch uses the AMSAT snapshot first, falls back to live URL and supports custom CORS URLs', async () => {
  const text = `SB KEPS @ AMSAT preamble\n\nISS (ZARYA)\n${ISS.line1}\n${ISS.line2}\nSO-50\n${SO50.line1}\n${SO50.line2}\n`
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push([url, init])
    return new Response(text, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
  assert.equal(AMSAT_BULLETIN, 'https://www.amsat.org/tle/daily-bulletin.txt')
  assert.deepEqual(ONLINE_TLE_SOURCES.map((source) => source.id), ['amsat-daily'])
  const result = await fetchOnlineTle('amsat-daily', fakeFetch, '/RadioFoundry-LintonLd6100-web/')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], `/RadioFoundry-LintonLd6100-web/${AMSAT_TLE_SNAPSHOT}`)
  assert.equal(calls[0][1]?.cache, 'no-store')
  assert.deepEqual(result.records.map((record) => record.catalog_id), [25544, 27607])
  assert.equal(result.label, 'AMSAT Daily Bulletin')
  assert.equal(result.provider, AMSAT_BULLETIN)
  assert.equal(result.viaSnapshot, true)

  calls.length = 0
  const fallbackFetch = async (url, init) => {
    calls.push([url, init])
    if (calls.length === 1) throw new TypeError('Failed to fetch')
    return new Response(text, { status: 200 })
  }
  const live = await fetchOnlineTle('amsat-daily', fallbackFetch)
  assert.deepEqual(calls.map(([url]) => url), [`/${AMSAT_TLE_SNAPSHOT}`, AMSAT_BULLETIN])
  assert.equal(live.viaSnapshot, false)
  assert.equal(live.provider, AMSAT_BULLETIN)
  await assert.rejects(fetchOnlineTle('missing', fakeFetch), /Unknown TLE source/)

  calls.length = 0
  const custom = await fetchCustomTle('https://example.org/amateur.tle', fakeFetch)
  assert.equal(calls[0][0], 'https://example.org/amateur.tle')
  assert.equal(custom.label, 'example.org')
  await assert.rejects(fetchCustomTle('not a url', fakeFetch), /valid TLE URL/)
  await assert.rejects(fetchCustomTle('ftp://example.org/tle', fakeFetch), /http or https/)
  await assert.rejects(fetchOnlineTle('amsat-daily', async () => new Response('outage', { status: 503, statusText: 'Service Unavailable' })), /HTTP 503/)
  await assert.rejects(fetchOnlineTle('amsat-daily', async () => { throw new TypeError('Failed to fetch') }), /Failed to fetch/)
  await assert.rejects(
    fetchOnlineTle('amsat-daily', async () => new Response('<html>not TLE</html>', { status: 200 })),
    /No TLE records found/,
  )
})

test('bundled AMSAT daily bulletin matches the built-in FM frequencies and sync preserves snapshots', async () => {
  const snapshot = await readFile(new URL('../public/data/amsat-daily-bulletin.txt', import.meta.url), 'utf8')
  const records = parseTleCatalog(snapshot)
  assert.equal(records.length >= 50, true)
  assert.equal(countAmsatTleRecords(snapshot), records.length)
  const matched = records.filter((record) => matchedProfileById(record.catalog_id))
  assert.equal(matched.length >= 17, true)
  assert.equal(matched.some((record) => record.catalog_id === 22825), true)
  assert.equal(matched.some((record) => record.catalog_id === 40908), true)

  const directory = await mkdtemp(join(tmpdir(), 'amsat-tle-'))
  const outFile = join(directory, 'daily.txt')
  try {
    const sample = Array.from({ length: 10 }, (_, index) => {
      const record = tlePair(60000 + index, `SAT-${index + 1}`)
      return `${record.name}\n${record.line1}\n${record.line2}`
    }).join('\n')
    const saved = await syncAmsatTle({
      url: 'https://example.test/amsat.txt', outFile, allowStale: false,
      fetchImpl: async () => new Response(sample, { status: 200 }),
    })
    assert.deepEqual({ count: saved.count, stale: saved.stale }, { count: 10, stale: false })
    assert.equal(await readFile(outFile, 'utf8'), `${sample}\n`)

    const kept = await syncAmsatTle({
      url: 'https://example.test/amsat.txt', outFile, allowStale: true,
      fetchImpl: async () => { throw new TypeError('offline') },
    })
    assert.deepEqual({ count: kept.count, stale: kept.stale }, { count: 10, stale: true })
    assert.equal(await readFile(outFile, 'utf8'), `${sample}\n`)
    await assert.rejects(syncAmsatTle({
      url: 'https://example.test/amsat.txt', outFile, allowStale: false,
      fetchImpl: async () => { throw new TypeError('offline') },
    }), /offline/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('TLE catalogue parses pairs, rejects malformed checksums and builds bundles within the age limit', () => {
  const catalogText = `ISS (ZARYA)\n${ISS.line1}\n${ISS.line2}\n\nSO-50\n${SO50.line1}\n${SO50.line2}\n`
  const catalog = parseTleCatalog(catalogText)
  assert.deepEqual(catalog.map((record) => record.catalog_id), [25544, 27607])
  assert.equal(tleEpochMilliseconds(ISS.line1, 25544), NOW)
  const bundle = buildTleBundle(catalog, [25544, 27607], { now: NOW })
  assert.equal(bundle.schema_version, 3)
  assert.equal(bundle.provider, AMSAT_BULLETIN)
  assert.equal(bundle.fetched_at, '2026-01-01T12:00:00Z')
  assert.deepEqual(bundle.profile_ids, [25544, 27607])
  assert.equal(bundle.records[0].name, 'ISS (ZARYA)')
  assert.deepEqual(bundle.profiles[0], { catalog_id: 25544, rx_hz: 437800000, tx_hz: 145990000, tx_tone_tenths: 670 })
  assert.throws(() => buildTleBundle(catalog, [25544], { now: NOW + 31 * 86400000 }), /30-day age limit/)
  assert.deepEqual(buildTleBundle(catalog, [25544, 25544], { now: NOW }).profile_ids, [25544])
  const bad = { ...ISS, line1: ISS.line1.slice(0, 68) + ((Number(ISS.line1[68]) + 1) % 10) }
  assert.throws(() => buildTleBundle([bad], [25544], { now: NOW }), /checksum/)
  assert.throws(() => parseTleCatalog('just a name\nno tle here'), /No TLE records/)
  assert.throws(() => buildTleBundle(catalog, [], { now: NOW }), /Select at least one/)

  const AO27 = tlePair(22825, 'AO-27')
  const extraCatalog = [...catalog, AO27]
  const custom = buildTleBundle(extraCatalog, [22825], {
    now: NOW,
    profiles: [{ catalog_id: 22825, rx_hz: 436795000, tx_hz: 145850000, tx_tone_tenths: 0 }],
  })
  assert.deepEqual(custom.profiles, [{ catalog_id: 22825, rx_hz: 436795000, tx_hz: 145850000, tx_tone_tenths: 0 }])
  assert.throws(() => buildTleBundle(extraCatalog, [22825], { now: NOW }), /valid RX, TX, and tone/)
  assert.throws(() => buildTleBundle(extraCatalog, [22825], {
    now: NOW, profiles: [{ catalog_id: 22825, rx_hz: 436795000, tx_hz: 145850000, tx_tone_tenths: 500 }],
  }), /valid RX, TX, and tone/)
})

test('satellite frequency catalog auto-matches FM profiles and keeps built-in firmware profiles first', () => {
  assert.equal(SATELLITE_FREQUENCY_CATALOG_INFO.source, 'SatNOGS DB')
  assert.equal(SATELLITE_FREQUENCY_CATALOG.length >= 20, true)
  const ids = new Set()
  for (const entry of SATELLITE_FREQUENCY_CATALOG) {
    assert.equal(ids.has(entry.norad_id), false)
    ids.add(entry.norad_id)
    for (const hz of [entry.rx_hz, entry.tx_hz]) {
      assert.equal(Number.isInteger(hz), true)
      assert.equal((hz >= 136000000 && hz <= 174000000) || (hz >= 400000000 && hz <= 480000000), true)
    }
    assert.equal(Number.isInteger(entry.tx_tone_tenths), true)
    assert.equal(entry.tx_tone_tenths === 0 || (entry.tx_tone_tenths >= 600 && entry.tx_tone_tenths <= 2600), true)
  }
  // AO-27 is outside the firmware's built-in 17 satellites and comes from the bundled SatNOGS snapshot.
  assert.deepEqual(matchedProfileById(22825), {
    catalog_id: 22825, rx_hz: 436795000, tx_hz: 145850000, tx_tone_tenths: 0,
  })
  // PO-101 has a built-in CTCSS tone (141.3 Hz); the built-in profile must win over the catalog entry.
  assert.deepEqual(matchedProfileById(43678), {
    catalog_id: 43678, rx_hz: 145900000, tx_hz: 437500000, tx_tone_tenths: 1413,
  })
  assert.equal(matchedProfileById(99999), undefined)

  const ao27 = tlePair(22825, 'AO-27')
  const catalog = [...parseTleCatalog(`ISS\n${ISS.line1}\n${ISS.line2}\nSO-50\n${SO50.line1}\n${SO50.line2}\n`), ao27]
  const auto = matchedProfileById(22825)
  const bundle = buildTleBundle(catalog, [22825], { now: NOW, profiles: [auto] })
  assert.deepEqual(bundle.profiles, [auto])
  const overridden = buildTleBundle(catalog, [22825], {
    now: NOW,
    profiles: [{ catalog_id: 22825, rx_hz: 436800000, tx_hz: 145850000, tx_tone_tenths: 670 }],
  })
  assert.deepEqual(overridden.profiles, [{ catalog_id: 22825, rx_hz: 436800000, tx_hz: 145850000, tx_tone_tenths: 670 }])
})

test('satellite records encode with length prefix and deterministic CRC32', () => {
  const records = parseTleCatalog(`ISS\n${ISS.line1}\n${ISS.line2}\nSO-50\n${SO50.line1}\n${SO50.line2}\n`)
  const bytes = encodeSatelliteRecords(records)
  assert.equal(bytes.length, (5 + 3 + 138) + (5 + 5 + 138))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  assert.equal(view.getUint32(0, true), 25544)
  assert.equal(bytes[4], 3)
  assert.equal(satelliteCrc32(bytes), satelliteCrc32(bytes.slice()))
  assert.notEqual(satelliteCrc32(bytes), satelliteCrc32(bytes.slice(1)))
})

function fakeLink(bundle, { bands = '136000000-174000000,400000000-480000000', version = 6 } = {}) {
  const calls = []
  const data = encodeSatelliteRecords(bundle.records)
  const crc = satelliteCrc32(data)
  let staged = null
  const link = {
    calls,
    async request(command, payload = new Uint8Array()) {
      calls.push([command, [...payload.slice(0, 6)]])
      if (command === 0x09) {
        const text = `board.bands=${bands}\n`
        const out = new Uint8Array(5 + text.length)
        out.set(new TextEncoder().encode(text), 5)
        return out
      }
      assert.equal(command, 0x26)
      const op = payload[0]
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
      if (op === 0) return new Uint8Array([version, 10, 0, 0, 0])
      if (op === 9) return new Uint8Array([0x34, 0x12])
      if (op === 3) return new Uint8Array([(view.getUint16(3, true) + payload.length - 5) & 0xff, ((view.getUint16(3, true) + payload.length - 5) >> 8) & 0xff])
      if (op === 4 || op === 12 || op === 10) return new Uint8Array()
      if (op === 1) {
        const out = new Uint8Array(1 + bundle.records.length * 8)
        out[0] = bundle.records.length
        const v = new DataView(out.buffer)
        bundle.records.forEach((record, index) => {
          v.setUint32(1 + index * 8, record.catalog_id, true)
          v.setUint32(5 + index * 8, Math.floor(tleEpochMilliseconds(record.line1, record.catalog_id) / 1000), true)
        })
        return out
      }
      if (op === 11) {
        const out = new Uint8Array(1 + bundle.profiles.length * 14)
        out[0] = bundle.profiles.length
        const v = new DataView(out.buffer)
        bundle.profiles.forEach((profile, index) => {
          const offset = 1 + index * 14
          v.setUint32(offset, profile.catalog_id, true)
          v.setUint32(offset + 4, profile.rx_hz, true)
          v.setUint32(offset + 8, profile.tx_hz, true)
          v.setUint16(offset + 12, profile.tx_tone_tenths, true)
        })
        return out
      }
      if (op === 5) return new Uint8Array()
      return new Uint8Array()
    },
  }
  return link
}

test('satellite push writes data, commits and verifies inventory and frequency profiles', async () => {
  const catalog = parseTleCatalog(`ISS\n${ISS.line1}\n${ISS.line2}\nSO-50\n${SO50.line1}\n${SO50.line2}\n`)
  const bundle = buildTleBundle(catalog, [25544, 27607], { now: NOW })
  const link = fakeLink(bundle)
  const stages = []
  await pushSatelliteBundle(link, bundle, (stage) => stages.push(stage))
  assert.deepEqual(stages, ['writing', 'committing', 'verifying', 'done'])
  const ops = link.calls.filter(([command]) => command === 0x26).map(([, payload]) => payload[0])
  assert.equal(ops.includes(3), true)
  assert.equal(ops.includes(12), true)
  assert.equal(ops.includes(4), true)
  assert.deepEqual(link.calls.filter(([, payload]) => payload[0] === 5), [])
})

test('satellite push refuses single-band radios, aborts failed transactions and maps protocol errors', async () => {
  const catalog = parseTleCatalog(`ISS\n${ISS.line1}\n${ISS.line2}\nSO-50\n${SO50.line1}\n${SO50.line2}\n`)
  const bundle = buildTleBundle(catalog, [25544], { now: NOW })
  const narrow = fakeLink(bundle, { bands: '400000000-480000000' })
  await assert.rejects(() => pushSatelliteBundle(narrow, bundle), (error) => error instanceof SatelliteRadioError && error.code === 'single-band')
  assert.equal(narrow.calls.some(([, payload]) => payload[0] === 9), false)
  const old = fakeLink(bundle, { version: 5 })
  await pushSatelliteBundle(old, bundle)
  const oldOps = old.calls.filter(([command]) => command === 0x26).map(([, payload]) => payload[0])
  assert.equal(oldOps.includes(10), true)
  assert.equal(oldOps.includes(12), false)
  const five = buildTleBundle(
    parseTleCatalog([25544, 27607, 43017, 43678, 61781].map((id) => `SAT ${id}\n${tlePair(id, 'SAT').line1}\n${tlePair(id, 'SAT').line2}`).join('\n')),
    [25544, 27607, 43017, 43678, 61781], { now: NOW },
  )
  await assert.rejects(() => pushSatelliteBundle(old, five),
    (error) => error instanceof SatelliteRadioError && error.code === 'profile-version')
  const link = fakeLink(bundle)
  const original = link.request
  link.request = async (command, payload) => {
    if (command === 0x26 && payload?.[0] === 3) throw new Error('cable pulled')
    return original(command, payload)
  }
  await assert.rejects(() => pushSatelliteBundle(link, bundle), /cable pulled/)
  assert.equal(link.calls.some(([, payload]) => payload[0] === 5), true)
})

test('file inspector verifies backup bundles, lists archive entries and extracts parts', async () => {
  const prog = new Uint8Array(4096).fill(0x55)
  const bundleFile = await makeBundle(
    { radio: { board: 'ld6100', model: 'LD6100', name: 'Linton LD-6100' }, created: '2026-01-01T00:00:00Z' },
    [{ file: 'c7000-progmem.bin', what: 'c7000-progmem', addr: LD6100.progBase, data: prog, complete: true }],
  )
  const info = await inspectLocalFile('backup.zip', bundleFile)
  assert.equal(info.archive, true)
  assert.equal(info.sha256.length, 64)
  assert.equal(info.bundle?.format, 'rfoundry-backup/1')
  assert.equal(info.bundle?.radio.includes('Linton LD-6100'), true)
  assert.equal(info.bundle?.parts.length, 1)
  assert.equal(info.bundle?.parts[0].verified, true)
  assert.deepEqual(await extractArchiveEntry(bundleFile, info.bundle.parts[0].file), prog)
  const plain = await inspectLocalFile('tiny.bin', new Uint8Array([1, 2, 3]))
  assert.equal(plain.archive, false)
  assert.equal(plain.firmware?.ok, false)
  const notZip = await inspectLocalFile('bad.zip', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]))
  assert.equal(notZip.archive, false)
  assert.ok(notZip.bundleError)
})

test('diagnostics summary derives feature flags and produces a copyable report', () => {
  const probe = { board: 'ld6100', features: 'DEBUGLINK,CPS,SATELLITE,SATELLITE_TLE', git: 'abc1234', uid: '0x1234abcd' }
  const summary = summarizeProbe(probe)
  assert.equal(summary.debuglink, true)
  assert.equal(summary.satellite, true)
  assert.equal(summary.tle, true)
  assert.deepEqual(summary.features, ['DEBUGLINK', 'CPS', 'SATELLITE', 'SATELLITE_TLE'])
  const lines = probeReportLines(probe, new Date('2026-01-01T12:00:00Z'))
  assert.match(lines[0], /2026-01-01T12:00:00.000Z/)
  assert.match(lines.join('\n'), /board=ld6100/)
  assert.match(lines.join('\n'), /firmware=abc1234/)
  const noTle = summarizeProbe({ ...probe, features: 'DEBUGLINK' })
  assert.equal(noTle.satellite, false)
  assert.equal(noTle.tle, false)
})

test('satellite push gate follows the SATELLITE_TLE feature reported by LD-6100 firmware', () => {
  assert.equal(supportsSatellitePush('FM,SATELLITE_TLE,APRS,DEBUGLINK'), true)
  assert.equal(supportsSatellitePush('FM,SATELLITE,DEBUGLINK'), false)
  assert.equal(supportsSatellitePush('FM,DEBUGLINK'), false)
})

test('online RadioID fetch stops immediately when cancelled', async () => {
  const controller = new AbortController()
  let calls = 0
  const fetchImpl = (_url, init) => new Promise((_resolve, reject) => {
    calls++
    init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true })
  })
  const pending = fetchRadioIdOnline({ fetchImpl, signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, (error) => error?.name === 'AbortError')
  assert.equal(calls, 1)
})

test('LD-6100 satellite store mapping matches firmware and fits the maximum TLE inventory', () => {
  const store = LD6100_SATELLITE_STORE
  assert.equal(store.addr, 0x90a000)
  assert.equal(store.size, 0x3000)
  assert.equal(store.sectorSize, 0x1000)
  assert.equal(store.sectors, 3)
  assert.equal(store.sectorSize * store.sectors, store.size)
  assert.equal(store.addr % store.sectorSize, 0)
  assert.equal(store.size % store.sectorSize, 0)
  // The region sits between the journal and the open-firmware EEPROM image without overlapping either.
  assert.equal(store.journalAddr + store.journalSize, store.addr)
  assert.equal(store.addr + store.size <= store.openfwEeprom, true)
  assert.equal(store.maxSerializedBytes, store.maxRecords * (store.recordHeaderBytes + store.maxNameBytes + store.tleLineBytes * 2))
  assert.equal(store.maxSerializedBytes < store.size, true)
})