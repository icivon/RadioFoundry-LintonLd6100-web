// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Writes / checks the public JSON data files and generated radio frame/boot SVGs from their single sources:
//   src/data/screens.ts        -> public/data/screens.json
//   src/data/radio-ld6100.ts   -> public/data/radios.json, public/assets/ld6100-frame.svg, public/assets/ld6100-boot.svg
// Usage: node --experimental-strip-types scripts/build-data.mjs [--check]
// Builds fail on drift when --check is passed (used by npm run check:site and CI).
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { screensData, SCREENS, SCREEN_SCALES, SCREEN_WIDTH, SCREEN_HEIGHT } from '../src/data/screens.ts'
import { LD6100_FRAME } from '../src/data/radio-ld6100.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const check = process.argv.includes('--check')
const problems = []
const writes = []

const json = (value) => JSON.stringify(value, null, 2) + '\n'
const pct = (value, total) => +(value / total * 100).toFixed(3)

function frameGeometry() {
  const view = LD6100_FRAME.viewBox
  const box = (b) => ({
    x: b.x, y: b.y, width: b.width, height: b.height,
    percent: { left: pct(b.x, view.width), top: pct(b.y, view.height), width: pct(b.width, view.width), height: pct(b.height, view.height) },
  })
  const led = {
    cx: LD6100_FRAME.led.cx, cy: LD6100_FRAME.led.cy, r: LD6100_FRAME.led.r,
    percent: {
      left: pct(LD6100_FRAME.led.cx - LD6100_FRAME.led.r, view.width),
      top: pct(LD6100_FRAME.led.cy - LD6100_FRAME.led.r, view.height),
      width: pct(LD6100_FRAME.led.r * 2, view.width),
      height: pct(LD6100_FRAME.led.r * 2, view.height),
    },
  }
  return {
    viewBox: [view.width, view.height],
    aspect: +(view.width / view.height).toFixed(4),
    screen: box(LD6100_FRAME.screen),
    led,
    keys: Object.fromEntries(Object.entries(LD6100_FRAME.keys).map(([name, b]) => [name, box(b)])),
  }
}

function radiosJson() {
  return {
    radios: [{
      id: 'ld6100',
      name: 'Linton LD-6100',
      image: 'assets/ld6100.svg',
      frame_image: 'assets/ld6100-frame.svg',
      boot_image: 'assets/ld6100-boot.svg',
      frame_geometry: frameGeometry(),
      factory_update_hold: [...LD6100_FRAME.factoryUpdateHold],
      gallery: 'ld6100',
    }],
  }
}

async function produce() {
  const dataDir = join(root, 'public', 'data')
  writes.push([join(dataDir, 'screens.json'), json(screensData())])
  writes.push([join(dataDir, 'radios.json'), json(radiosJson())])
  const srcSvg = await readFile(join(root, 'public', 'assets', 'ld6100.svg'), 'utf8')
  const screenRect = /<rect id="screen"[^>]*\/>/
  if (!screenRect.test(srcSvg)) throw new Error('ld6100.svg: missing <rect id="screen">')
  writes.push([join(root, 'public', 'assets', 'ld6100-frame.svg'), srcSvg])
  const png = await readFile(join(root, 'public', 'assets', 'home_dmr.png'))
  const s = LD6100_FRAME.screen
  const bootImage = `<image id="boot-screen" x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" preserveAspectRatio="none" href="data:image/png;base64,${png.toString('base64')}"/>`
  writes.push([join(root, 'public', 'assets', 'ld6100-boot.svg'), srcSvg.replace(screenRect, `<rect id="screen-black" x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="#000"/>${bootImage}`)])
}

async function checkAll() {
  for (const [file, expected] of writes) {
    const actual = existsSync(file) ? await readFile(file, 'utf8') : null
    if (actual !== expected) problems.push(`${file.replace(root + '\\', '').replace(root + '/', '')} is out of date (run npm run data:build)`)
  }
  // Screenshot copies: every screen must exist at each whole-number scale with the exact pixel dimensions.
  for (const screen of SCREENS) {
    for (const scale of SCREEN_SCALES) {
      const file = join(root, 'public', 'assets', 'screens', `${scale}x`, `${screen.id}.png`)
      if (!existsSync(file)) { problems.push(`missing screenshot copy: ${file}`); continue }
      const png = await readFile(file)
      const signature = png.subarray(0, 8).toString('hex')
      if (signature !== '89504e470d0a1a0a') { problems.push(`not a PNG: ${file}`); continue }
      const width = png.readUInt32BE(16)
      const height = png.readUInt32BE(20)
      if (width !== SCREEN_WIDTH * scale || height !== SCREEN_HEIGHT * scale) {
        problems.push(`${file} is ${width}×${height}, expected ${SCREEN_WIDTH * scale}×${SCREEN_HEIGHT * scale}`)
      }
    }
  }
  // Pointed-at local assets must exist (screens, frame images, data files).
  for (const name of ['screens.json', 'radios.json', 'releases.json', 'site.json']) {
    if (!existsSync(join(root, 'public', 'data', name))) problems.push(`missing public/data/${name}`)
  }
  for (const name of ['ld6100.svg', 'ld6100-frame.svg', 'ld6100-boot.svg', 'icon.svg']) {
    if (!existsSync(join(root, 'public', 'assets', name))) problems.push(`missing public/assets/${name}`)
  }
  const dataFiles = await readdir(join(root, 'public', 'data'))
  for (const name of dataFiles.filter((n) => n.endsWith('.json'))) {
    try { JSON.parse(await readFile(join(root, 'public', 'data', name), 'utf8')) } catch (e) { problems.push(`public/data/${name}: ${e.message}`) }
  }
}

await produce()
if (check) await checkAll()
else for (const [file, content] of writes) await writeFile(file, content)
if (check && problems.length) {
  console.error('Site data check failed:')
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log(check ? 'Site data and screenshot copies: OK' : `Wrote ${writes.length} data/asset files`)