// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { defineStore } from 'pinia'
import { initialLocale, saveLocale, type LocaleCode } from '../lib/locale'

export type { LocaleCode }
export type ThemeMode = 'light' | 'dark'

const THEME_KEY = 'rf-ld6100-theme'

function systemTheme(): ThemeMode {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function storedTheme(): ThemeMode | null {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    return saved === 'dark' || saved === 'light' ? saved : null
  } catch {
    return null
  }
}

function effectiveTheme(): ThemeMode {
  const applied = document.documentElement.dataset.theme
  if (applied === 'dark' || applied === 'light') return applied
  return systemTheme()
}

export const usePreferencesStore = defineStore('preferences', {
  state: () => ({ locale: initialLocale(), theme: (storedTheme() ?? systemTheme()) as ThemeMode }),
  actions: {
    setLocale(locale: LocaleCode) {
      this.locale = locale
      saveLocale(locale)
    },
    applyTheme(theme: ThemeMode) {
      this.theme = theme
      document.documentElement.dataset.theme = theme
      try { localStorage.setItem(THEME_KEY, theme) } catch { /* storage unavailable */ }
    },
    toggleTheme() {
      this.applyTheme(effectiveTheme() === 'dark' ? 'light' : 'dark')
    },
    refreshTheme() {
      this.theme = effectiveTheme()
    },
  },
})