// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Protocol-core tests for the migrated CPS modules: ID database formats N/C, RadioID import and templates, the extra
// codeplug tables (general settings, RX group lists, DTMF contacts, APRS) and their CSV formats.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AREA1, AREA2, IDDB_END, TEXT_LENGTHS, capacity, cleanText, convertIddb, createIddbImage, eraseIddb, estimateIddb,
  iddbExtent, readHeader, readIddb, recordSize, unreadable, writeIddb,
} from '../src/lib/cps/iddb.ts'
import {
  DEFAULT_TEMPLATE, formatRecord, parseCsvRows, parseIddbCsv, parseIddbJson, parseRadioId, recordsToCsv, toIddbRecords,
} from '../src/lib/cps/radioid.ts'
import { ALL_CALL_ID, decodeCodeplug, blankCodeplug, encodeCodeplug, parseContactsCsv, contactsToCsv, parseZonesCsv, zonesToCsv, parseChannelCsv, channelsToCsv } from '../src/lib/cps/codeplug.ts'
import { parseDtmfCsv, parseRxListsCsv, dtmfToCsv, readAprs, readDtmfContacts, readGeneral, readRxLists, rxListsToCsv } from '../src/lib/cps/tables.ts'
import { CTCSS_TONES, DCS_TONES, TONE_GROUPS, canonicalTone, customTone, powerChoice } from '../src/lib/cps/channel-options.ts'
import { MODE_TAG_KEY, decodeTag, nameCheck, tagLive } from '../src/lib/cps/channel-kinds.ts'
import { CHANNEL_NAME_MAX_BYTES, channelNameWithinLimit, clipChannelName, utf8ByteLength } from '../src/lib/cps/channel-name.ts'
import { decodeArea, getValue, putArea, setValue } from '../src/lib/cps/kv.ts'
import {
  APRS_ALTERNATE_SYMBOLS, APRS_ALTERNATE_TABLE, APRS_OVERLAY_CHARS, APRS_PRIMARY_SYMBOLS, APRS_PRIMARY_TABLE,
  aprsSymbolLabel, aprsSymbolsForTable, isStandardAprsTable, isValidAprsSymbolCode,
} from '../src/lib/cps/aprs-symbols.ts'

const sample = [
  { id: 4600001, text: 'BA1ABC Zhang San Changchun' },
  { id: 4600002, text: 'BA1ABD Li Si Jilin' },
  { id: 4600100, text: 'BG2LNY Wang Wu Changchun' },
]

test('IDDB format N round trip, header and extent', () => {
  const image = createIddbImage()
  const res = writeIddb(image, sample, { format: 'N', textLen: 32, end: IDDB_END })
  assert.equal(res.format, 'N')
  assert.equal(res.count, 3)
  assert.equal(res.dropped, 0)
  assert.equal(res.rec, recordSize(32))
  const h = readHeader(image.bytes)
  assert.deepEqual({ format: h.format, rec: h.rec, count: h.count, textLen: h.textLen }, { format: 'N', rec: 27, count: 3, textLen: 32 })
  assert.deepEqual(readIddb(image.bytes), sample)
  assert.equal(iddbExtent(image.bytes), AREA1 + 12 + 3 * 27)
  // an erased header leaves no database
  eraseIddb(image)
  assert.equal(readHeader(image.bytes), null)
  assert.equal(iddbExtent(image.bytes), 0)
  assert.deepEqual(readIddb(image.bytes), [])
})

test('IDDB text cleaning, sorting, duplicates and per-format text lengths', () => {
  assert.equal(cleanText('  Łódź—Łukasz  '), 'Lodz Lukasz')
  assert.equal(cleanText('Øyvind  Ærøskøbing'), 'Oyvind AEroskobing')
  assert.equal(cleanText('Müller, Jörg!'), 'Muller Jorg')
  const image = createIddbImage()
  const res = writeIddb(image, [
    { id: 20, text: 'Second' }, { id: 10, text: 'First' }, { id: 20, text: 'Duplicate' }, { id: 0, text: 'Bad' }, { id: 0x1000000, text: 'TooHigh' },
  ], { format: 'N', textLen: 16, end: IDDB_END })
  assert.equal(res.count, 2)
  assert.deepEqual(readIddb(image.bytes), [{ id: 10, text: 'First' }, { id: 20, text: 'Second' }])
  assert.equal(recordSize(16), 15)
  assert.throws(() => writeIddb(image, sample, { format: 'N', textLen: 20 }), /text length 20/)
  for (const len of TEXT_LENGTHS) {
    const img = createIddbImage()
    writeIddb(img, [{ id: 7, text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijkl' }], { format: 'N', textLen: len })
    assert.equal(readIddb(img.bytes)[0].text.length, len)
  }
})

test('IDDB areas match the LD-6100 firmware flash map', () => {
  assert.equal(AREA1, 0x50000)
  assert.equal(AREA2, 0xd8000)
  assert.equal(IDDB_END, 0x4f0000)
  // Firmware: openfw_eeprom 0x910000, openfw_flash 0x930000, area 2 at openfw_flash + 0xB8000.
  assert.equal(0x910000 + AREA1, 0x930000 + 0x30000)
  assert.equal(0x910000 + AREA2, 0x930000 + 0xb8000)
  assert.equal(0x910000 + IDDB_END, 0xe00000)
})

test('IDDB format N capacity and truncation of the highest IDs', () => {
  const rec = recordSize(32)
  const per1 = Math.floor((0x40000 - 12) / rec)
  assert.equal(capacity(rec, IDDB_END), per1 + Math.floor((IDDB_END - AREA2) / rec))
  // a tiny end fills area 1 only, then drops the top IDs
  const end = AREA2 + rec * 5
  const many = Array.from({ length: per1 + 10 }, (_, i) => ({ id: i + 1, text: `USER ${i + 1}` }))
  const img = createIddbImage()
  const res = writeIddb(img, many, { format: 'N', textLen: 32, end })
  assert.equal(res.count, per1 + 5)
  assert.equal(res.dropped, 5)
  const records = readIddb(img.bytes)
  assert.equal(records[0].id, 1)
  assert.equal(records[records.length - 1].id, per1 + 5)
  // the last record spills into area 2
  assert.equal(res.top, AREA2 + 5 * rec)
})

test('IDDB format C round trip, conversion both ways, incremental rewrite stability', () => {
  const img = createIddbImage()
  const c = writeIddb(img, sample, { format: 'C', end: IDDB_END, fresh: true })
  assert.equal(c.format, 'C')
  assert.equal(c.count, 3)
  assert.equal(readHeader(img.bytes).format, 'C')
  assert.deepEqual(readIddb(img.bytes), sample)
  assert.ok(iddbExtent(img.bytes) > AREA1 && iddbExtent(img.bytes) < AREA1 + 0x40000)
  // C -> N keeps the longest text length
  const n = convertIddb(img, 'N', { end: IDDB_END })
  assert.equal(n.format, 'N')
  assert.equal(readHeader(img.bytes).textLen, 32)
  assert.deepEqual(readIddb(img.bytes), sample)
  // N -> C back
  const back = convertIddb(img, 'C', { end: IDDB_END })
  assert.equal(back.format, 'C')
  assert.deepEqual(readIddb(img.bytes), sample)
  // same format is left alone
  assert.equal(convertIddb(img, 'C', { end: IDDB_END }), null)
  // incremental C write keeps unchanged pages (write against the old database)
  const before = img.bytes.slice()
  writeIddb(img, [...sample, { id: 4600200, text: 'BG2LNY Extra Name' }], { format: 'C', end: IDDB_END })
  assert.equal(readIddb(img.bytes).length, 4)
  let sameBytes = 0
  for (let o = AREA1; o < AREA1 + 0x40000; o++) if (img.bytes[o] === before[o]) sameBytes++
  assert.ok(sameBytes > 0x30000, 'unchanged pages stay byte-identical')
})

test('IDDB format C estimate is in the right range and respects the end', () => {
  const est = estimateIddb(sample, { format: 'C', end: IDDB_END })
  assert.ok(est.bytes >= 4096 && est.bytes < 4096 * 8)
  assert.ok(est.fit > 1000)
  const n = estimateIddb(sample, { format: 'N', textLen: 32, end: IDDB_END })
  assert.equal(n.bytes, 3 * 27 + 12)
  assert.equal(n.fit, 3)
  // C fits several times the records N does in a tight space
  const tight = AREA2 + 4096 * 4
  const many = Array.from({ length: 400 }, (_, i) => ({ id: 1000 + i, text: `HAMLET ${i}` }))
  assert.ok(estimateIddb(many, { format: 'C', end: tight }).fit > estimateIddb(many, { format: 'N', textLen: 16, end: tight }).fit)
})

test('IDDB unreadable headers and format n are left alone', () => {
  const img = createIddbImage()
  img.bytes.set([0x49, 0x64, 0x58, 0x4c, 0, 0, 0, 0, 1, 0, 0, 0], AREA1)
  assert.equal(unreadable(img.bytes), true)
  assert.equal(readHeader(img.bytes), null)
  assert.equal(convertIddb(img, 'N'), null)
  img.bytes.set([0x49, 0x64, 0x6e, 0x4a + 15, 0, 0, 0, 0, 1, 0, 0, 0], AREA1)
  const h = readHeader(img.bytes)
  assert.equal(h.format, 'n')
  assert.deepEqual(readIddb(img.bytes), [])
  assert.equal(convertIddb(img, 'N'), null)
})

test('RadioID CSV and JSON parsing, templates and dedupe', () => {
  const csv = 'Radio ID,Callsign,First Name,Last Name,City,State,Country\n'
    + '4600001,BA1ABC,San,Zhang,"Changchun, Jilin",Jilin,China\n'
    + '4600002,BG2LNY,,"Wang ""Nick""",Changchun,Jilin,China\n'
    + ',,No,Callsign,City,State,Country\n'
    + '3100001,W1AW,Hiram,Maxim,Newington,CT,USA\n'
  const entries = parseRadioId(csv)
  assert.equal(entries.length, 3)
  assert.deepEqual(entries[0], { id: 4600001, callsign: 'BA1ABC', firstName: 'San', lastName: 'Zhang', city: 'Changchun, Jilin', state: 'Jilin', country: 'China' })
  assert.equal(entries[1].lastName, 'Wang "Nick"')
  const json = JSON.stringify({ results: [{ id: 4600001, callsign: 'BA1ABC', fname: 'San', surname: 'Zhang', city: 'Changchun', state: 'Jilin', country: 'China' }] })
  assert.equal(parseRadioId(json).length, 1)
  assert.throws(() => parseRadioId('a,b\n1,2'), /Radio ID/)
  assert.equal(formatRecord(entries[0], '{call} {name} {city}'), 'BA1ABC San Zhang Changchun, Jilin')
  assert.equal(formatRecord(entries[0], '{call}, {city} {state}'), 'BA1ABC, Changchun, Jilin Jilin')
  assert.equal(formatRecord({ ...entries[0], city: '' }, '{call}, {city} {state}'), 'BA1ABC Jilin')
  assert.equal(formatRecord(entries[0], DEFAULT_TEMPLATE, { upper: true, max: 12 }), 'BA1ABC SAN Z')
  const recs = toIddbRecords([...entries, entries[0]], { template: '{call} {city}', max: 12 })
  assert.deepEqual(recs.map((r) => r.id), [3100001, 4600001, 4600002])
  assert.equal(recs[1].text, 'BA1ABC Chang')
  // editor CSV and JSON
  const own = parseIddbCsv('id,text\n42,"Hello, World"\n43,Test\n')
  assert.deepEqual(own, [{ id: 42, text: 'Hello, World' }, { id: 43, text: 'Test' }])
  assert.equal(parseIddbCsv(csv).length, 3)
  assert.equal(parseIddbJson(JSON.stringify({ records: own })).length, 2)
  assert.equal(parseIddbCsv(recordsToCsv(own)).length, 2)
})

test('codeplug extra tables decode and encode round trip', () => {
  const doc = blankCodeplug()
  doc.general = { radioName: 'BG2LNY', dmrId: 4601234, groupHang: 5, privateHang: 3, bootLine1: 'Linton LD-6100', bootLine2: 'RadioFoundry' }
  doc.rxLists = [{ number: 1, name: 'Local', contacts: [1, 2] }, { number: 7, name: 'DX', contacts: [3] }]
  doc.dtmfContacts = [{ number: 1, name: 'Repeater', code: '88#123*' }, { number: 5, name: 'Auto', code: '4A' }]
  const doc2 = decodeCodeplug(doc.bytes)
  doc2.channels = [{ number: 1, name: 'Call', rxMHz: 439.5, txMHz: 431.5, mode: 'DMR', power: 10, rxTone: '', txTone: '' }]
  doc2.contacts = [{ number: 1, name: 'Local TG', id: 460, type: 'Group' }, { number: 2, name: 'DX TG', id: 91, type: 'Group' }, { number: 3, name: 'All', id: 0xffffff, type: 'All' }]
  doc2.zones = [{ slot: 0, name: 'Home', channels: [1] }]
  doc2.general = doc.general
  doc2.rxLists = doc.rxLists
  doc2.dtmfContacts = doc.dtmfContacts
  const bytes = encodeCodeplug(doc2)
  const again = decodeCodeplug(bytes)
  assert.deepEqual(again.general, doc.general)
  assert.deepEqual(again.rxLists, doc.rxLists)
  assert.deepEqual(again.dtmfContacts, doc.dtmfContacts)
  assert.equal(again.channels[0].rxMHz, 439.5)
  assert.equal(again.contacts.length, 3)
  assert.deepEqual(again.zones, [{ slot: 0, name: 'Home', channels: [1] }])
  // removing a list clears its count byte and removing a DTMF contact clears its record
  again.rxLists = [{ number: 7, name: 'DX', contacts: [3] }]
  again.dtmfContacts = [{ number: 5, name: 'Auto', code: '4A' }]
  const third = decodeCodeplug(encodeCodeplug(again))
  assert.deepEqual(third.rxLists, [{ number: 7, name: 'DX', contacts: [3] }])
  assert.deepEqual(third.dtmfContacts, [{ number: 5, name: 'Auto', code: '4A' }])
  assert.equal(readRxLists(bytes).length, 2)
  assert.equal(readDtmfContacts(bytes).length, 2)
  assert.deepEqual(readGeneral(bytes).bootLine1, 'Linton LD-6100')
  // validation errors
  const bad = decodeCodeplug(bytes)
  bad.rxLists = [{ number: 1, name: '', contacts: [] }]
  assert.throws(() => encodeCodeplug(bad), /RX list 1/)
  const bad2 = decodeCodeplug(bytes)
  bad2.dtmfContacts = [{ number: 1, name: 'X', code: 'A-B' }]
  assert.throws(() => encodeCodeplug(bad2), /DTMF/)
  const bad3 = decodeCodeplug(bytes)
  bad3.general = { ...bad3.general, dmrId: 0x1000000 }
  assert.throws(() => encodeCodeplug(bad3), /DMR ID/)
})

test('APRS records decode from firmware layout and encode back', () => {
  const doc = blankCodeplug()
  // build one APRS record with the firmware's layout: magic at 0x3E, name, coords, comment
  const base = 0x1588
  doc.bytes[base] = 0x41 // 'A'
  doc.bytes[base + 1] = 0x50 // 'P'
  doc.bytes[base + 2] = 0x52 // 'R'
  doc.bytes[base + 3] = 0x53 // 'S'
  doc.bytes[base + 8] = 9
  doc.bytes[base + 0x1d] = 0x2f // '/'
  doc.bytes[base + 0x1e] = 0x3e // '>'
  doc.bytes[base + 0x3d] = 0x01 | (1 << 5) // 300 baud, ambiguity 1
  doc.bytes[base + 0x3e] = 0x53
  doc.bytes[base + 0x3f] = 0x41
  const list = readAprs(doc.bytes)
  assert.equal(list.length, 1)
  assert.equal(list[0].name, 'APRS')
  assert.equal(list[0].ssid, 9)
  assert.equal(list[0].baud300, true)
  assert.equal(list[0].ambiguity, 1)
  list[0].lat = 43.9
  list[0].lon = 125.3
  list[0].comment = 'Hello APRS'
  list[0].path1 = 'WIDE1-1'
  list[0].txMHz = 144.39
  const edited = decodeCodeplug(doc.bytes)
  edited.aprs = list
  const again = decodeCodeplug(encodeCodeplug(edited))
  assert.equal(again.aprs.length, 1)
  assert.equal(again.aprs[0].comment, 'Hello APRS')
  assert.ok(Math.abs(again.aprs[0].lat - 43.9) < 0.0002)
  assert.ok(Math.abs(again.aprs[0].lon - 125.3) < 0.0002)
  assert.equal(again.aprs[0].path1, 'WIDE1-1')
  assert.ok(Math.abs(again.aprs[0].txMHz - 144.39) < 0.00002)
})

test('CSV formats for contacts, zones, channel, RX lists, DTMF', () => {
  const contacts = parseContactsCsv('Name,DMR ID,Type\n"TG 260, Local",460,Group\nParrot,9990,Private\nEveryone,16777215,All\n')
  assert.equal(contacts.length, 3)
  assert.equal(contacts[0].name, 'TG 260, Local')
  assert.equal(contacts[2].type, 'All')
  assert.equal(parseContactsCsv(contactsToCsv(contacts)).length, 3)
  const zones = parseZonesCsv('Name,Channel 1,Channel 2,Channel 3\nHome,1,2,\nRural,3,, \n')
  assert.deepEqual(zones, [{ slot: 0, name: 'Home', channels: [1, 2] }, { slot: 1, name: 'Rural', channels: [3] }])
  assert.equal(parseZonesCsv(zonesToCsv(zones))[1].channels.join(), '3')
  const channels = parseChannelCsv(channelsToCsv([{ number: 1, name: 'A', rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', bandwidth: '25k', power: 3, rxTone: '88.5', txTone: 'D023N' }]))
  assert.equal(channels[0].rxMHz, 446.00625)
  assert.equal(channels[0].bandwidth, '25k')
  assert.equal(channels[0].txTone, 'D023N')
  assert.equal(parseChannelCsv('Name,RX MHz,TX MHz,Mode\nNarrow,446,446,FM\n')[0].bandwidth, '12.5k')
  const lists = parseRxListsCsv('Number,Name,Contacts\n1,Local,1 2 3\n2,,4\n')
  assert.deepEqual(lists, [{ number: 1, name: 'Local', contacts: [1, 2, 3] }, { number: 2, name: '', contacts: [4] }])
  assert.equal(parseRxListsCsv(rxListsToCsv([{ number: 3, name: 'DX, North', contacts: [7, 8] }]))[0].name, 'DX, North')
  const dtmf = parseDtmfCsv('Name,Code\nRepeater,88#123*\n')
  assert.deepEqual(dtmf, [{ number: 1, name: 'Repeater', code: '88#123*' }])
  assert.equal(parseDtmfCsv(dtmfToCsv([{ number: 4, name: 'Auto', code: '4A' }]))[0].number, 4)
  assert.deepEqual(parseCsvRows('a,"b,c"\n"d""e",f'), [['a', 'b,c'], ['d"e', 'f']])
})

const baseChannel = (number, name, extra = {}) => ({
  number, name, rxMHz: 439.5, txMHz: 439.5, mode: 'FM', bandwidth: '12.5k', power: 0, rxTone: '', txTone: '', rxOnly: false,
  colorCode: 0, timeslot: 1, contact: 0, rxList: 0, ...extra,
})

test('channel records round-trip DMR fields and native P25/NXDN/YSF mode tags', () => {
  const doc = blankCodeplug()
  doc.channels.push(
    baseChannel(1, 'DMR', { mode: 'DMR', power: 10, colorCode: 5, timeslot: 2, contact: 2, rxList: 1 }),
    baseChannel(2, 'P25', { mode: 'DMR', power: 1, rxOnly: true, kind: 2, kindTx: true, kindBaseOwn: false, kindParams: { squelch: 1, rxNac: 0x293, txNac: 0x2a1 } }),
    baseChannel(3, 'NXDN', { mode: 'DMR', power: 1, rxOnly: true, kind: 4, kindTx: true, kindBaseOwn: false, kindParams: { rate9600: false, squelch: 1, rxRan: 7, txRan: 7 } }),
    baseChannel(4, 'YSF', { mode: 'DMR', power: 1, rxOnly: true, kind: 103, kindTx: true, kindBaseOwn: false, kindParams: { txDgid: 5, rxDgid: 0, txVw: true } }),
    baseChannel(5, 'FM Wide', { bandwidth: '25k' }),
  )
  const encoded = encodeCodeplug(doc)
  const decoded = decodeCodeplug(encoded)
  assert.equal(decoded.channels[4].bandwidth, '25k')
  assert.equal(decoded.channels[0].bandwidth, '12.5k')
  assert.deepEqual(
    { colorCode: decoded.channels[0].colorCode, timeslot: decoded.channels[0].timeslot, contact: decoded.channels[0].contact, rxList: decoded.channels[0].rxList },
    { colorCode: 5, timeslot: 2, contact: 2, rxList: 1 },
  )
  assert.equal(decoded.channels[1].kind, 2)
  assert.deepEqual(decoded.channels[1].kindParams, { squelch: 1, rxNac: 0x293, txNac: 0x2a1 })
  assert.equal(decoded.channels[2].kind, 4)
  assert.deepEqual(decoded.channels[2].kindParams, { rate9600: false, squelch: 1, rxRan: 7, txRan: 7 })
  assert.equal(decoded.channels[3].kind, 103)
  assert.deepEqual(decoded.channels[3].kindParams, { txDgid: 5, rxDgid: 0, txVw: true })
  assert.deepEqual(encodeCodeplug(decoded), encoded)
  // an unknown settings key next to the tags stays untouched
  assert.equal(putArea(decoded.bytes, setValue(decodeArea(decoded.bytes).entries, 0x04ff, Uint8Array.of(1, 2, 3))), true)
  const withUnknown = decodeCodeplug(decoded.bytes)
  assert.deepEqual(getValue(decodeArea(encodeCodeplug(withUnknown)).entries, 0x04ff), Uint8Array.of(1, 2, 3))
  // renaming updates the tag check and keeps the kind parameters
  const renamed = decodeCodeplug(encoded)
  renamed.channels[1].name = 'P25 NEW'
  const afterRename = decodeCodeplug(encodeCodeplug(renamed))
  assert.equal(afterRename.channels[1].kind, 2)
  assert.deepEqual(afterRename.channels[1].kindParams, { squelch: 1, rxNac: 0x293, txNac: 0x2a1 })
  // switching a kind channel back to FM removes its tag and restores transmit
  const plain = decodeCodeplug(encoded)
  delete plain.channels[1].kind
  delete plain.channels[1].kindTx
  delete plain.channels[1].kindBaseOwn
  delete plain.channels[1].kindParams
  delete plain.channels[1].kindRaw
  plain.channels[1].mode = 'FM'
  plain.channels[1].rxOnly = false
  const afterPlain = decodeCodeplug(encodeCodeplug(plain))
  assert.equal(afterPlain.channels[1].kind, undefined)
  assert.equal(getValue(decodeArea(afterPlain.bytes).entries, MODE_TAG_KEY + 1), null)
})

test('native tag checks match RadioFoundry and reject stale names', () => {
  assert.equal(nameCheck('P25'), 0xfabf)
  assert.equal(nameCheck('NXDN'), 0x15c3)
  const tag = decodeTag(Uint8Array.of(2, 0xff, 0xbf, 0xfa, 1, 0, 0, 0, 0, 0))
  assert.equal(tag.kind, 2)
  assert.equal(tagLive(tag, { name: 'P25', mode: 'DMR', rxOnly: true }), true)
  assert.equal(tagLive(tag, { name: 'Fm1', mode: 'DMR', rxOnly: true }), false)
  assert.equal(tagLive(tag, { name: 'P25', mode: 'FM', rxOnly: true }), false)
})

test('channel option helpers cover standard tones and LD-6100 power levels', () => {
  assert.equal(CTCSS_TONES.length, 50)
  assert.equal(DCS_TONES.length, 208)
  assert.deepEqual(TONE_GROUPS.map((group) => [group.label, group.tones.length]), [['CTCSS', 50], ['DCS', 208]])
  assert.equal(canonicalTone('d23i'), 'D023I')
  assert.equal(canonicalTone('88.0'), '88.0')
  assert.equal(customTone('88.5'), '')
  assert.equal(customTone('88.0'), '88.0')
  assert.deepEqual([0, 1, 5, 6, 10, 255].map(powerChoice), [0, 1, 1, 10, 10, 10])
})

test('APRS symbol tables follow the 94-character primary and alternate standards', () => {
  const codes = Array.from({ length: 94 }, (_, index) => String.fromCharCode(33 + index)).join('')
  assert.equal(APRS_PRIMARY_SYMBOLS.length, 94)
  assert.equal(APRS_ALTERNATE_SYMBOLS.length, 94)
  assert.equal(APRS_PRIMARY_SYMBOLS.map((symbol) => symbol.code).join(''), codes)
  assert.equal(APRS_ALTERNATE_SYMBOLS.map((symbol) => symbol.code).join(''), codes)
  // Spot checks of well-known APRS assignments: '-' house, '>' car, '_' weather, 'k' special vehicle, 'u' truck.
  assert.equal(APRS_PRIMARY_SYMBOLS.find((symbol) => symbol.code === '-').en, 'House (QTH)')
  assert.equal(APRS_PRIMARY_SYMBOLS.find((symbol) => symbol.code === '>').en, 'Car')
  assert.equal(APRS_ALTERNATE_SYMBOLS.find((symbol) => symbol.code === '_').en, 'Weather Site (overlay)')
  assert.equal(APRS_ALTERNATE_SYMBOLS.find((symbol) => symbol.code === 'k').en, 'Special Vehicle (SUV/ATV/4x4)')
  assert.equal(APRS_ALTERNATE_SYMBOLS.find((symbol) => symbol.code === 'u').en, 'Truck (overlay)')
  assert.equal(APRS_OVERLAY_CHARS.length, 36)
  assert.deepEqual([...new Set(aprsSymbolsForTable('/'))], APRS_PRIMARY_SYMBOLS)
  assert.deepEqual([...new Set(aprsSymbolsForTable('\\'))], APRS_ALTERNATE_SYMBOLS)
  // Overlay characters (0-9, A-Z) replace the table identifier over the alternate symbol table.
  assert.deepEqual([...new Set(aprsSymbolsForTable('0'))], APRS_ALTERNATE_SYMBOLS)
  assert.deepEqual([...new Set(aprsSymbolsForTable('A'))], APRS_ALTERNATE_SYMBOLS)
  assert.equal(aprsSymbolLabel(APRS_PRIMARY_SYMBOLS.find((symbol) => symbol.code === '-'), 'zh-CN'), '- — 房屋（QTH）')
  assert.equal(aprsSymbolLabel(APRS_PRIMARY_SYMBOLS.find((symbol) => symbol.code === '-'), 'en'), '- — House (QTH)')
  for (const table of ['/', '\\', '0', '9', 'A', 'Z']) assert.equal(isStandardAprsTable(table), true)
  for (const table of ['', ' ', '?', 'a', 'z', '/x']) assert.equal(isStandardAprsTable(table), false)
  for (const code of ['!', '~', '-', '>']) assert.equal(isValidAprsSymbolCode(code), true)
  for (const code of ['', '  ', '!!', ' ']) assert.equal(isValidAprsSymbolCode(code), false)
})

test('channel names follow the firmware 16-byte CODEPLUG_NAME_LEN limit', () => {
  assert.equal(CHANNEL_NAME_MAX_BYTES, 16)
  assert.equal(utf8ByteLength('Channel 1'), 9)
  assert.equal(utf8ByteLength('信道'), 6)
  assert.equal(clipChannelName('ABCDEFGHIJKLMNOP'), 'ABCDEFGHIJKLMNOP')
  assert.equal(clipChannelName('ABCDEFGHIJKLMNOPQ'), 'ABCDEFGHIJKLMNOP')
  assert.equal(clipChannelName('一二三四五'), '一二三四五')
  assert.equal(clipChannelName('一二三四五六'), '一二三四五')
  assert.equal(clipChannelName('AB一二三四五'), 'AB一二三四')
  assert.equal(channelNameWithinLimit('一二三四五'), true)
  assert.equal(channelNameWithinLimit('一二三四五六'), false)
  assert.equal(channelNameWithinLimit('ABCDEFGHIJKLMNOPQ'), false)
})

test('All-call contacts use the standard 0xFFFFFF DMR ID', () => {
  assert.equal(ALL_CALL_ID, 16777215)
  const parsed = parseContactsCsv('Number,Name,DMR ID,Type\r\n1,Everyone,123,All\r\n2,Team,42,Group\r\n')
  assert.equal(parsed[0].type, 'All')
  assert.equal(parsed[0].id, ALL_CALL_ID)
  assert.equal(parsed[1].id, 42)
  const csv = contactsToCsv([{ number: 1, name: 'Everyone', id: 7, type: 'All' }])
  assert.match(csv, /Everyone,16777215,All/)
})