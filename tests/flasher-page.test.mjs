// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Page-level checks for the browser practice mode, diagnostics and radio geometry (no serial port, no DOM needed).

import test from 'node:test'
import assert from 'node:assert/strict'
import { Ld6100Flasher } from '../src/lib/flasher/session.ts'
import { makeBundle, openBundle } from '../src/lib/flasher/backup.ts'
import { DiagLog } from '../src/lib/flasher/diag.ts'
import { practiceRequested } from '../src/lib/flasher/practice.ts'
import { LD6100 } from '../src/lib/flasher/ld6100.ts'
import { LD6100_FRAME, boxPercent, circlePercent } from '../src/data/radio-ld6100.ts'

test('practice mode URL detection: #sim=ld6100 and ?sim=ld6100-practice', () => {
  assert.equal(practiceRequested('#sim=ld6100', ''), true)
  assert.equal(practiceRequested('', '?sim=ld6100-practice'), true)
  assert.equal(practiceRequested('#sim=dm32', ''), false)
  assert.equal(practiceRequested('', ''), false)
})

test('practice radio: Boot ROM -> stub -> backup -> app-only write -> restore -> restart with no serial port', async () => {
  const lines = []
  const flasher = new Ld6100Flasher((line) => lines.push(line))
  flasher.openPractice()
  assert.ok(flasher.practice, 'a simulated radio is attached')
  await flasher.enterBootRom({ timeout: 4000 })
  const state = await flasher.scanRadio()
  assert.equal(state.kind, 'rfoundry')
  assert.equal(state.flagEntry, LD6100.romEntry)
  assert.equal(state.slot.valid, true)

  // Backup bundle from the simulated radio
  const backup = await flasher.readBackup({ program: true, calibration: true })
  assert.equal(backup.parts.length, 2)
  assert.equal(backup.calibration?.valid, true)
  const bundleBytes = await makeBundle(backup.meta, backup.parts)
  const bundle = await openBundle(bundleBytes)

  // Application-only synthetic image: structural codec check in practice mode, no hash profile
  const app = new Uint8Array(0x18000).fill(0x6b)
  app.set(new TextEncoder().encode('RadioFoundry Linton LD-6100 practice image'), 0)
  const written = await flasher.writeFirmware(app, { codecProfile: null })
  assert.equal(written.plan.sectors, 0x18)
  assert.equal(written.codec.profile, 'structural-only')
  assert.equal(written.dev, true)

  // Restore the bundle onto the simulated radio and restart into the firmware
  const restored = await flasher.restoreBundle(bundleBytes, { bundle })
  assert.ok(restored.written > 0)
  assert.equal(await flasher.restart(), 'restarted')
  assert.notEqual(flasher.practice?.resetAt, null)
  assert.ok(lines.some((l) => l.includes('practice radio')))
})

test('diagnostics: note/wire/error levels, console prefix and report.json shape', () => {
  const consoleCalls = []
  const diag = new DiagLog({ consoleError: (...args) => consoleCalls.push(args) })
  diag.note('serial opened', 'connect')
  diag.wire('TX 02 05 00 03')
  diag.error('flash', new Error('sector 12 CRC mismatch'))
  assert.equal(consoleCalls.length, 1)
  assert.equal(consoleCalls[0][0], '[rfoundry] flash failed:')
  assert.ok(consoleCalls[0][1] instanceof Error)
  const lines = diag.lines()
  assert.equal(lines.length, 3)
  assert.match(lines[0], /\[note connect\]  serial opened/)
  assert.match(lines[1], /\[wire\]  TX 02 05 00 03/)
  assert.match(lines[2], /\[error flash\]  sector 12 CRC mismatch/)
  const report = diag.report({ phase: 'ready', firmware: { size: 1234 } })
  assert.equal(report.format, 'rfoundry-diag/1')
  assert.equal(report.entries.length, 3)
  assert.deepEqual(report.context, { phase: 'ready', firmware: { size: 1234 } })
  diag.clear()
  assert.equal(diag.lines().length, 0)
})

test('radio illustration geometry matches the LD-6100 SVG viewBox', () => {
  const screen = boxPercent(LD6100_FRAME.screen)
  assert.equal(Number.parseFloat(screen.left).toFixed(3), '26.316')
  assert.equal(Number.parseFloat(screen.top).toFixed(3), '17.121')
  assert.equal(Number.parseFloat(screen.width).toFixed(3), '47.368')
  assert.equal(Number.parseFloat(screen.height).toFixed(3), '21.818')
  const led = circlePercent(LD6100_FRAME.led)
  assert.equal(Number.parseFloat(led.left).toFixed(2), '19.47')
  assert.deepEqual([...LD6100_FRAME.factoryUpdateHold], ['sk1', 'ptt1', 'ptt2'])
})