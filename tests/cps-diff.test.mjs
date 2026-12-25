// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import test from 'node:test'
import assert from 'node:assert/strict'
import { blankCodeplug } from '../src/lib/cps/codeplug.ts'
import { summarizeWrite } from '../src/lib/cps/diff.ts'
import { KV_ADDR } from '../src/lib/cps/kv.ts'
import { DRAFT_KEY, clearDraft, decodeDraft, encodeDraft, loadDraft, saveDraft } from '../src/lib/cps/draft.ts'

test('write summary groups allowlisted changes by table and 4 KB block while ignoring read-only bytes', () => {
  const base = blankCodeplug().bytes
  const wanted = base.slice()
  const touched = [
    0x00e0, // general
    0x0150, // other allowlisted (inside 0x80-0x604b, no named table)
    0x2f88, // DTMF (lists)
    0x3780, // channel bank 0
    0x8010, // zones
    KV_ADDR, // settings
    0x9b1b0, // channel bank 1
    0xa7620, // contacts
    0xad620, // RX list counts/data
  ]
  for (const address of touched) wanted[address] ^= 0x01
  wanted[0x7540] ^= 0x01 // boot text is outside WRITE_RANGES
  wanted[0x100000] ^= 0x01 // outside WRITE_RANGES
  const summary = summarizeWrite(base, wanted, { keepIdentity: true })
  assert.equal(summary.noChanges, false)
  assert.equal(summary.changedBytes, touched.length)
  assert.deepEqual(summary.areas, { channels: 2, contacts: 1, zones: 1, rxLists: 1, lists: 1, general: 1, settings: 1, other: 1 })
  assert.deepEqual(summary.blocks, [0x0, 0x2000, 0x3000, 0x8000, 0xe000, 0x9b000, 0xa7000, 0xad000])
  assert.equal(summary.keepIdentity, true)

  const none = summarizeWrite(base, base.slice())
  assert.equal(none.noChanges, true)
  assert.equal(none.changedBytes, 0)
  assert.deepEqual(none.blocks, [])
  assert.equal(none.keepIdentity, false)
})

test('CPS draft round-trips the raw image and tables and rejects corrupt storage', () => {
  const doc = blankCodeplug()
  doc.general.radioName = 'DRAFT'
  doc.general.dmrId = 4601234
  doc.bytes[0x00e0] ^= 0x55
  doc.channels.push({ number: 1, name: 'Draft Ch', rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', power: 3, rxTone: '88.5', txTone: '' })
  doc.zones.push({ slot: 0, name: 'Zone 1', channels: [1] })
  const encoded = encodeDraft(doc, 'my-codeplug')
  assert.equal(encoded.version, 1)
  assert.equal(typeof encoded.bytes, 'string')
  const restored = decodeDraft(JSON.parse(JSON.stringify(encoded)))
  assert.ok(restored)
  assert.equal(restored.fileName, 'my-codeplug')
  assert.equal(restored.document.general.radioName, 'DRAFT')
  assert.equal(restored.document.general.dmrId, 4601234)
  assert.equal(restored.document.channels[0].name, 'Draft Ch')
  assert.equal(restored.document.channels[0].rxTone, '88.5')
  assert.deepEqual(restored.document.zones, doc.zones)
  assert.equal(restored.document.bytes.length, doc.bytes.length)
  assert.equal(restored.document.bytes[0x00e0], doc.bytes[0x00e0])

  assert.equal(decodeDraft(null), null)
  assert.equal(decodeDraft({ ...encoded, version: 2 }), null)
  assert.equal(decodeDraft({ ...encoded, bytes: 'AAAA' }), null)
  const badTables = { ...encoded, tables: '{"channels":[]}' }
  assert.equal(decodeDraft(badTables), null)

  const memory = new Map()
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => { memory.set(key, value) },
    removeItem: (key) => { memory.delete(key) },
  }
  assert.equal(saveDraft(doc, 'stored', storage), true)
  assert.ok(memory.has(DRAFT_KEY))
  const loaded = loadDraft(storage)
  assert.equal(loaded?.fileName, 'stored')
  assert.equal(loaded?.document.general.dmrId, 4601234)
  clearDraft(storage)
  assert.equal(loadDraft(storage), null)
  memory.set(DRAFT_KEY, '{broken')
  assert.equal(loadDraft(storage), null)
  assert.equal(memory.has(DRAFT_KEY), false, 'corrupt draft is removed')
  const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') }, removeItem: () => { throw new Error('denied') } }
  assert.equal(saveDraft(doc, 'x', throwing), false)
  assert.equal(loadDraft(throwing), null)
})