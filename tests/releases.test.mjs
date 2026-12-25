// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  loadReleases, loadSiteInfo, releaseAssetUrl, releaseImageName, fetchReleaseManifest, fetchReleaseImage,
} from '../src/lib/flasher/releases.ts'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('loadReleases reads only LD-6100 entries and keeps the index order', async () => {
  const list = await loadReleases({
    base: '/site/', fetchImpl: async (url) => {
      assert.equal(url, '/site/data/releases.json')
      return json({ releases: [
        { board: 'ld6100', version: 'v0.2.0', git: 'abc123', image: 'firmware/ld6100/a.bin', manifest: 'firmware/ld6100/a.json', size: 3, sha256: 'aa' },
        { board: 'dm32', version: 'v0.9.0', image: 'firmware/dm32/x.bin', manifest: 'firmware/dm32/x.json' },
        { board: 'ld6100', version: '', image: 'x', manifest: 'y' },
        { board: 'ld6100', version: 'v0.1.0', image: 'firmware/ld6100/b.bin', manifest: 'firmware/ld6100/b.json' },
      ] })
    },
  })
  assert.deepEqual(list.map((r) => r.version), ['v0.2.0', 'v0.1.0'])
  assert.equal(releaseAssetUrl(list[0], 'image', '/site/'), '/site/firmware/ld6100/a.bin')
  assert.equal(releaseAssetUrl(list[0], 'manifest', '/site/'), '/site/firmware/ld6100/a.json')
  assert.equal(releaseImageName(list[0]), 'a.bin')
})

test('loadReleases and loadSiteInfo fall back cleanly on missing or failed data', async () => {
  assert.deepEqual(await loadReleases({ fetchImpl: async () => json({}, 404) }), [])
  assert.deepEqual(await loadReleases({ fetchImpl: async () => { throw new Error('offline') } }), [])
  assert.deepEqual(await loadReleases({ fetchImpl: async () => json({ releases: [] }) }), [])
  assert.deepEqual(await loadSiteInfo({ fetchImpl: async () => json({ release: 'v0.2.0', beta: '' }) }), { release: 'v0.2.0', beta: '' })
  assert.deepEqual(await loadSiteInfo({ fetchImpl: async () => { throw new Error('offline') } }), { release: '', beta: '' })
})

test('fetchReleaseManifest rejects another board or version', async () => {
  const entry = { board: 'ld6100', version: 'v0.2.0', image: 'firmware/ld6100/a.bin', manifest: 'firmware/ld6100/a.json' }
  const ok = await fetchReleaseManifest(entry, { base: '/', fetchImpl: async () => json({ format: 'rfoundry-release/1', board: 'ld6100', version: 'v0.2.0' }) })
  assert.equal(ok.version, 'v0.2.0')
  await assert.rejects(fetchReleaseManifest(entry, { base: '/', fetchImpl: async () => json({ board: 'dm32' }) }), /release manifest is for dm32/)
  await assert.rejects(fetchReleaseManifest(entry, { base: '/', fetchImpl: async () => json({ board: 'ld6100', version: 'v0.3.0' }) }), /does not match/)
  await assert.rejects(fetchReleaseManifest(entry, { base: '/', fetchImpl: async () => json({}, 404) }), /HTTP|failed|404/)
})

test('fetchReleaseImage checks size and sha256 and reports progress', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 4, 3, 2, 1])
  const hash = createHash('sha256').update(bytes).digest('hex')
  const entry = { board: 'ld6100', version: 'v0.2.0', image: 'firmware/ld6100/a.bin', manifest: 'firmware/ld6100/a.json', size: bytes.length, sha256: hash }
  const progress = []
  const got = await fetchReleaseImage(entry, {
    base: '/', fetchImpl: async () => new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } }),
    onProgress: (done, total) => progress.push([done, total]),
  })
  assert.deepEqual([...got], [...bytes])
  assert.equal(progress.at(-1)[0], bytes.length)
  assert.equal(progress.at(-1)[1], bytes.length)

  await assert.rejects(fetchReleaseImage({ ...entry, size: 99 }, { base: '/', fetchImpl: async () => new Response(bytes) }), /says 99/)
  await assert.rejects(fetchReleaseImage({ ...entry, sha256: '00'.repeat(32) }, { base: '/', fetchImpl: async () => new Response(bytes) }), /SHA-256/)
  await assert.rejects(fetchReleaseImage(entry, { base: '/', fetchImpl: async () => new Response('no', { status: 404 }) }), /404/)
})