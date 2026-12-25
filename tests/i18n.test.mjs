// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import test from 'node:test'
import assert from 'node:assert/strict'
import { messages } from '../src/i18n/messages.ts'
import { cpsExtra } from '../src/i18n/cps-extra.ts'
import { cpsTablesExtra } from '../src/i18n/cps-tables.ts'
import { flashExtra } from '../src/i18n/flash-extra.ts'

const LANGS = ['zh-CN', 'en', 'ru']
const ALLOW_CJK = new Set(['about.zh'])

function merged(lang) {
  return {
    ...messages[lang],
    cps: { ...messages[lang].cps, ...cpsExtra[lang], ...cpsTablesExtra[lang] },
    flash: { ...messages[lang].flash, ...flashExtra[lang] },
  }
}

function flatten(value, prefix = '', out = {}) {
  for (const [key, entry] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) flatten(entry, path, out)
    else out[path] = entry
  }
  return out
}

const tables = Object.fromEntries(LANGS.map((lang) => [lang, flatten(merged(lang))]))

function placeholders(text) {
  return [...String(text).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]).sort().join(',')
}

test('i18n: all three languages define the same keys with non-empty strings', () => {
  const base = Object.keys(tables['zh-CN']).sort()
  for (const lang of LANGS) {
    const keys = Object.keys(tables[lang]).sort()
    const missing = base.filter((key) => !(key in tables[lang]))
    const extra = keys.filter((key) => !(key in tables['zh-CN']))
    assert.deepEqual(missing, [], `${lang} is missing keys`)
    assert.deepEqual(extra, [], `${lang} has extra keys`)
    for (const key of keys) {
      const value = tables[lang][key]
      assert.equal(typeof value, 'string', `${lang} ${key} must be a string`)
      assert.ok(value.trim().length > 0, `${lang} ${key} is empty`)
    }
  }
})

// A plural message uses vue-i18n's "form | form" syntax. Every branch must keep the same placeholders as the
// Chinese message (a branch may repeat the count placeholder, which is fine).
function placeholderSet(text) {
  const forms = String(text).split('|').map((form) => form.trim())
  assert.ok(forms.every((form) => form.length > 0), `empty plural form in: ${text}`)
  return [...new Set(forms.map(placeholders))].sort().join(' / ')
}

test('i18n: placeholders match across languages', () => {
  for (const key of Object.keys(tables['zh-CN'])) {
    const expected = placeholderSet(tables['zh-CN'][key])
    for (const lang of ['en', 'ru']) {
      assert.equal(placeholderSet(tables[lang][key]), expected, `${lang} ${key} placeholders differ from zh-CN`)
    }
  }
})

test('i18n: English and Russian values contain no untranslated CJK text', () => {
  for (const lang of ['en', 'ru']) {
    for (const [key, value] of Object.entries(tables[lang])) {
      if (ALLOW_CJK.has(key)) continue
      assert.ok(!/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/.test(value), `${lang} ${key} contains CJK text: ${value}`)
    }
  }
})