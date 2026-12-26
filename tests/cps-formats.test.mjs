// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChirpError, exportChirpCsv, importChirpCsv, isChirpCsv } from '../src/lib/cps/chirp.ts'
import { QdmrError, fromLocator, importQdmr, isQdmrYaml, parseDuration, parseFrequency } from '../src/lib/cps/qdmr.ts'
import { parse, resolve, Tag, YamlError } from '../src/lib/cps/yaml.ts'

const CHIRP_HEAD = 'Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,Mode,TStep,Skip,Power,Comment'

test('CHIRP CSV import maps duplex, tones, power and builds zones of at most 80 channels', () => {
  const rows = [
    CHIRP_HEAD,
    '1,Local,446.006250,,0.000000,Tone,88.5,88.5,023,NN,023,Tone->Tone,FM,5.00,,5.0W,',
    '2,Repeater,439.562500,-,9.000000,TSQL,88.5,67.0,023,NN,023,Tone->Tone,NFM,5.00,,Low,',
    '3,Split,145.500000,split,145.000000,DTCS,88.5,88.5,023,RN,023,Tone->Tone,FM,5.00,,High,',
    '4,Cross,438.500000,+,5.000000,Cross,88.5,100.0,023,NN,023,Tone->DTCS,FM,5.00,,10.0W,',
    '5,Off,433.000000,off,0.000000,,88.5,88.5,023,NN,023,Tone->Tone,FM,5.00,,,',
    '6,Air,121.500000,,0.000000,,88.5,88.5,023,NN,023,Tone->Tone,AM,5.00,,,',
    '7,BadFreq,not-a-number,,0,,,,,,,,FM,5.00,,,',
  ]
  for (let n = 8; n <= 89; n++) rows.push(`${n},C${n},${(446 + n / 1000).toFixed(4)}0,,0.000000,,88.5,88.5,023,NN,023,Tone->Tone,FM,5.00,,,`)
  const text = rows.join('\r\n')
  assert.equal(isChirpCsv(text), true)
  const result = importChirpCsv(text, 'CHIRP')
  assert.equal(result.channels.length, 87)
  assert.equal(result.channels[0].name, 'Local')
  assert.equal(result.channels[0].rxMHz, 446.00625)
  assert.equal(result.channels[0].txMHz, 446.00625)
  assert.equal(result.channels[0].power, 6)
  assert.equal(result.channels[0].bandwidth, '25k')
  assert.equal(result.channels[1].bandwidth, '12.5k')
  assert.equal(result.channels[0].txTone, '88.5')
  assert.equal(result.channels[0].rxTone, '')
  assert.equal(result.channels[1].txMHz, 430.5625)
  assert.equal(result.channels[1].txTone, '67.0')
  assert.equal(result.channels[1].rxTone, '67.0')
  assert.equal(result.channels[2].txMHz, 145)
  assert.equal(result.channels[2].txTone, 'D023I')
  assert.equal(result.channels[2].rxTone, 'D023N')
  assert.equal(result.channels[3].txMHz, 443.5)
  assert.equal(result.channels[3].txTone, '88.5')
  assert.equal(result.channels[3].rxTone, 'D023N')
  assert.equal(result.channels[4].txMHz, 433)
  assert.equal(result.zones.length, 2)
  assert.equal(result.zones[0].name, 'CHIRP')
  assert.equal(result.zones[0].channels.length, 80)
  assert.equal(result.zones[1].name, 'CHIRP 2')
  assert.deepEqual(result.zones[1].channels, [81, 82, 83, 84, 85, 86, 87])
  const notes = Object.fromEntries(result.notes.map((note) => [note.code, note.n]))
  assert.equal(notes.mode, 1)
  assert.equal(notes.bad_frequency, 1)
  assert.equal(notes.rx_only, 1)
  assert.equal(notes.unreadable ?? 0, 0)
})

test('CHIRP CSV export writes analog channels, round-trips tones and reports DMR rows', () => {
  const rows = [
    CHIRP_HEAD,
    '1,Local,446.006250,,0.000000,Tone,88.5,88.5,023,NN,023,Tone->Tone,FM,5.00,,5.0W,',
    '2,Repeater,439.562500,-,9.000000,TSQL,67.0,67.0,023,NN,023,Tone->Tone,NFM,5.00,,Low,',
    '3,DCS,438.500000,+,5.000000,DTCS,88.5,88.5,023,RN,023,Tone->Tone,FM,5.00,,High,',
    '4,Cross,145.500000,,0.000000,Cross,88.5,100.0,023,NN,023,Tone->DTCS,FM,5.00,,,',
  ].join('\r\n')
  const imported = importChirpCsv(rows)
  imported.channels.push({ number: 5, name: 'DMR TG', rxMHz: 438.8, txMHz: 438.8, mode: 'DMR', power: 9, rxTone: '', txTone: '' })
  const exported = exportChirpCsv(imported.channels)
  assert.deepEqual(exported.notes, [{ code: 'dmr', n: 1 }])
  const lines = exported.text.trim().split('\r\n')
  assert.equal(lines.length, 5)
  assert.equal(lines[0], CHIRP_HEAD)
  assert.equal(lines[1], '1,Local,446.006250,,0.000000,Tone,88.5,88.5,023,NN,023,Tone->Tone,FM,5.00,,5.0W,')
  assert.equal(lines[2], '2,Repeater,439.562500,-,9.000000,TSQL,67.0,67.0,023,NN,023,Tone->Tone,NFM,5.00,,2.0W,')
  assert.equal(lines[3], '3,DCS,438.500000,+,5.000000,DTCS,88.5,88.5,023,RN,023,Tone->Tone,FM,5.00,,10.0W,')
  assert.equal(lines[4], '4,Cross,145.500000,,0.000000,Cross,88.5,88.5,023,NN,023,Tone->DTCS,FM,5.00,,,')
  // Re-importing the exported rows gives the same tones and frequencies back
  const back = importChirpCsv(exported.text)
  assert.equal(back.channels[0].bandwidth, '25k')
  assert.equal(back.channels[1].bandwidth, '12.5k')
  assert.equal(back.channels[0].txTone, '88.5')
  assert.equal(back.channels[1].rxTone, '67.0')
  assert.deepEqual([back.channels[2].txTone, back.channels[2].rxTone], ['D023I', 'D023N'])
  assert.deepEqual([back.channels[3].txTone, back.channels[3].rxTone], ['88.5', 'D023N'])
})

test('CHIRP import refuses non-CHIRP files and empty channel lists', () => {
  assert.equal(isChirpCsv('Name,RX MHz,TX MHz\nA,1,2\n'), false)
  assert.throws(() => importChirpCsv('Name,RX MHz\nA,1\n'), (error) => error instanceof ChirpError && error.code === 'not_chirp')
  assert.throws(() => importChirpCsv(`${CHIRP_HEAD}\n6,Air,121.5,,0,,88.5,88.5,023,NN,023,Tone->Tone,AM,5.00,,,\n`), (error) => error instanceof ChirpError && error.code === 'empty')
})

test('YAML parser handles block/flow collections, quotes, block scalars, tags and refusals', () => {
  const doc = parse(`
# comment
settings:
  name: "Radio #1"
  flag: true
  count: 0x10
  empty: ~
  text: |-
    line one
    line two
  folded: >
    one
    two
list:
  - dmr: {id: a, number: 123, nested: [1, 2, 'x']}
  - fm:
      name: !default "x"
      note: 'it''s'
`)
  assert.equal(doc.settings.name, 'Radio #1')
  assert.equal(doc.settings.flag, true)
  assert.equal(doc.settings.count, 16)
  assert.equal(doc.settings.empty, null)
  assert.equal(doc.settings.text, 'line one\nline two')
  assert.equal(doc.settings.folded, 'one two\n')
  assert.deepEqual(doc.list[0].dmr.nested, [1, 2, 'x'])
  assert.equal(doc.list[1].fm.note, "it's")
  assert.ok(doc.list[1].fm.name instanceof Tag)
  assert.equal(doc.list[1].fm.name.tag, '!default')
  assert.equal(resolve('~'), null)
  assert.equal(resolve('0x20'), 32)
  assert.throws(() => parse('a: &x 1\nb: *x\n'), (error) => error instanceof YamlError)
  assert.throws(() => parse('a: 1\na: 2\n'), (error) => error instanceof YamlError)
  assert.throws(() => parse('---\na: 1\n---\nb: 2\n'), (error) => error instanceof YamlError)
  assert.throws(() => parse('a:\n\t b: 1\n'), (error) => error instanceof YamlError)
})

test('qdmr YAML import maps IDs, contacts, group lists, DTMF, APRS, channels, zones and general settings', () => {
  const yamlText = `
settings:
  defaultID: id1
  boot:
    message1: "HELLO"
    message2: 73
  dmr:
    groupCallHangTime: 3 s
    privateCallHangTime: 500 ms
  gnss:
    fixedPositionEnabled: true
    fixedPosition: "ON80aa"
radioIDs:
  - dmr:
      id: id1
      name: "Radio1"
      number: 4600001
contacts:
  - dmr:
      id: c1
      name: "Local"
      number: 4600002
      type: GroupCall
  - dmr:
      id: c2
      name: "All"
      number: 16777215
      type: AllCall
  - dtmf:
      id: d1
      name: "DTMF"
      number: "123#"
groupLists:
  - id: g1
    name: "List 1"
    contacts: [c1, c2, missing]
positioning:
  - aprs:
      id: a1
      name: "APRS1"
      source: "Q0TST-7"
      message: "Hello APRS"
      path: [WIDE1-1, WIDE2-2, Extra]
      icon: Car
      revert: ch1
      period: 60 s
channels:
  - analog:
      id: ch1
      name: "Simplex FM"
      rxFrequency: "446.00625 MHz"
      txFrequency: "446.00625 MHz"
      power: High
      rxTone:
        ctcss: 88.5
      txTone:
        dcs: 23
  - fm:
      id: ch2
      name: "Repeater"
      rxFrequency: 439.5625 MHz
      txFrequency: 430.5625 MHz
      bandwidth: Wide
      power: Low
      rxTone:
        ctcss: 67
      txTone:
        ctcss: 67
  - dmr:
      id: ch3
      name: "DMR TG"
      rxFrequency: 438.5 MHz
      txFrequency: 438.5 MHz
      power: Mid
      colorCode: 1
      timeSlot: TS2
      contact: c1
      groupList: g1
zones:
  - id: z1
    name: "Zone"
    A: [ch1, ch2]
    B: [ch3, missing]
`
  assert.equal(isQdmrYaml(yamlText), true)
  const imported = importQdmr(yamlText)
  assert.deepEqual(imported.general, { dmrId: 4600001, radioName: 'Radio1', bootLine1: 'HELLO', bootLine2: '73', groupHang: 6, privateHang: 1 })
  assert.deepEqual(imported.contacts, [
    { number: 1, name: 'Local', id: 4600002, type: 'Group' },
    { number: 2, name: 'All', id: 0xffffff, type: 'All' },
  ])
  assert.deepEqual(imported.dtmfContacts, [{ number: 1, name: 'DTMF', code: '123#' }])
  assert.deepEqual(imported.rxLists, [{ number: 1, name: 'List 1', contacts: [1, 2] }])
  assert.deepEqual(imported.channels, [
    { number: 1, name: 'Simplex FM', rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', bandwidth: '12.5k', power: 9, rxTone: '88.5', txTone: 'D023N', rxOnly: false, colorCode: 0, timeslot: 1, contact: 0, rxList: 0 },
    { number: 2, name: 'Repeater', rxMHz: 439.5625, txMHz: 430.5625, mode: 'FM', bandwidth: '25k', power: 3, rxTone: '67.0', txTone: '67.0', rxOnly: false, colorCode: 0, timeslot: 1, contact: 0, rxList: 0 },
    { number: 3, name: 'DMR TG', rxMHz: 438.5, txMHz: 438.5, mode: 'DMR', bandwidth: '12.5k', power: 6, rxTone: '', txTone: '', rxOnly: false, colorCode: 1, timeslot: 2, contact: 1, rxList: 1 },
  ])
  assert.deepEqual(imported.zones.map((zone) => [zone.slot, zone.name, zone.channels]), [
    [0, 'Zone A', [1, 2]],
    [1, 'Zone B', [3]],
  ])
  assert.equal(imported.aprs.length, 1)
  assert.equal(imported.aprs[0].name, 'APRS1')
  assert.equal(imported.aprs[0].ssid, 7)
  assert.equal(imported.aprs[0].path1, 'WIDE1-1')
  assert.equal(imported.aprs[0].path2, 'WIDE2-2')
  assert.equal(imported.aprs[0].symTable, '/')
  assert.equal(imported.aprs[0].symCode, '>')
  assert.equal(imported.aprs[0].comment, 'Hello APRS')
  assert.equal(imported.aprs[0].useFixed, true)
  assert.equal(imported.aprs[0].lat, 40.0208)
  assert.equal(imported.aprs[0].lon, 116.0417)
  const notes = Object.fromEntries(imported.notes.map((note) => [note.code, note.n]))
  assert.equal(notes.path_cut, 1)
  assert.equal(notes.aprs_period, 1)
  assert.equal(notes.zone_refs, 1)
  assert.equal(notes.channel_options, undefined)
})

test('qdmr helpers parse frequencies, durations, locators and refuse bad documents', () => {
  assert.equal(parseFrequency('439.5625 MHz'), 439562500)
  assert.equal(parseFrequency(439.5625), 439562500)
  assert.equal(parseFrequency('145 kHz'), 145000)
  assert.equal(parseFrequency('0 MHz'), null)
  assert.equal(parseFrequency(new Tag('!default', 'x')), null)
  assert.equal(parseDuration('3 min'), 180000)
  assert.equal(parseDuration(45), 45000)
  assert.equal(parseDuration('off'), 0)
  assert.equal(parseDuration(new Tag('!default', 'x')), null)
  assert.deepEqual(fromLocator('ON80aa'), { lat: 40.0208, lon: 116.0417 })
  assert.equal(fromLocator('bad'), null)
  assert.equal(isQdmrYaml('foo: bar\n'), false)
  assert.throws(() => importQdmr('foo: bar\n'), (error) => error instanceof QdmrError && error.code === 'not_qdmr')
  assert.throws(() => importQdmr('channels: [\n'), (error) => error instanceof QdmrError && error.code === 'bad_yaml')
})