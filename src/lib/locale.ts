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

// Default is Chinese at the site root; English and Russian live under /en/ and /ru/ (upstream language paths, with the
// site's default language kept at the root as x-default).
export const LOCALE_PREFIX: Record<LocaleCode, string> = { 'zh-CN': '', en: '/en', ru: '/ru' }

export function normalizeLocaleParam(raw: string | null | undefined): LocaleCode | null {
  if (!raw) return null
  const lower = raw.toLowerCase()
  if (lower === 'zh' || lower === 'zh-cn') return 'zh-CN'
  return lower === 'en' || lower === 'ru' ? lower : null
}

// Strip a /en or /ru (or legacy /zh) prefix from a router path (the router base is already removed by vue-router).
export function stripLocalePrefix(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`
  const match = /^\/(en|ru|zh)(?=\/|$)/i.exec(clean)
  if (!match) return clean || '/'
  const rest = clean.slice(match[0].length)
  return rest ? (rest.startsWith('/') ? rest : `/${rest}`) : '/'
}

export function localeFromPath(path: string): LocaleCode | null {
  const match = /^\/(en|ru)(?=\/|$)/i.exec(path)
  if (!match) return null
  return match[1].toLowerCase() === 'en' ? 'en' : 'ru'
}

export function hasLocalePrefix(path: string): boolean {
  return /^\/(en|ru|zh)(?=\/|$)/i.test(path)
}

// The URL for a page path (e.g. "/" or "/flash") in a language: Chinese at the root, others under /en and /ru.
export function localePath(locale: LocaleCode, path = '/'): string {
  const base = stripLocalePrefix(path)
  const prefix = LOCALE_PREFIX[locale]
  if (!prefix) return base
  return base === '/' ? `${prefix}/` : `${prefix}${base}`
}

// ?lang=zh-CN|en|ru on an old link still works and is saved as the visitor's choice.
export function localeFromUrl(search?: string): LocaleCode | null {
  try {
    const raw = new URLSearchParams(search ?? location.search).get('lang')
    return normalizeLocaleParam(raw)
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