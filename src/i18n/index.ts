// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import { createI18n } from 'vue-i18n'
import { messages } from './messages'
import { cpsExtra } from './cps-extra'
import { cpsTablesExtra } from './cps-tables'
import { flashExtra } from './flash-extra'
import { toolsExtra } from './tools-extra'
import { cpsKvExtra } from './cps-kv'
import { cpsIoExtra } from './cps-io'
import { initialLocale } from '../lib/locale'

for (const language of ['zh-CN', 'en', 'ru'] as const) {
  Object.assign(messages[language].cps, cpsExtra[language], cpsTablesExtra[language], cpsKvExtra[language], cpsIoExtra[language])
  Object.assign(messages[language].flash, flashExtra[language])
  Object.assign(messages[language].tools, toolsExtra[language])
}

const locale = initialLocale()
document.documentElement.lang = locale

export const i18n = createI18n({
  legacy: false,
  locale,
  fallbackLocale: 'en',
  messages,
})