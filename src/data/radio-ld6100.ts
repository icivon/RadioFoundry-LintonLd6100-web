// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Geometry of public/assets/ld6100.svg (viewBox 0 0 760 1320), matching what the upstream site build writes into
// data/radios.json as frame_geometry. Used to place the screen overlay, LED and key hints without hard-coded CSS
// percentages.

export interface Box { x: number; y: number; width: number; height: number }
export interface Circle { cx: number; cy: number; r: number }

export const LD6100_FRAME = {
  viewBox: { width: 760, height: 1320 },
  screen: { x: 200, y: 226, width: 360, height: 288 } satisfies Box,
  led: { cx: 148, cy: 158, r: 8 } satisfies Circle,
  keys: {
    sk1: { x: 42, y: 486, width: 48, height: 82 },
    ptt1: { x: 38, y: 588, width: 52, height: 158 },
    ptt2: { x: 670, y: 588, width: 52, height: 158 },
    vm: { x: 178, y: 752, width: 68, height: 68 },
    call: { x: 178, y: 842, width: 68, height: 68 },
    green: { x: 159, y: 956, width: 100, height: 60 },
    up: { x: 273, y: 956, width: 100, height: 60 },
    down: { x: 387, y: 956, width: 100, height: 60 },
    orange: { x: 501, y: 956, width: 100, height: 60 },
  } satisfies Record<string, Box>,
  // keys held for the factory update mode (boards/ld6100/board.toml [flash.bootloader] hold); the RadioFoundry
  // boot ROM route used by this page only needs a power cycle.
  factoryUpdateHold: ['sk1', 'ptt1', 'ptt2'] as const,
} as const

// Percentages relative to the SVG viewBox, for absolutely positioned overlays.
export const boxPercent = (b: Box, view = LD6100_FRAME.viewBox): Record<'left' | 'top' | 'width' | 'height', string> => ({
  left: `${(b.x / view.width) * 100}%`,
  top: `${(b.y / view.height) * 100}%`,
  width: `${(b.width / view.width) * 100}%`,
  height: `${(b.height / view.height) * 100}%`,
})

export const circlePercent = (c: Circle, view = LD6100_FRAME.viewBox): Record<'left' | 'top' | 'width' | 'height', string> => ({
  left: `${(c.cx / view.width) * 100}%`,
  top: `${(c.cy / view.height) * 100}%`,
  width: `${((c.r * 2) / view.width) * 100}%`,
  height: `${((c.r * 2) / view.height) * 100}%`,
})