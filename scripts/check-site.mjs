// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Strict site checks (the counterpart of the upstream `build.py --strict`): fails on hard-coded colours, dead local
// links, missing screenshots pages, bad radio image keys, or incomplete page metadata. Run with:
//   node --experimental-strip-types scripts/check-site.mjs
import { readFile, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { messages } from '../src/i18n/messages.ts'
import { screensData, SCREENS, SCREEN_GROUPS } from '../src/data/screens.ts'
import { LD6100_FRAME } from '../src/data/radio-ld6100.ts'

const PAGE_NAMES = ['home', 'features', 'manual', 'flash', 'cps', 'tools', 'screens', 'about']

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const rel = (file) => relative(root, file).replaceAll('\\', '/')

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await walk(full, out)
    else out.push(full)
  }
  return out
}

// 1) All visual colours live in tokens.css: style.css and Vue components must not hard-code hex colours.
for (const file of [join(root, 'src/style.css'), ...(await walk(join(root, 'src'))).filter((f) => f.endsWith('.vue'))]) {
  const text = await readFile(file, 'utf8')
  const hits = [...text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0])
  if (hits.length) problems.push(`${rel(file)}: hard-coded colour(s) ${[...new Set(hits)].join(', ')} (use a token from src/styles/tokens.css)`)
}

// 2) Local links in index.html point at files that exist.
const indexHtml = await readFile(join(root, 'index.html'), 'utf8')
for (const match of indexHtml.matchAll(/(?:href|src)="(\/[^"]+)"/g)) {
  const url = match[1].split(/[?#]/)[0]
  if (url === '/') continue
  const local = url.startsWith('/src/') ? join(root, url.slice(1)) : join(root, 'public', url.slice(1))
  if (!existsSync(local)) problems.push(`index.html links to missing local file: ${url}`)
}

// 3) No static internal links that would drop the /en or /ru language prefix.
const vueFiles = (await walk(join(root, 'src'))).filter((f) => f.endsWith('.vue') || f.endsWith('.ts'))
const pagePaths = new Set(['/', ...PAGE_NAMES.filter((n) => n !== 'home').map((n) => `/${n}`)])
for (const file of vueFiles) {
  const text = await readFile(file, 'utf8')
  for (const match of text.matchAll(/(?:\bto|\bhref)="(\/[^"]*)"/g)) {
    const target = match[1]
    if (!pagePaths.has(target)) problems.push(`${rel(file)}: static internal link "${target}" must use localePath()`)
  }
}

// 4) Every page has a component and metadata in all three languages.
for (const page of [...PAGE_NAMES, 'notFound']) {
  const component = join(root, 'src/pages', page === 'notFound' ? 'NotFoundPage.vue' : `${page[0].toUpperCase()}${page.slice(1)}Page.vue`)
  if (!existsSync(component)) problems.push(`missing page component: ${rel(component)}`)
  for (const lang of ['zh-CN', 'en', 'ru']) {
    const meta = messages[lang]?.meta?.[page]
    if (!meta?.title || !meta?.description) problems.push(`messages.${lang}.meta.${page} is missing title/description`)
  }
  if (!messages['zh-CN']?.notFound) problems.push('messages.notFound is missing')
}
for (const lang of ['zh-CN', 'en', 'ru']) {
  for (const page of ['home', 'features', 'manual', 'flash', 'cps', 'tools', 'screens', 'about']) {
    if (!messages[lang]?.[page]) problems.push(`messages.${lang}.${page} is missing`)
  }
}

// 5) Screenshot data and public data files: every shot has a caption in each language and a group.
const allShots = screensData()
for (const group of SCREEN_GROUPS) {
  if (!allShots.groups.some((g) => g.id === group.id)) problems.push(`screens.json is missing group ${group.id}`)
}
for (const shot of SCREENS) {
  for (const lang of ['zh-CN', 'en', 'ru']) {
    if (!messages[lang]?.screens?.[shot.caption]) problems.push(`messages.${lang}.screens.${shot.caption} is missing (screen ${shot.id})`)
  }
}
for (const name of ['screens.json', 'radios.json', 'releases.json', 'site.json']) {
  const file = join(root, 'public/data', name)
  if (!existsSync(file)) { problems.push(`missing data file public/data/${name}`); continue }
  try { JSON.parse(await readFile(file, 'utf8')) } catch (e) { problems.push(`public/data/${name}: ${e.message}`) }
}
const screensJson = JSON.parse(await readFile(join(root, 'public/data/screens.json'), 'utf8'))
if (JSON.stringify(screensJson) !== JSON.stringify(allShots)) problems.push('public/data/screens.json is out of date (run npm run data:build)')
const releases = JSON.parse(await readFile(join(root, 'public/data/releases.json'), 'utf8'))
for (const entry of releases.releases ?? []) {
  for (const which of ['image', 'manifest']) {
    if (!entry[which] || !existsSync(join(root, 'public', entry[which]))) problems.push(`releases.json ${which} is missing: ${entry[which]}`)
  }
}

// 6) Radio illustration keys: every geometry key has an id in the SVG, and the screen rectangle matches the frame data.
const radioSvg = await readFile(join(root, 'public/assets/ld6100.svg'), 'utf8')
for (const name of Object.keys(LD6100_FRAME.keys)) {
  if (!radioSvg.includes(`id="key-${name}"`)) problems.push(`public/assets/ld6100.svg: missing key-${name}`)
}
const screenTag = /<rect id="screen"[^>]*>/.exec(radioSvg)?.[0] ?? ''
for (const attr of ['x', 'y', 'width', 'height']) {
  if (!screenTag.includes(`${attr}="${LD6100_FRAME.screen[attr]}"`)) problems.push(`public/assets/ld6100.svg: #screen ${attr} does not match LD6100_FRAME.screen`)
}
if (!radioSvg.includes('id="led"')) problems.push('public/assets/ld6100.svg: missing led')
for (const generated of ['public/assets/ld6100-frame.svg', 'public/assets/ld6100-boot.svg']) {
  if (!existsSync(join(root, generated))) problems.push(`missing generated asset ${generated}`)
}

// 7) Files referenced by the deploy/404 setup exist once built are not checked here; the vite build runs after this.
if (problems.length) {
  console.error(`Strict site check failed with ${problems.length} problem(s):`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log('Strict site check: OK')