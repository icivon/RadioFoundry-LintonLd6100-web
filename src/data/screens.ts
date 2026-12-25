// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The LD-6100 screenshot gallery. The site build writes the same list to public/data/screens.json (single source:
// scripts/build-data.mjs reads this file), and the scaled copies under public/assets/screens/<n>x/ are whole-number
// multiples of the 160×128 panel, as on radiofoundry.org, so pixels stay even at fractional device pixel ratios.
export type ScreenGroupId = 'home' | 'menu' | 'diagnostics'

export interface ScreenGroup {
  id: ScreenGroupId
  labelKey: 'groupHome' | 'groupMenu' | 'groupDiagnostics'
}

export interface ScreenEntry {
  id: string
  caption: string
  group: ScreenGroupId
  // A shot in another highlight colour or theme (e.g. "<name>__blue") is only shown when the visitor ticks
  // "Also show other highlight colours and themes", like the upstream Screenshots page.
  otherTheme?: string
}

export const SCREEN_GROUPS: ScreenGroup[] = [
  { id: 'home', labelKey: 'groupHome' },
  { id: 'menu', labelKey: 'groupMenu' },
  { id: 'diagnostics', labelKey: 'groupDiagnostics' },
]

export const SCREENS: ScreenEntry[] = [
  { id: 'home_dmr', caption: 'homeDmr', group: 'home' },
  ...['night', 'light', 'high_contrast', 'red', 'yellow', 'light_blue'].map((theme) => ({
    id: `home_dmr__${theme}`, caption: 'homeDmr', group: 'home' as const, otherTheme: theme,
  })),
  { id: 'home_fm', caption: 'homeFm', group: 'home' },
  { id: 'channels', caption: 'channels', group: 'menu' },
  ...['night', 'light', 'high_contrast', 'red', 'yellow', 'light_blue'].map((theme) => ({
    id: `channels__${theme}`, caption: 'channels', group: 'menu' as const, otherTheme: theme,
  })),
  { id: 'contacts', caption: 'contacts', group: 'menu' },
  { id: 'satellite', caption: 'satellite', group: 'menu' },
  { id: 'settings', caption: 'settings', group: 'menu' },
  { id: 'zone_offer', caption: 'zones', group: 'menu' },
  { id: 'diagnostics', caption: 'diagnostics', group: 'diagnostics' },
  { id: 'about', caption: 'about', group: 'diagnostics' },
  { id: 'crash_log', caption: 'crashLog', group: 'diagnostics' },
]

export const SCREEN_WIDTH = 160
export const SCREEN_HEIGHT = 128
export const SCREEN_SCALES = [1, 2, 4] as const

export const screenSrc = (id: string, scale: number): string => `assets/screens/${scale}x/${id}.png`

export const screensData = () => ({
  gallery: 'ld6100',
  width: SCREEN_WIDTH,
  height: SCREEN_HEIGHT,
  scales: [...SCREEN_SCALES],
  groups: SCREEN_GROUPS.map((group) => ({ id: group.id, label: group.labelKey })),
  screens: SCREENS.map((screen) => ({
    id: screen.id,
    group: screen.group,
    caption: screen.caption,
    ...(screen.otherTheme ? { otherTheme: screen.otherTheme } : {}),
    files: Object.fromEntries(SCREEN_SCALES.map((scale) => [`${scale}x`, screenSrc(screen.id, scale)])),
  })),
})