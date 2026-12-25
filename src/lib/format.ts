// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Locale-aware formatting helpers (Intl.PluralRules/NumberFormat/DateTimeFormat), matching the upstream website rules:
// counts use plural forms, numbers are written in the page's language, dates use the visitor's time zone, and the
// footer build stamp is shown in UTC.
export const intlLocale = (locale: string): string => locale

export function formatNumber(value: number, locale: string, options?: Intl.NumberFormatOptions): string {
  try { return new Intl.NumberFormat(intlLocale(locale), options).format(value) } catch { return String(value) }
}

export function pluralCategory(value: number, locale: string): Intl.LDMLPluralRule {
  try { return new Intl.PluralRules(intlLocale(locale)).select(value) } catch { return value === 1 ? 'one' : 'other' }
}

export function formatDate(value: string | number | Date, locale: string, options?: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  try { return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium', timeStyle: 'short', ...options }).format(date) } catch { return date.toISOString() }
}

// The footer's build time is always UTC, as on radiofoundry.org ("2026-12-25 03:17 UTC").
export function formatUtcStamp(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}