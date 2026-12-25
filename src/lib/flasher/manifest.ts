// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Release manifests (rfoundry-release/1): checking one against its image and the radio. Port of verify() in
// tools/rfoundry/rfoundry/manifest.py / site/static/js/flasher/manifest.js, with the LD-6100 entry of
// flash-boards.json generated from boards/ld6100/board.toml. Local builds without a manifest get a dev manifest
// (forDevBuild) so the page can say plainly whether an image is release-verified or unverified.

import { hex, sha256, startsWith } from './bytes.ts'
import { LD6100 } from './ld6100.ts'

export const RELEASE_FORMAT = 'rfoundry-release/1'
export const LEGACY_RELEASE_FORMAT = 'odr-release/1'

export class ManifestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ManifestError'
  }
}

export interface ManifestRangeInput { addr: number | string; size: number | string }

export interface ReleaseManifest {
  format: string
  board: string
  board_name?: string
  version?: string
  git?: string
  dev_build?: boolean
  image?: { file?: string; size?: number | string; sha256?: string }
  ranges?: ManifestRangeInput[]
  codec?: { included?: boolean; profile?: string; keep_supported?: boolean }
  features?: string
  stamp?: { offset: number | string; size?: number | string }
}

export interface BoardConfig {
  id: string
  name: string
  appBase: number
  appRoom: number
  flashEnd: number
  protectedRanges: ReadonlyArray<readonly [number, number]>
  codec: {
    id: string
    windows: ReadonlyArray<readonly [number, number]>
    keepCodecSupported: boolean
    former?: readonly string[]
  }
}

// The ld6100 board as site/data/flash-boards.json builds it from boards/ld6100/board.toml:
// app_base 0x0300C000, flash_end 0x03200000, protected [0x03000000, 0x0300C000), codec slot 96 KiB at 0x031E8000,
// keep_codec_supported false, no stamp record on this board (stamp: null).
export const LD6100_BOARD: BoardConfig = {
  id: LD6100.id,
  name: LD6100.name,
  appBase: LD6100.progBase + LD6100.appStart,
  appRoom: LD6100.appRoom,
  flashEnd: LD6100.progBase + LD6100.progSize,
  protectedRanges: [[LD6100.progBase, LD6100.progBase + LD6100.appStart]],
  codec: {
    id: 'ld6100-2307',
    windows: [[LD6100.progBase + LD6100.slotStart, LD6100.progBase + LD6100.slotEnd]],
    keepCodecSupported: false,
    former: [],
  },
}

const num = (v: number | string): number => (typeof v === 'string' ? Number(v) : v)

export function manifestRanges(m: ReleaseManifest): Array<[number, number]> {
  return (m.ranges || []).map((r) => [num(r.addr), num(r.size)])
}

function codecConflicts(board: BoardConfig, lo: number, hi: number): boolean {
  return board.codec.windows.some(([addr, size]) => lo < addr + size && hi > addr)
}

// Check a release manifest against the image it names and the board. Returns the board the image is for.
export async function verifyManifest(m: ReleaseManifest, image: Uint8Array, board: BoardConfig = LD6100_BOARD, boardId: string | null = board.id): Promise<BoardConfig> {
  if (!m || typeof m !== 'object') throw new ManifestError('release manifest is not a JSON object')
  if (m.format !== RELEASE_FORMAT && m.format !== LEGACY_RELEASE_FORMAT)
    throw new ManifestError(`unknown manifest format ${String(m.format)} (this flasher reads ${RELEASE_FORMAT}; reload the page)`)
  if (m.board !== board.id)
    throw new ManifestError(`this manifest is for ${String(m.board || 'an unnamed board')}, but this page flashes the ${board.name}: refusing`)
  if (boardId && boardId !== board.id)
    throw new ManifestError(`this image is for the ${board.name}, but the radio is a ${boardId}: refusing`)
  if (startsWith(image, 'OutSecurityBin')) throw new ManifestError('this is a stock firmware file, not a RadioFoundry image')
  const img = m.image || {}
  if (num(img.size ?? NaN) !== image.length)
    throw new ManifestError(`the image is ${image.length} bytes, the manifest says ${String(img.size)}`)
  const got = await sha256(image)
  if (!img.sha256 || got !== String(img.sha256).toLowerCase())
    throw new ManifestError("the image's SHA-256 does not match its manifest: the download is damaged or the files do not belong together")
  const rs = manifestRanges(m)
  if (!rs.length || rs.reduce((a, r) => a + r[1], 0) !== image.length)
    throw new ManifestError("the manifest's ranges do not add up to the image size")
  if (rs[0][0] !== board.appBase)
    throw new ManifestError(`the first range starts at ${hex(rs[0][0])}, not at the application base ${hex(board.appBase)}`)
  if (rs.length > 1)
    throw new ManifestError(`the manifest lists ${rs.length} flash ranges: this flasher only writes one contiguous image`)
  for (const [addr, n] of rs) {
    if (addr < board.appBase || addr + n > board.flashEnd)
      throw new ManifestError(`range ${hex(addr)} is outside the application flash`)
    for (const [lo, hi] of board.protectedRanges)
      if (addr < hi && addr + n > lo) throw new ManifestError(`range ${hex(addr)} overlaps the protected boot area`)
    if (codecConflicts(board, addr, addr + n) && !(m.codec || {}).included)
      throw new ManifestError(`range ${hex(addr)} reaches into the codec slot but the manifest does not include the codec`)
  }
  const codec = m.codec || {}
  if (codec.profile && codec.profile !== board.codec.id)
    throw new ManifestError(`the image expects codec profile ${codec.profile}; this flasher knows ${board.codec.id} (reload the page)`)
  return board
}

// A manifest for a local build (developers: build/ld6100/rfoundry_ld6100.bin), marked dev_build: true and
// never presented as a verified release.
export async function devManifest(image: Uint8Array, board: BoardConfig = LD6100_BOARD): Promise<ReleaseManifest> {
  const included = image.length > board.appRoom
  return {
    format: RELEASE_FORMAT,
    board: board.id,
    board_name: board.name,
    version: 'dev',
    git: 'unknown',
    dev_build: true,
    image: { file: 'local', size: image.length, sha256: await sha256(image) },
    ranges: [{ addr: hex(board.appBase), size: image.length }],
    codec: { included, profile: board.codec.id, keep_supported: board.codec.keepCodecSupported },
    features: '',
  }
}

export interface VerifiedImage {
  image: Uint8Array
  manifest: ReleaseManifest
  board: BoardConfig
  dev: boolean
}

// Verify an image with a release manifest, or make a dev manifest for a local build. Throws ManifestError when a
// supplied manifest does not match the image.
export async function trustImage(image: Uint8Array, manifest: ReleaseManifest | null = null, board: BoardConfig = LD6100_BOARD): Promise<VerifiedImage> {
  if (manifest) {
    await verifyManifest(manifest, image, board)
    return { image, manifest, board, dev: !!manifest.dev_build }
  }
  const dev = await devManifest(image, board)
  await verifyManifest(dev, image, board)
  return { image, manifest: dev, board, dev: true }
}