// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Read-only serial diagnostics summary from the debug-link VERSION / INFO_CHIP replies.

import type { RadioProbe } from '../cps/serial.ts'

export interface ProbeSummary {
  board: string
  firmware: string
  uid: string
  features: string[]
  debuglink: boolean
  satellite: boolean
  tle: boolean
}

export function summarizeProbe(radio: RadioProbe): ProbeSummary {
  const features = radio.features.split(',').map((feature) => feature.trim()).filter(Boolean)
  return {
    board: radio.board,
    firmware: radio.git,
    uid: radio.uid,
    features,
    debuglink: features.includes('DEBUGLINK'),
    satellite: features.includes('SATELLITE'),
    tle: features.includes('SATELLITE_TLE'),
  }
}

export function probeReportLines(radio: RadioProbe, when = new Date()): string[] {
  const summary = summarizeProbe(radio)
  return [
    `RadioFoundry LD-6100 diagnostics (${when.toISOString()})`,
    `board=${summary.board}`,
    `firmware=${summary.firmware || '(unknown)'}`,
    `uid=${summary.uid}`,
    `features=${summary.features.join(',')}`,
    `debuglink=${summary.debuglink ? 'yes' : 'no'}`,
    `satellite=${summary.satellite ? 'yes' : 'no'}`,
    `satellite_tle=${summary.tle ? 'yes' : 'no'}`,
  ]
}