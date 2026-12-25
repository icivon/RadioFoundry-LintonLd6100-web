// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Per-page document head: title, description, canonical, Open Graph/Twitter, and hreflang links for every language.
// Mirrors the upstream site: every page gets <link rel="alternate" hreflang> for each language plus x-default.
import { localePath, stripLocalePrefix, type LocaleCode } from './locale.ts'

const ORIGIN = ((import.meta as { env?: Record<string, string> }).env?.VITE_SITE_ORIGIN || 'https://icivon.github.io').replace(/\/$/, '')

export const PAGE_NAMES = ['home', 'features', 'manual', 'flash', 'cps', 'tools', 'screens', 'about'] as const
export type PageName = (typeof PAGE_NAMES)[number]

const OG_LOCALE: Record<LocaleCode, string> = { 'zh-CN': 'zh_CN', en: 'en_US', ru: 'ru_RU' }
const HREFLANG: Record<LocaleCode, string> = { 'zh-CN': 'zh-CN', en: 'en', ru: 'ru' }
export const LOCALES: LocaleCode[] = ['zh-CN', 'en', 'ru']

export function siteBase(): string {
  const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/'
  return base.endsWith('/') ? base : `${base}/`
}

export function pageRoutePath(page: PageName): string {
  return page === 'home' ? '/' : `/${page}`
}

export function absoluteUrl(locale: LocaleCode, path: string): string {
  const full = localePath(locale, stripLocalePrefix(path)).replace(/^\/+/, '')
  return `${ORIGIN}${siteBase()}${full}`
}

function setMeta(selector: string, attrs: Record<string, string>, create: () => HTMLElement): void {
  let el = document.head.querySelector(selector) as HTMLElement | null
  if (!el) { el = create(); document.head.appendChild(el) }
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
}

function metaTag(attr: 'name' | 'property', key: string, content: string): void {
  setMeta(`meta[${attr}="${key}"]`, { [attr]: key, content }, () => {
    const el = document.createElement('meta'); el.setAttribute(attr, key); return el
  })
}

function removeAll(selector: string): void {
  document.head.querySelectorAll(selector).forEach((el) => el.remove())
}

export interface PageHead {
  page: PageName | 'notFound'
  routePath: string
  locale: LocaleCode
  title: string
  description: string
}

export function applyPageHead({ page, routePath, locale, title, description }: PageHead): void {
  const siteTitle = 'Linton LD-6100 · RadioFoundry'
  const fullTitle = page === 'home' ? siteTitle : `${title} · ${siteTitle}`
  document.title = fullTitle
  document.documentElement.lang = locale
  metaTag('name', 'description', description)
  metaTag('property', 'og:site_name', 'RadioFoundry')
  metaTag('property', 'og:type', 'website')
  metaTag('property', 'og:title', fullTitle)
  metaTag('property', 'og:description', description)
  metaTag('name', 'twitter:card', 'summary_large_image')
  metaTag('name', 'twitter:title', fullTitle)
  metaTag('name', 'twitter:description', description)
  metaTag('property', 'og:locale', OG_LOCALE[locale])
  removeAll('meta[property="og:locale:alternate"]')
  for (const other of LOCALES) {
    if (other === locale) continue
    const el = document.createElement('meta')
    el.setAttribute('property', 'og:locale:alternate')
    el.setAttribute('content', OG_LOCALE[other])
    document.head.appendChild(el)
  }
  removeAll('link[rel="alternate"][hreflang]')
  if (page === 'notFound') {
    metaTag('name', 'robots', 'noindex')
    removeAll('link[rel="canonical"]')
    setMeta('meta[property="og:url"]', { property: 'og:url', content: absoluteUrl(locale, '/') }, () => {
      const el = document.createElement('meta'); el.setAttribute('property', 'og:url'); return el
    })
    return
  }
  setMeta('meta[name="robots"]', { name: 'robots', content: 'index,follow' }, () => {
    const el = document.createElement('meta'); el.setAttribute('name', 'robots'); return el
  })
  const canonical = absoluteUrl(locale, routePath)
  setMeta('link[rel="canonical"]', { rel: 'canonical', href: canonical }, () => {
    const el = document.createElement('link'); el.setAttribute('rel', 'canonical'); return el
  })
  metaTag('property', 'og:url', canonical)
  const pagePath = pageRoutePath(page)
  for (const other of LOCALES) {
    const link = document.createElement('link')
    link.setAttribute('rel', 'alternate')
    link.setAttribute('hreflang', HREFLANG[other])
    link.setAttribute('href', absoluteUrl(other, pagePath))
    document.head.appendChild(link)
  }
  const xDefault = document.createElement('link')
  xDefault.setAttribute('rel', 'alternate')
  xDefault.setAttribute('hreflang', 'x-default')
  xDefault.setAttribute('href', absoluteUrl('zh-CN', pagePath))
  document.head.appendChild(xDefault)
}