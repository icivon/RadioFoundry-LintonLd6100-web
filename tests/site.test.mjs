// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import {
  hasLocalePrefix, localeFromPath, localePath, normalizeLocaleParam, stripLocalePrefix,
} from '../src/lib/locale.ts'
import { formatNumber, formatUtcStamp, pluralCategory } from '../src/lib/format.ts'
import { absoluteUrl, pageRoutePath } from '../src/lib/seo.ts'
import { SCREEN_GROUPS, SCREENS, SCREEN_SCALES, screenSrc, screensData } from '../src/data/screens.ts'
import { LD6100_FRAME } from '../src/data/radio-ld6100.ts'

test('locale paths: Chinese at the root, English /en and Russian /ru, legacy prefixes stripped', () => {
  assert.equal(localePath('zh-CN', '/'), '/')
  assert.equal(localePath('zh-CN', '/flash'), '/flash')
  assert.equal(localePath('en', '/'), '/en/')
  assert.equal(localePath('en', '/flash'), '/en/flash')
  assert.equal(localePath('ru', '/flash'), '/ru/flash')
  assert.equal(localePath('en', '/en/flash'), '/en/flash')
  assert.equal(localePath('zh-CN', '/ru/flash'), '/flash')
  assert.equal(stripLocalePrefix('/en'), '/')
  assert.equal(stripLocalePrefix('/en/'), '/')
  assert.equal(stripLocalePrefix('/ru/manual'), '/manual')
  assert.equal(stripLocalePrefix('/features'), '/features')
  assert.equal(localeFromPath('/en/features'), 'en')
  assert.equal(localeFromPath('/ru'), 'ru')
  assert.equal(localeFromPath('/features'), null)
  assert.equal(localeFromPath('/english'), null)
  assert.equal(hasLocalePrefix('/zh/flash'), true)
  assert.equal(hasLocalePrefix('/flash'), false)
  assert.equal(normalizeLocaleParam('zh-CN'), 'zh-CN')
  assert.equal(normalizeLocaleParam('zh'), 'zh-CN')
  assert.equal(normalizeLocaleParam('EN'), 'en')
  assert.equal(normalizeLocaleParam('de'), null)
  for (const locale of ['zh-CN', 'en', 'ru']) {
    for (const page of ['home', 'features', 'manual', 'flash', 'cps', 'tools', 'screens', 'about']) {
      assert.equal(localeFromPath(localePath(locale, pageRoutePath(page))), locale === 'zh-CN' ? null : locale)
    }
  }
})

test('per-page URLs and hreflang targets are language specific', () => {
  const origin = 'https://icivon.github.io'
  assert.equal(pageRoutePath('home'), '/')
  assert.equal(pageRoutePath('flash'), '/flash')
  assert.equal(absoluteUrl('zh-CN', '/flash'), `${origin}/flash`)
  assert.equal(absoluteUrl('en', '/flash'), `${origin}/en/flash`)
  assert.equal(absoluteUrl('ru', '/'), `${origin}/ru/`)
})

test('plural rules and localized numbers/dates follow the page language', () => {
  assert.equal(pluralCategory(1, 'en'), 'one')
  assert.equal(pluralCategory(2, 'en'), 'other')
  assert.equal(pluralCategory(1, 'ru'), 'one')
  assert.equal(pluralCategory(2, 'ru'), 'few')
  assert.equal(pluralCategory(5, 'ru'), 'many')
  assert.equal(formatNumber(1234.5, 'en', { minimumFractionDigits: 1 }), '1,234.5')
  assert.match(formatNumber(1234.5, 'ru', { minimumFractionDigits: 1 }), /^1[\s\u00a0]234,5$/)
  assert.equal(formatNumber(1234, 'zh-CN'), '1,234')
  assert.equal(formatUtcStamp('2026-12-25T03:17:45.000Z'), '2026-12-25 03:17 UTC')
})

test('screens single source: groups, scales, captions and public/data/screens.json agree', async () => {
  assert.deepEqual(SCREEN_GROUPS.map((g) => g.id), ['home', 'menu', 'diagnostics'])
  assert.deepEqual([...SCREEN_SCALES], [1, 2, 4])
  assert.ok(SCREENS.every((s) => SCREEN_GROUPS.some((g) => g.id === s.group)))
  const data = screensData()
  assert.equal(data.width, 160)
  assert.equal(data.height, 128)
  assert.equal(data.screens.length, SCREENS.length)
  assert.equal(data.screens[0].files['4x'], screenSrc(SCREENS[0].id, 4))
  assert.deepEqual(data.screens[0].files, { '1x': 'assets/screens/1x/home_dmr.png', '2x': 'assets/screens/2x/home_dmr.png', '4x': 'assets/screens/4x/home_dmr.png' })
  const onDisk = JSON.parse(await readFile(new URL('../public/data/screens.json', import.meta.url), 'utf8'))
  assert.deepEqual(onDisk, data)
  for (const screen of SCREENS) {
    for (const scale of SCREEN_SCALES) {
      const png = await readFile(new URL(`../public/assets/screens/${scale}x/${screen.id}.png`, import.meta.url))
      assert.equal(png.readUInt32BE(16), 160 * scale, `${screen.id} ${scale}x width`)
      assert.equal(png.readUInt32BE(20), 128 * scale, `${screen.id} ${scale}x height`)
    }
  }
})

test('radio frame data: generated radios.json, frame SVG and boot SVG carry the LD-6100 geometry', async () => {
  const radios = JSON.parse(await readFile(new URL('../public/data/radios.json', import.meta.url), 'utf8'))
  const radio = radios.radios[0]
  assert.equal(radio.id, 'ld6100')
  assert.equal(radio.frame_image, 'assets/ld6100-frame.svg')
  assert.equal(radio.boot_image, 'assets/ld6100-boot.svg')
  assert.deepEqual(radio.frame_geometry.viewBox, [LD6100_FRAME.viewBox.width, LD6100_FRAME.viewBox.height])
  assert.equal(typeof radio.frame_geometry.keys.sk1.percent.left, 'number')
  assert.ok(radio.frame_geometry.keys.sk1.percent.left > 0 && radio.frame_geometry.keys.sk1.percent.left < 100)
  assert.deepEqual(radio.factory_update_hold, [...LD6100_FRAME.factoryUpdateHold])
  const boot = await readFile(new URL('../public/assets/ld6100-boot.svg', import.meta.url), 'utf8')
  assert.ok(boot.includes('id="boot-screen"'))
  assert.ok(boot.includes('data:image/png;base64,'))
  const frame = await readFile(new URL('../public/assets/ld6100-frame.svg', import.meta.url), 'utf8')
  assert.ok(frame.includes('id="screen"'))
  assert.ok(!frame.includes('id="boot-screen"'))
})

test('manual bundle: user manual chapters, language files and images exist', async () => {
  const index = JSON.parse(await readFile(new URL('../public/manual/index.json', import.meta.url), 'utf8'))
  assert.equal(index.chapters.length, 23)
  assert.equal(index.chapters[0].slug, 'index')
  assert.ok(index.chapters.some((chapter) => chapter.slug === '06-home-screen'))
  assert.ok(index.chapters.some((chapter) => chapter.slug === '23-radios'))
  for (const removed of ['18-moving-from-stock-md380', '19-moving-from-stock-dm32']) {
    assert.ok(!index.chapters.some((chapter) => chapter.slug === removed), `${removed} must stay out of the LD-6100 manual`)
    for (const lang of ['en', 'zh', 'ru']) {
      await assert.rejects(stat(new URL(`../public/manual/lang/${removed}.${lang}.json`, import.meta.url)))
    }
  }
  let imageCount = 0
  for (const chapter of index.chapters) {
    assert.ok(chapter.title.en && chapter.title.zh && chapter.title.ru, `${chapter.slug} title`)
    assert.ok(Array.isArray(chapter.toc.en) && Array.isArray(chapter.toc.zh) && Array.isArray(chapter.toc.ru), `${chapter.slug} toc`)
    assert.deepEqual(chapter.toc.ru.map((item) => item.id), chapter.toc.en.map((item) => item.id), `${chapter.slug} Russian TOC ids`)
    for (const lang of ['en', 'zh', 'ru']) {
      const body = JSON.parse(await readFile(new URL(`../public/manual/lang/${chapter.slug}.${lang}.json`, import.meta.url), 'utf8'))
      assert.ok(body.html.length > 100, `${chapter.slug}.${lang} html`)
      if (lang === 'ru') assert.match(body.html, /[\u0400-\u04FF]/, `${chapter.slug}.ru contains Cyrillic text`)
      assert.ok(!/(?:href|src|data-more)="\.\.?\//.test(body.html), `${chapter.slug}.${lang} still has a relative asset link`)
      assert.ok(!/<abbr class="https?:\/\//.test(body.html), `${chapter.slug}.${lang} has a malformed glossary abbr`)
      assert.ok(!/moving-from-stock|moving-from-the-stock-firmware/i.test(body.html), `${chapter.slug}.${lang} still links stock migration docs`)
      for (const match of body.html.matchAll(/src="\/manual\/assets\/([^"]+)"/g)) {
        await stat(new URL(`../public/manual/assets/${match[1]}`, import.meta.url))
        imageCount += 1
      }
    }
  }
  assert.ok(imageCount > 100, 'manual chapters reference screenshots')
})