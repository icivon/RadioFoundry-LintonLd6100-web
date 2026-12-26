// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { createRouter, createWebHistory } from 'vue-router'
import { hasLocalePrefix, localeFromPath, localePath, normalizeLocaleParam, storedLocale, stripLocalePrefix } from '../lib/locale'

const pages = [
  { path: '', name: 'home', component: () => import('../pages/HomePage.vue') },
  { path: 'features', name: 'features', component: () => import('../pages/FeaturesPage.vue') },
  { path: 'manual', name: 'manual', component: () => import('../pages/ManualPage.vue') },
  { path: 'flash', name: 'flash', component: () => import('../pages/FlashPage.vue') },
  { path: 'cps', name: 'cps', component: () => import('../pages/CpsPage.vue') },
  { path: 'tools', name: 'tools', component: () => import('../pages/ToolsPage.vue') },
  { path: 'screens', name: 'screens', component: () => import('../pages/ScreensPage.vue') },
  { path: 'about', name: 'about', component: () => import('../pages/AboutPage.vue') },
] as const

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    // Chinese at the root (x-default); English and Russian under /en/ and /ru/, as on radiofoundry.org.
    ...pages.map((page) => ({
      path: page.path ? `/:lang(en|ru)?/${page.path}` : '/:lang(en|ru)?',
      name: page.name,
      component: page.component,
    })),
    {
      path: '/:lang(en|ru)?/manual/:chapter',
      name: 'manual-chapter',
      component: () => import('../pages/ManualPage.vue'),
    },
    { path: '/:pathMatch(.*)*', name: 'notFound', component: () => import('../pages/NotFoundPage.vue') },
  ],
})

router.beforeEach((to) => {
  const rawLang = Array.isArray(to.query.lang) ? to.query.lang[0] : to.query.lang
  if (typeof rawLang === 'string') {
    const locale = normalizeLocaleParam(rawLang)
    if (locale) {
      const query = { ...to.query }
      delete query.lang
      return { path: localePath(locale, stripLocalePrefix(to.path)), query, hash: to.hash, replace: true }
    }
  }
  // Old /zh/... links go to the root language tree.
  if (/^\/zh(?=\/|$)/i.test(to.path)) {
    return { path: localePath('zh-CN', stripLocalePrefix(to.path)), query: to.query, hash: to.hash, replace: true }
  }
  // A saved language other than Chinese sends a prefixed visit; an unprefixed URL remains the Chinese default.
  if (to.name !== 'notFound' && !hasLocalePrefix(to.path) && localeFromPath(to.path) === null) {
    const saved = storedLocale()
    if (saved && saved !== 'zh-CN') {
      return { path: localePath(saved, to.path), query: to.query, hash: to.hash, replace: true }
    }
  }
  return true
})