// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry LD-6100 Web contributors
export type ManualLang = 'en' | 'zh' | 'ru'

export interface ManualTocItem {
  level: number
  id: string
  text: string
}

export interface ManualChapterSummary {
  slug: string
  order: number
  group: string
  title: Record<ManualLang, string>
  toc: Record<ManualLang, ManualTocItem[]>
}

export interface ManualIndex {
  chapters: ManualChapterSummary[]
}

interface ManualChapterBody {
  html: string
}

const indexCache = new Map<string, Promise<ManualIndex>>()
const chapterCache = new Map<string, Promise<ManualChapterBody>>()

function manualBase(): string {
  return `${import.meta.env.BASE_URL}manual/`
}

export function manualLangFor(locale: string): ManualLang {
  if (locale === 'zh-CN') return 'zh'
  if (locale === 'ru') return 'ru'
  return 'en'
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`manual request failed: ${res.status}`)
  return (await res.json()) as T
}

export function loadManualIndex(): Promise<ManualIndex> {
  const url = `${manualBase()}index.json`
  let pending = indexCache.get(url)
  if (!pending) {
    pending = fetchJson<ManualIndex>(url)
    indexCache.set(url, pending)
    pending.catch(() => indexCache.delete(url))
  }
  return pending
}

export function loadManualChapter(lang: ManualLang, slug: string): Promise<string> {
  const url = `${manualBase()}lang/${encodeURIComponent(slug)}.${lang}.json`
  let pending = chapterCache.get(url)
  if (!pending) {
    pending = fetchJson<ManualChapterBody>(url)
    chapterCache.set(url, pending)
    pending.catch(() => chapterCache.delete(url))
  }
  return pending.then((body) => body.html)
}

export function manualPath(slug: string): string {
  return slug === 'index' ? '/manual' : `/manual/${slug}`
}