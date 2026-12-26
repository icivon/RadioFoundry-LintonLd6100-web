// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Fetch the AMSAT daily TLE bulletin and save it as a same-origin snapshot for the website.
// AMSAT does not send CORS headers, so the browser cannot fetch the live URL directly. GitHub Actions
// refreshes this snapshot before each build (including the daily scheduled deployment).
// Usage: node scripts/sync-amsat-tle.mjs [--url URL] [--out FILE] [--allow-stale]

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const AMSAT_TLE_URL = 'https://www.amsat.org/tle/daily-bulletin.txt'
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

export function countAmsatTleRecords(text) {
  if (typeof text !== 'string') throw new Error('AMSAT bulletin is empty')
  const line1 = text.match(/^1 \d{5}/gm)?.length || 0
  const line2 = text.match(/^2 \d{5}/gm)?.length || 0
  if (line1 < 10 || line1 !== line2) {
    throw new Error(`AMSAT bulletin is not a TLE catalogue (line 1: ${line1}, line 2: ${line2})`)
  }
  return line1
}

export async function syncAmsatTle({
  url = opt('--url', process.env.AMSAT_TLE_URL || AMSAT_TLE_URL),
  outFile = opt('--out', join(root, 'public', 'data', 'amsat-daily-bulletin.txt')),
  fetchImpl = fetch,
  allowStale = args.includes('--allow-stale'),
  timeoutMs = 60000,
} = {}) {
  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: 'text/plain',
        'User-Agent': 'radiofoundry-ld6100-web/1.0 (+https://github.com/icivon/RadioFoundry-LintonLd6100-web)',
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim())
    const text = await response.text()
    const count = countAmsatTleRecords(text)
    await mkdir(dirname(outFile), { recursive: true })
    const temporary = `${outFile}.tmp`
    await writeFile(temporary, text.endsWith('\n') ? text : `${text}\n`, 'utf8')
    await rename(temporary, outFile)
    return { count, stale: false, outFile }
  } catch (cause) {
    if (allowStale) {
      try {
        const count = countAmsatTleRecords(await readFile(outFile, 'utf8'))
        console.warn(`AMSAT TLE sync failed (${cause instanceof Error ? cause.message : String(cause)}); keeping existing snapshot (${count} satellites).`)
        return { count, stale: true, outFile }
      } catch {
        // No usable existing snapshot: fall through and report the original failure.
      }
    }
    throw cause
  }
}

async function main() {
  const result = await syncAmsatTle()
  console.log(`${result.stale ? 'Kept existing' : 'Saved'} AMSAT TLE snapshot (${result.count} satellites): ${result.outFile}`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((cause) => {
    console.error(`AMSAT TLE sync failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    process.exitCode = 1
  })
}