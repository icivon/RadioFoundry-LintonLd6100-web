// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Selectable standard tones and LD-6100 power levels for the CPS channel table.

// 50 standard CTCSS tones (Hz) and 104 standard DCS codes (octal), matching RadioFoundry's editor.
export const CTCSS_TONES = [
  '67.0', '69.3', '71.9', '74.4', '77.0', '79.7', '82.5', '85.4', '88.5', '91.5',
  '94.8', '97.4', '100.0', '103.5', '107.2', '110.9', '114.8', '118.8', '123.0', '127.3',
  '131.8', '136.5', '141.3', '146.2', '151.4', '156.7', '159.8', '162.2', '165.5', '167.9',
  '171.3', '173.8', '177.3', '179.9', '183.5', '186.2', '189.9', '192.8', '196.6', '199.5',
  '203.5', '206.5', '210.7', '218.1', '225.7', '229.1', '233.6', '241.8', '250.3', '254.1',
]

export const DCS_CODES = [
  '023', '025', '026', '031', '032', '036', '043', '047', '051', '053', '054', '065', '071', '072', '073', '074',
  '114', '115', '116', '122', '125', '131', '132', '134', '143', '145', '152', '155', '156', '162', '165', '172',
  '174', '205', '212', '223', '225', '226', '243', '244', '245', '246', '251', '252', '255', '261', '263', '265',
  '266', '271', '274', '306', '311', '315', '325', '331', '332', '343', '346', '351', '356', '364', '365', '371',
  '411', '412', '413', '423', '431', '432', '445', '446', '452', '454', '455', '462', '464', '465', '466', '503',
  '506', '516', '523', '526', '532', '546', '565', '606', '612', '624', '627', '631', '632', '654', '662', '664',
  '703', '712', '723', '731', '732', '734', '743', '754',
]

export const DCS_TONES = DCS_CODES.flatMap((code) => [`D${code}N`, `D${code}I`])
export const TONE_GROUPS: ReadonlyArray<{ label: string; tones: ReadonlyArray<string> }> = [
  { label: 'CTCSS', tones: CTCSS_TONES },
  { label: 'DCS', tones: DCS_TONES },
]
const STANDARD_TONES = new Set([...CTCSS_TONES, ...DCS_TONES])

// Canonical tone string as channels store it: "" none, "88.5" CTCSS, "D023N"/"D023I" DCS.
export function canonicalTone(tone: string): string {
  const value = tone.trim().toUpperCase()
  if (!value) return ''
  const dcs = /^D?([0-7]{1,3})([NI])?$/.exec(value)
  if (dcs) return `D${dcs[1].padStart(3, '0')}${dcs[2] || 'N'}`
  const ctcss = /^(\d{2,3})(?:\.(\d))?$/.exec(value)
  if (ctcss) {
    const tenths = Number(ctcss[1]) * 10 + Number(ctcss[2] || 0)
    if (tenths >= 300 && tenths <= 3000) return (tenths / 10).toFixed(1)
  }
  return value
}

// A non-standard but valid tone stored in the file still appears as an option, so opening a channel never hides it.
export function customTone(tone: string): string {
  const canonical = canonicalTone(tone)
  return canonical && !STANDARD_TONES.has(canonical) ? canonical : ''
}

// LD-6100 has two PA power levels ("L" and "H"). A channel record stores an open-firmware step 0..10 (0 = radio
// default); firmware power_from_byte maps steps 1..5 to L and 6..10 to H. The editor offers those real choices and
// normalizes an edited choice to 1 (L) or 10 (H) while leaving untouched records' raw step alone.
export type PowerChoice = 0 | 1 | 10
export const POWER_CHOICES: ReadonlyArray<PowerChoice> = [0, 1, 10]

export function powerChoice(value: number): PowerChoice {
  const step = Number(value) || 0
  if (step <= 0) return 0
  return step >= 6 ? 10 : 1
}