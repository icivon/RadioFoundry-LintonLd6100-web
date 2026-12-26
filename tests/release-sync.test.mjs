// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const image = Buffer.from([0xde, 0xad, 0xbe, 0xef])
const sha256 = createHash('sha256').update(image).digest('hex')

test('sync-releases imports an LD-6100 release manifest and image from a GitHub-compatible API', async () => {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname.startsWith('/broken/')) { res.writeHead(500); res.end('boom'); return }
    if (url.pathname === '/repos/icivon/RadioFoundry-LintonLd6100/releases') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify([
        {
          tag_name: 'v0.9.0-fixture', draft: false, assets: [
            { name: 'release-manifest.json', browser_download_url: `${base}/assets/manifest.json` },
            { name: 'ld6100-fixture.bin', browser_download_url: `${base}/assets/ld6100-fixture.bin` },
          ],
        },
        { tag_name: 'v0.8.0-draft', draft: true, assets: [] },
        {
          tag_name: 'v0.7.0-other-board', draft: false, assets: [
            { name: 'release-manifest.json', browser_download_url: `${base}/assets/dm32.json` },
          ],
        },
      ]))
      return
    }
    if (url.pathname === '/assets/manifest.json') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        format: 'rfoundry-release/1', board: 'ld6100', version: 'v0.9.0-fixture', variant: 'full',
        git: '0123456789abcdef', git_time: '2026-12-25T00:00:00Z', features: 'FM,DMR', off: 0x1000,
        image: { file: 'ld6100-fixture.bin', size: image.length, sha256 },
      }))
      return
    }
    if (url.pathname === '/assets/dm32.json') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ format: 'rfoundry-release/1', board: 'dm32', version: 'v0.7.0' }))
      return
    }
    if (url.pathname === '/assets/ld6100-fixture.bin') { res.end(image); return }
    res.writeHead(404); res.end('missing')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`
  const out = await mkdtemp(join(tmpdir(), 'rf-release-sync-'))
  try {
    const { stdout } = await execFileAsync(process.execPath, [join(root, 'scripts', 'sync-releases.mjs'), '--api', base, '--out', out], { cwd: root })
    assert.match(stdout, /releases: 1 LD-6100 release image/)
    const data = JSON.parse(await readFile(join(out, 'data', 'releases.json'), 'utf8'))
    assert.equal(data.releases.length, 1)
    assert.deepEqual(data.releases[0], {
      board: 'ld6100', variant: 'full', version: 'v0.9.0-fixture', git: '0123456789abcdef',
      git_time: '2026-12-25T00:00:00Z', features: 'FM,DMR', off: 0x1000,
      image: 'firmware/ld6100/ld6100-fixture.bin', manifest: 'firmware/ld6100/rfoundry_ld6100_v0.9.0-fixture.json',
      size: image.length, sha256,
    })
    const site = JSON.parse(await readFile(join(out, 'data', 'site.json'), 'utf8'))
    assert.deepEqual(site, { release: 'v0.9.0-fixture', beta: '' })
    const manifest = JSON.parse(await readFile(join(out, 'firmware', 'ld6100', 'rfoundry_ld6100_v0.9.0-fixture.json'), 'utf8'))
    assert.equal(manifest.board, 'ld6100')
    assert.deepEqual(await readFile(join(out, 'firmware', 'ld6100', 'ld6100-fixture.bin')), image)

    const failed = await execFileAsync(process.execPath, [join(root, 'scripts', 'sync-releases.mjs'), '--api', `${base}/broken`, '--out', out], { cwd: root })
    assert.match(failed.stderr, /release sync skipped: .*HTTP 500/)
    assert.deepEqual(JSON.parse(await readFile(join(out, 'data', 'releases.json'), 'utf8')), { releases: [] })
    assert.deepEqual(JSON.parse(await readFile(join(out, 'data', 'site.json'), 'utf8')), { release: '', beta: '' })
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(out, { recursive: true, force: true })
  }
})