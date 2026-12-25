// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { createI18n } from 'vue-i18n'
import { messages } from './messages'
import { cpsExtra } from './cps-extra'
import { cpsTablesExtra } from './cps-tables'
import { flashExtra } from './flash-extra'

for (const language of ['zh-CN', 'en', 'ru'] as const) {
  Object.assign(messages[language].cps, cpsExtra[language], cpsTablesExtra[language])
  Object.assign(messages[language].flash, flashExtra[language])
}

const saved = localStorage.getItem('rf-ld6100-locale')
const browser = navigator.language.toLowerCase()
const locale = saved === 'zh-CN' || saved === 'en' || saved === 'ru'
  ? saved
  : browser.startsWith('ru') ? 'ru' : browser.startsWith('en') ? 'en' : 'zh-CN'

document.documentElement.lang = locale

export const i18n = createI18n({
  legacy: false,
  locale,
  fallbackLocale: 'en',
  messages,
})
