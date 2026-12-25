// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  KEYS, KEY, KV_ADDR, KV_HDR, KV_SIZE, KV_VERSION, RECORD_KEYS, areaForWrite, decodeArea, encodeArea, getKey, getRecord,
  getValue, putArea, putKeys, recordValid, recordValue, sameRecord, setValue,
} from '../src/lib/cps/kv.ts'
import { blankCodeplug, encodeCodeplug } from '../src/lib/cps/codeplug.ts'

const image = (fill = 0xff, size = 0x120000) => new Uint8Array(size).fill(fill)
const row = (name) => KEYS.find((entry) => entry.name === name)
const recRow = (name) => RECORD_KEYS.find((entry) => entry.name === name)
const sector = (bytes) => bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE)

function tone(dmr, fm, hz, ms) {
  return { dmr, fm, hz: Array.from({ length: 10 }, (_, index) => hz[index] ?? 0), ms: Array.from({ length: 10 }, (_, index) => ms[index] ?? 0) }
}

test('empty sector decodes as empty and a first scalar edit creates a valid RFKV v1 area', () => {
  const bytes = image()
  const before = bytes.slice()
  assert.deepEqual(decodeArea(bytes), { state: 'empty', entries: [] })

  assert.equal(putKeys(bytes, { arsServer: 1234567, callEndTone: false }), true)
  const area = decodeArea(bytes)
  assert.equal(area.state, 'valid')
  assert.equal(area.entries.length, 2)
  assert.equal(sector(bytes)[0], 0x52)
  assert.equal(sector(bytes)[1], 0x46)
  assert.equal(sector(bytes)[2], 0x4b)
  assert.equal(sector(bytes)[3], 0x56)
  assert.equal(sector(bytes)[4], KV_VERSION)
  assert.equal(sector(bytes)[5], KV_HDR)
  assert.equal(getKey(area.entries, row('arsServer')), 1234567)
  assert.equal(getKey(area.entries, row('callEndTone')), false)
  assert.equal(getKey(area.entries, row('batteryTone')), null)
  // bytes outside the 4 KB settings sector stay untouched
  assert.deepEqual(bytes.subarray(0, KV_ADDR), before.subarray(0, KV_ADDR))
  assert.deepEqual(bytes.subarray(KV_ADDR + KV_SIZE), before.subarray(KV_ADDR + KV_SIZE))

  // the offline editor's blank codeplug and encoder carry the same area into a saved .bin
  const document = blankCodeplug()
  assert.equal(putKeys(document.bytes, { arsServer: 1234567, callEndTone: false }), true)
  const saved = decodeArea(encodeCodeplug(document))
  assert.equal(saved.state, 'valid')
  assert.equal(getKey(saved.entries, row('arsServer')), 1234567)
  assert.equal(getKey(saved.entries, row('callEndTone')), false)
})

test('setting a scalar back to inherit deletes only its key; untouched invalid areas stay as they were', () => {
  const bytes = image()
  assert.equal(putKeys(bytes, { ipGateway: 16776415 }), true)
  assert.equal(getKey(decodeArea(bytes).entries, row('ipGateway')), 16776415)
  assert.equal(putKeys(bytes, { ipGateway: null }), true)
  assert.deepEqual(decodeArea(bytes).entries, [])
  assert.equal(decodeArea(bytes).state, 'valid')

  const bad = image()
  bad[KV_ADDR] = 0x00
  const before = bad.slice()
  assert.equal(putKeys(bad, { batteryTone: null }), true)
  assert.deepEqual(bad, before)
  assert.equal(putKeys(bad, { batteryTone: true }), true)
  assert.equal(decodeArea(bad).state, 'valid')
  assert.equal(getKey(decodeArea(bad).entries, row('batteryTone')), true)
})

test('unknown keys and signaling-tone records survive scalar edits byte for byte', () => {
  const bytes = image()
  const toneRecord = tone(1, 2, [800, 1000], [100, 200])
  const unknown = Uint8Array.of(0xde, 0xad, 0xbe, 0xef, 0x01, 0x02)
  const recordBytes = recordValue(toneRecord)
  let entries = setValue([], KEY.callEndTone, Uint8Array.of(1))
  entries = setValue(entries, recRow('sigBegin').key, recordBytes)
  entries = setValue(entries, 0x0401, unknown)
  assert.equal(putArea(bytes, entries), true)

  assert.equal(putKeys(bytes, { callEndTone: false, arsServer: 42 }), true)
  const area = decodeArea(bytes)
  assert.equal(area.state, 'valid')
  assert.deepEqual(getValue(area.entries, 0x0401), unknown)
  assert.deepEqual(getValue(area.entries, recRow('sigBegin').key), recordBytes)
  assert.equal(sameRecord(getRecord(area.entries, recRow('sigBegin')), toneRecord), true)
  assert.equal(getKey(area.entries, row('arsServer')), 42)
  assert.equal(getKey(area.entries, row('callEndTone')), false)
})

test('signaling-tone records round-trip their 32-byte layout and reject invalid values', () => {
  const begin = recRow('sigBegin')
  const idle = recRow('sigIdle')
  const bytes = recordValue(tone(4, 3, [400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200], [50, 100, 150, 200, 250, 300, 350, 400, 450, 500]))
  assert.equal(bytes.length, 32)
  const entries = [{ key: begin.key, value: bytes }]
  const parsed = getRecord(entries, begin)
  assert.deepEqual(parsed, tone(4, 3, [400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200], [50, 100, 150, 200, 250, 300, 350, 400, 450, 500]))
  assert.equal(recordValid(begin, parsed), true)
  // idle (reception end) has no on-air copy
  assert.equal(recordValid(idle, tone(3, 0, [500], [100])), false)
  assert.equal(recordValid(idle, tone(2, 0, [500], [100])), true)
  // frequencies must be multiples of 10 Hz, lengths multiples of 10 ms up to 900
  assert.equal(recordValid(begin, tone(0, 0, [505], [100])), false)
  assert.equal(recordValid(begin, tone(0, 0, [500], [910])), false)
})

test('a newer-version area is read-only and invalid values are rejected without changing bytes', () => {
  const bytes = image()
  assert.equal(putKeys(bytes, { arsServer: 1 }), true)
  const saved = bytes.slice()
  assert.throws(() => putKeys(bytes, { arsServer: 16776416 }), RangeError)
  assert.deepEqual(bytes, saved)
  assert.throws(() => putKeys(bytes, { arsServer: -1 }), RangeError)
  assert.deepEqual(bytes, saved)
  assert.throws(() => putKeys(bytes, { sigEnd: tone(0, 0, [500], [910]) }), RangeError)
  assert.deepEqual(bytes, saved)

  sector(bytes)[4] = 2
  const newer = bytes.slice()
  assert.equal(decodeArea(bytes).state, 'newer')
  assert.equal(putKeys(bytes, { arsServer: 99 }), false)
  assert.deepEqual(bytes, newer)
})

test('a damaged area reads as bad while a valid header with a broken CRC does not expose entries', () => {
  const bytes = image()
  putKeys(bytes, { batteryTone: true })
  bytes[KV_ADDR + KV_HDR + 4] ^= 0xff
  assert.deepEqual(decodeArea(bytes), { state: 'bad', entries: [] })
})

test('areaForWrite merges only edited keys onto the radio area and keeps radio-only changes', () => {
  const base = image()
  putKeys(base, { arsServer: 100 })
  const radio = base.slice()
  putKeys(radio, { arsServer: 200, callEndTone: false })
  const file = base.slice()
  putKeys(file, { arsServer: 300, batteryTone: true })

  areaForWrite(file, radio, base)
  const merged = decodeArea(file)
  assert.equal(merged.state, 'valid')
  assert.equal(getKey(merged.entries, row('arsServer')), 300)
  assert.equal(getKey(merged.entries, row('callEndTone')), false)
  assert.equal(getKey(merged.entries, row('batteryTone')), true)
  assert.equal(getKey(merged.entries, row('ipGateway')), null)

  // no edit to the area: the radio's bytes win, including keys changed from its menu
  const untouched = base.slice()
  areaForWrite(untouched, radio, base)
  assert.deepEqual(sector(untouched), sector(radio))

  // newer radio area is always kept as is
  const newerRadio = radio.slice()
  sector(newerRadio)[4] = 2
  const edited = base.slice()
  putKeys(edited, { arsServer: 400 })
  areaForWrite(edited, newerRadio, base)
  assert.deepEqual(sector(edited), sector(newerRadio))
})

test('encodeArea keeps the previous header length and reserved bytes', () => {
  const bytes = image()
  putKeys(bytes, { arsServer: 5 })
  sector(bytes)[12] = 0x34
  sector(bytes)[13] = 0x12
  const entries = decodeArea(bytes).entries
  const encoded = encodeArea([...entries, { key: KEY.txDenyTone, value: Uint8Array.of(1) }], sector(bytes))
  assert.equal(encoded[12], 0x34)
  assert.equal(encoded[13], 0x12)
  assert.equal(encoded.length, KV_SIZE)
})