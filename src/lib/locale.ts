// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
export type LocaleCode = 'zh-CN' | 'en' | 'ru'

export const LOCALE_KEY = 'rf-ld6100-locale'
export const LANG_HINT_KEY = 'rf-ld6100-langhint-dismissed'

export function isLocaleCode(value: string | null | undefined): value is LocaleCode {
  return value === 'zh-CN' || value === 'en' || value === 'ru'
}

export function storedLocale(): LocaleCode | null {
  try {
    const saved = localStorage.getItem(LOCALE_KEY)
    return isLocaleCode(saved) ? saved : null
  } catch {
    return null
  }
}

// ?lang=zh-CN|en|ru on the URL wins (used by the hreflang links) and is saved as the visitor's choice.
export function localeFromUrl(search?: string): LocaleCode | null {
  try {
    const raw = new URLSearchParams(search ?? location.search).get('lang')
    if (raw === 'zh' || raw === 'zh-cn' || raw === 'zh-CN') return 'zh-CN'
    const lower = raw?.toLowerCase()
    if (lower === 'en' || lower === 'ru') return lower
    return null
  } catch {
    return null
  }
}

// Default is Chinese; the browser language never changes the locale by itself, it only drives the dismissible hint.
export function initialLocale(): LocaleCode {
  const fromUrl = localeFromUrl()
  if (fromUrl) {
    try { localStorage.setItem(LOCALE_KEY, fromUrl) } catch { /* storage unavailable */ }
    return fromUrl
  }
  return storedLocale() ?? 'zh-CN'
}

export function browserSuggestedLocale(): LocaleCode {
  const preferred = (typeof navigator !== 'undefined' ? navigator.language : 'zh-CN').toLowerCase()
  if (preferred.startsWith('ru')) return 'ru'
  if (preferred.startsWith('en')) return 'en'
  return 'zh-CN'
}

export function saveLocale(locale: LocaleCode): void {
  try { localStorage.setItem(LOCALE_KEY, locale) } catch { /* storage unavailable */ }
  document.documentElement.lang = locale
}

export function langHintDismissed(): boolean {
  try { return localStorage.getItem(LANG_HINT_KEY) === '1' } catch { return true }
}

export function dismissLangHint(): void {
  try { localStorage.setItem(LANG_HINT_KEY, '1') } catch { /* storage unavailable */ }
}