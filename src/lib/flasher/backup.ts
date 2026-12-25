// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Backup bundles (rfoundry-backup/1) for the Linton LD-6100 web flasher: everything the flasher read from a radio in
// one zip the user keeps, and what "restore" takes to put the radio back.
//
//   backup.json          what's in the bundle: the radio, its firmware, each part's address, size, SHA-256 and
//                        whether the read was complete
//   program-memory.bin   the 2 MiB program SPI NOR from 0x03000000: flag sector, factory IAP block, application,
//                        codec slot
//   calibration.bin      the 8 KiB RF calibration page at data flash 0x020000 (when backed up)
//   data-memory.bin      the whole 16 MiB data SPI NOR, codeplug and ID database included (when backed up)
//   README.txt           the same in words
// Nothing here leaves the user's computer: the bundle is built in the page and saved as a download.

import { hex, sha256 } from './bytes.ts'
import { unzip, zip } from './zip.ts'

export const FORMAT = 'rfoundry-backup/1'
// Bundles made before the project was renamed: same layout, the old format id and firmware kind
const LEGACY_FORMAT = 'odr-backup/1'
export const CODEPLUG_SPAN = 0x120000

export class BackupError extends Error {}

export interface BundlePartInput {
  file: string
  what: string
  addr: number
  data: Uint8Array
  complete: boolean
}

export interface BundlePart extends BundlePartInput {
  sha256?: string
  size?: number
}

export interface ListedPart {
  file: string
  what: string
  addr: string
  size: number
  sha256: string
  complete: boolean
}

export interface BundleFirmware {
  kind: 'rfoundry' | 'stock' | 'openfw' | 'unknown' | string
  git?: string
  version?: string
  codec?: string
  built?: string
  radio_type?: number
}

export interface BundleMeta {
  format?: string
  created?: string
  tool?: { site?: string; url?: string }
  radio: { board?: string; model?: string; name?: string; firmware?: string; [k: string]: unknown }
  firmware_now?: BundleFirmware
  firmware_before?: BundleFirmware | null
  notes?: string[]
  parts?: unknown[]
  [k: string]: unknown
}

export interface BundleInfo {
  meta: BundleMeta
  parts: Map<string, BundlePart>
}

// meta: {radio: {board, model, name, firmware}, firmware_now, firmware_before, notes}
export async function makeBundle(meta: BundleMeta, parts: BundlePartInput[], site: { git?: string; url?: string } = {}): Promise<Uint8Array> {
  const files: { name: string; data: Uint8Array | string }[] = []
  const listed: ListedPart[] = []
  for (const p of parts) {
    listed.push({ file: p.file, what: p.what, addr: hex(p.addr), size: p.data.length, sha256: await sha256(p.data), complete: p.complete })
    files.push({ name: p.file, data: p.data })
  }
  const doc = { format: FORMAT, created: new Date().toISOString(), tool: { site: site.git || '', url: site.url || '' }, ...meta, parts: listed }
  const readme = [
    `RadioFoundry backup of a ${meta.radio.name}, ${doc.created}`,
    `Firmware when the backup was taken: ${describeFirmware(meta.firmware_now)}`,
    meta.firmware_before ? `Firmware before RadioFoundry was installed: ${describeFirmware(meta.firmware_before)}` : '',
    '',
    'Keep this file. The RadioFoundry radio programming utility (Restore) can restore the radio from it.',
    "It contains your radio's calibration and codeplug. Do not share it.",
    '',
    ...listed.map((p) => `${p.file}: ${p.what} at ${p.addr}, ${p.size} bytes${p.complete ? '' : ' (incomplete read)'}, sha256 ${p.sha256}`),
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n') + '\n'
  return zip([{ name: 'backup.json', data: JSON.stringify(doc, null, 1) }, { name: 'README.txt', data: readme }, ...files])
}

export function describeFirmware(f?: BundleFirmware | null): string {
  if (!f) return 'unknown'
  if (f.kind === 'rfoundry') return `RadioFoundry ${f.git || ''} (codec ${f.codec || '?'})`.trim()
  if (f.kind === 'stock') return `stock ${f.version || '(version unknown)'}`
  if (f.kind === 'openfw') return `another open firmware ${f.git || '?'} (built ${f.built || '?'}, CPS radio type ${f.radio_type ?? '?'})`
  return 'unknown'
}

// The name people see in their downloads or on the desktop: the model and the local date, letters and digits only,
// always .zip (LD6100_Backup_2026-12-25.zip).
export function bundleName(meta: BundleMeta, when = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const model = String(meta.radio?.model || meta.radio?.board || 'LD6100').replace(/[^A-Za-z0-9]/g, '') || 'Radio'
  const uid = String(meta.radio?.uid || '').replace(/[^0-9a-fA-F]/g, '').slice(-8)
  const kind = meta.original_backup ? `Original${uid ? '_' + uid : ''}` : 'Backup'
  return `${model}_${kind}_${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())}.zip`
}

// Where a zip's files (name -> bytes) keep backup.json: "" at the top, "name/" for a backup unpacked and zipped again
// (macOS opens a downloaded zip by itself; Compress then adds its folder and __MACOSX/), null when it isn't a backup.
export function bundleFolder(files: Map<string, Uint8Array>): string | null {
  if (files.has('backup.json')) return ''
  const found = [...files.keys()].filter((k) => !k.startsWith('__MACOSX/') && /\/backup\.json$/.test(k))
  return found.length === 1 ? found[0].slice(0, -'backup.json'.length) : null
}

// What a file picked as a backup is when it isn't one (no zip, or a zip without backup.json), so the restore can say
// what to pick instead: {kind: "part", file} for one file from inside a backup, "parts" for a zip of a backup's files
// without backup.json, "codeplug" for a codeplug image or codeplug file, "other" for anything else.
export function notBundle(name: string, bytes: Uint8Array, files: Map<string, Uint8Array> | null): { kind: string; file?: string } {
  const base = name.split('/').pop()!
  const known = new Set(['backup.json', 'README.txt', 'program-memory.bin', 'data-memory.bin', 'calibration.bin',
    'original-channels.bin', 'calibration-program-memory.bin', 'internal-flash.bin', 'spi-flash.bin', 'radio-info.bin', 'stock-firmware.bin'])
  if (!files && known.has(base.replace(/ \(\d+\)(?=\.\w+$)/, ''))) return { kind: 'part', file: name }
  if (files && [...files.keys()].some((k) => !k.startsWith('__MACOSX/') && known.has(k.split('/').pop()!.replace(/ \(\d+\)(?=\.\w+$)/, '')) && !k.endsWith('README.txt'))) return { kind: 'parts' }
  if (!files && (bytes.length === CODEPLUG_SPAN || /\.(rdt|dat|ya?ml|csv)$/i.test(name))) return { kind: 'codeplug' }
  return { kind: 'other' }
}

// Read a bundle back; every part checked against its SHA-256. Returns {meta, parts: Map(what -> {..., data})}
export async function openBundle(bytes: Uint8Array): Promise<BundleInfo> {
  let files: Map<string, Uint8Array>
  try {
    files = await unzip(bytes)
  } catch (e) {
    throw new BackupError(`this file is not a backup created by the radio programming utility (${(e as Error).message})`)
  }
  const top = bundleFolder(files) ?? ''
  const doc = files.get(top + 'backup.json')
  if (!doc) throw new BackupError('this file is not a backup created by the radio programming utility (no backup.json)')
  const meta = JSON.parse(new TextDecoder().decode(doc)) as BundleMeta
  if (meta.format !== FORMAT && meta.format !== LEGACY_FORMAT) throw new BackupError(`unknown backup format ${meta.format}`)
  for (const k of ['firmware_now', 'firmware_before'] as const) {
    const f = meta[k] as { kind?: string } | null | undefined
    if (f?.kind === 'odr') f.kind = 'rfoundry'
  }
  const parts = new Map<string, BundlePart>()
  const rawParts = (meta.parts || []) as unknown as Array<Omit<BundlePart, 'addr'> & { addr: number | string }>
  for (const p of rawParts) {
    const data = files.get(top + p.file)
    if (!data) throw new BackupError(`${p.file} is missing from the backup file`)
    if (await sha256(data) !== p.sha256) throw new BackupError(`${p.file} does not match its checksum; the backup file is damaged`)
    parts.set(p.what, { ...p, addr: Number(p.addr), data })
  }
  return { meta, parts }
}