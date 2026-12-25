// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { defineStore } from 'pinia'

export type LocaleCode = 'zh-CN' | 'en' | 'ru'

function initialLocale(): LocaleCode {
  const saved = localStorage.getItem('rf-ld6100-locale')
  if (saved === 'zh-CN' || saved === 'en' || saved === 'ru') return saved
  const preferred = navigator.language.toLowerCase()
  if (preferred.startsWith('ru')) return 'ru'
  if (preferred.startsWith('en')) return 'en'
  return 'zh-CN'
}

export const usePreferencesStore = defineStore('preferences', {
  state: () => ({ locale: initialLocale(), darkMode: false }),
  actions: {
    setLocale(locale: LocaleCode) {
      this.locale = locale
      localStorage.setItem('rf-ld6100-locale', locale)
      document.documentElement.lang = locale
    },
    toggleTheme() {
      this.darkMode = !this.darkMode
      document.documentElement.dataset.theme = this.darkMode ? 'dark' : 'light'
    },
  },
})
