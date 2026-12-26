// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Fill public/data/releases.json + public/data/site.json and public/firmware/ld6100/ from GitHub Releases of
// the standalone RadioFoundry-LintonLd6100 firmware repository. Looks for release assets carrying an
// rfoundry-release/1 manifest for board ld6100 and its image (manifest.image.file). With no releases in the
// standalone repository the output stays {"releases":[]} and the site simply hides the release selector.
// Usage: node scripts/sync-releases.mjs [--repo owner/name] [--out public] [--api https://api.github.com]
// (--api points at a GitHub-compatible API, e.g. a local mock server for end-to-end tests.)

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const repo = opt('--repo', process.env.GITHUB_REPOSITORY_RELEASES || 'icivon/RadioFoundry-LintonLd6100')
const out = opt('--out', 'public')
const api = opt('--api', process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '')
const token = process.env.GITHUB_TOKEN || ''
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'radiofoundry-ld6100-web' , ...(token ? { Authorization: `Bearer ${token}` } : {}) }

async function get(url, as = 'json') {
  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return as === 'json' ? res.json() : new Uint8Array(await res.arrayBuffer())
}

async function main() {
  const fwDir = join(out, 'firmware', 'ld6100')
  const dataDir = join(out, 'data')
  await mkdir(dataDir, { recursive: true })
  let releases = []
  try {
    const list = await get(`${api}/repos/${repo}/releases?per_page=30`)
    const usable = (Array.isArray(list) ? list : []).filter((r) => !r.draft).slice(0, 12)
    const entries = []
    const files = new Map()
    for (const rel of usable) {
      const assets = rel.assets || []
      for (const asset of assets) {
        if (!/\.json$/i.test(asset.name)) continue
        let manifest
        try {
          manifest = await get(asset.browser_download_url)
        } catch { continue }
        if (manifest?.format !== 'rfoundry-release/1' || manifest?.board !== 'ld6100' || manifest?.dev_build) continue
        const imageName = manifest?.image?.file
        const imageAsset = assets.find((a) => a.name === imageName)
        if (!imageAsset) continue
        const manifestName = `rfoundry_ld6100_${manifest.version || rel.tag_name}.json`
        files.set(manifestName, manifest)
        files.set(imageName, imageAsset.browser_download_url)
        entries.push({
          board: 'ld6100', variant: manifest.variant || 'full', version: manifest.version || rel.tag_name,
          git: manifest.git, git_time: manifest.git_time, features: manifest.features || '', off: manifest.off ?? null,
          image: `firmware/ld6100/${imageName}`, manifest: `firmware/ld6100/${manifestName}`,
          size: manifest.image.size, sha256: manifest.image.sha256,
        })
      }
    }
    releases = entries
    // Write the assets referenced by the kept entries.
    await rm(fwDir, { recursive: true, force: true })
    if (releases.length) await mkdir(fwDir, { recursive: true })
    for (const entry of releases) {
      const mName = entry.manifest.split('/').pop()
      const iName = entry.image.split('/').pop()
      await writeFile(join(fwDir, mName), JSON.stringify(files.get(mName), null, 2) + '\n')
      const src = files.get(iName)
      if (typeof src === 'string') {
        try { await writeFile(join(fwDir, iName), await get(src, 'bytes')) } catch (e) { console.warn(`image ${iName}: ${e.message}`) }
      }
    }
  } catch (e) {
    console.warn(`release sync skipped: ${e.message}`)
  }
  await writeFile(join(dataDir, 'releases.json'), JSON.stringify({ releases }, null, 2) + '\n')
  await writeFile(join(dataDir, 'site.json'), JSON.stringify({ release: releases[0]?.version || '', beta: '' }, null, 2) + '\n')
  console.log(`releases: ${releases.length} LD-6100 release image(s)`)
}

await main()