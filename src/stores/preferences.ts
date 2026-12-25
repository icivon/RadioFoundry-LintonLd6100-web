// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { defineStore } from 'pinia'

export type LocaleCode = 'zh-CN' | 'en' | 'ru'
export type ThemeMode = 'light' | 'dark'

const LOCALE_KEY = 'rf-ld6100-locale'
const THEME_KEY = 'rf-ld6100-theme'

function initialLocale(): LocaleCode {
  const saved = localStorage.getItem(LOCALE_KEY)
  if (saved === 'zh-CN' || saved === 'en' || saved === 'ru') return saved
  const preferred = navigator.language.toLowerCase()
  if (preferred.startsWith('ru')) return 'ru'
  if (preferred.startsWith('en')) return 'en'
  return 'zh-CN'
}

function systemTheme(): ThemeMode {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function storedTheme(): ThemeMode | null {
  const saved = localStorage.getItem(THEME_KEY)
  return saved === 'dark' || saved === 'light' ? saved : null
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
      localStorage.setItem(LOCALE_KEY, locale)
      document.documentElement.lang = locale
    },
    applyTheme(theme: ThemeMode) {
      this.theme = theme
      document.documentElement.dataset.theme = theme
      localStorage.setItem(THEME_KEY, theme)
    },
    toggleTheme() {
      this.applyTheme(effectiveTheme() === 'dark' ? 'light' : 'dark')
    },
    refreshTheme() {
      this.theme = effectiveTheme()
    },
  },
})