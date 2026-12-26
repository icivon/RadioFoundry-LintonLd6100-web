// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Release list for the LD-6100 flasher. Reads data/releases.json (same fields as the upstream site build writes in
// site/rfoundrysite/build.py release_list(): board, variant, version, git, git_time, features, off, image, manifest,
// size, sha256). The repository ships an empty list until the standalone LD-6100 firmware repository publishes a
// release; scripts/sync-releases.mjs and the deploy workflow fill it from those GitHub Releases when available.

import { sha256 } from './bytes.ts'
import type { ReleaseManifest } from './manifest.ts'

export interface ReleaseEntry {
  board: string
  variant?: string
  version: string
  git?: string
  git_time?: number
  features?: string
  off?: string | null
  image: string
  manifest: string
  size?: number
  sha256?: string
}

export interface ReleasesIndex { releases: ReleaseEntry[] }

export interface SiteInfo { release: string; beta: string }

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function defaultBase(): string {
  const env = (import.meta as { env?: { BASE_URL?: string } }).env
  return env?.BASE_URL || '/'
}

const validEntry = (e: unknown, board: string): e is ReleaseEntry => {
  if (!e || typeof e !== 'object') return false
  const r = e as Partial<ReleaseEntry>
  return r.board === board && typeof r.version === 'string' && !!r.version && typeof r.image === 'string' && !!r.image && typeof r.manifest === 'string' && !!r.manifest
}

// The releases for the board, newest first (releases.json is already newest-first; keep that order).
export async function loadReleases({
  board = 'ld6100', base = defaultBase(), fetchImpl = fetch,
}: { board?: string; base?: string; fetchImpl?: FetchLike } = {}): Promise<ReleaseEntry[]> {
  try {
    const res = await fetchImpl(`${base}data/releases.json`)
    if (!res.ok) return []
    const json = await res.json() as Partial<ReleasesIndex>
    return Array.isArray(json.releases) ? json.releases.filter((e) => validEntry(e, board)) : []
  } catch { return [] }
}

export async function loadSiteInfo({ base = defaultBase(), fetchImpl = fetch }: { base?: string; fetchImpl?: FetchLike } = {}): Promise<SiteInfo> {
  try {
    const res = await fetchImpl(`${base}data/site.json`)
    if (!res.ok) return { release: '', beta: '' }
    const json = await res.json() as Partial<SiteInfo>
    return { release: typeof json.release === 'string' ? json.release : '', beta: typeof json.beta === 'string' ? json.beta : '' }
  } catch { return { release: '', beta: '' } }
}

export const releaseAssetUrl = (entry: ReleaseEntry, which: 'image' | 'manifest', base = defaultBase()): string => `${base}${entry[which]}`

export const releaseImageName = (entry: ReleaseEntry): string => entry.image.split('/').pop() || entry.image

export async function fetchReleaseManifest(entry: ReleaseEntry, { base = defaultBase(), fetchImpl = fetch }: { base?: string; fetchImpl?: FetchLike } = {}): Promise<ReleaseManifest> {
  const res = await fetchImpl(releaseAssetUrl(entry, 'manifest', base))
  if (!res.ok) throw new Error(`release manifest request failed (${res.status})`)
  const m = await res.json() as ReleaseManifest
  if (m.board !== entry.board) throw new Error(`release manifest is for ${String(m.board)}, not ${entry.board}`)
  if (entry.version && m.version && m.version !== entry.version) throw new Error(`release manifest version ${m.version} does not match the release list (${entry.version})`)
  return m
}

export async function fetchReleaseImage(
  entry: ReleaseEntry,
  { base = defaultBase(), fetchImpl = fetch, onProgress = (_done: number, _total: number): void => {}, signal }: { base?: string; fetchImpl?: FetchLike; onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  const res = await fetchImpl(releaseAssetUrl(entry, 'image', base), { signal })
  if (!res.ok) throw new Error(`release image request failed (${res.status})`)
  const total = Number(res.headers?.get?.('content-length') || entry.size || 0)
  let bytes: Uint8Array
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let done = 0
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      const chunk = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value as ArrayBuffer)
      chunks.push(chunk); done += chunk.length
      onProgress(done, total || done)
    }
    bytes = new Uint8Array(done)
    let off = 0
    for (const c of chunks) { bytes.set(c, off); off += c.length }
  } else bytes = new Uint8Array(await res.arrayBuffer())
  if (entry.size && bytes.length !== entry.size) throw new Error(`release image is ${bytes.length} bytes, the release list says ${entry.size}`)
  if (entry.sha256 && await sha256(bytes) !== entry.sha256.toLowerCase()) throw new Error('release image SHA-256 does not match the release list')
  return bytes
}