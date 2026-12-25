// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Local file inspection for the tools page: SHA-256, firmware limits, program-flash analysis and backup/zip unpacking.

import { hex, sha256 } from '../flasher/bytes.ts'
import { BackupError, CODEPLUG_SPAN, describeFirmware, openBundle, type BundleMeta } from '../flasher/backup.ts'
import { LD6100, analyzeProgram, inspectFirmware, type FirmwareKind } from '../flasher/ld6100.ts'
import { unzip } from '../flasher/zip.ts'

export interface InspectEntry {
  name: string
  size: number
}

export interface InspectBundlePart {
  file: string
  what: string
  addr: string
  size: number
  sha256: string
  complete: boolean
  verified: boolean
}

export interface InspectBundle {
  format: string
  created: string
  radio: string
  firmwareNow: string
  firmwareBefore: string
  parts: InspectBundlePart[]
}

export interface InspectFirmware {
  ok: boolean
  mode: 'app' | 'full' | null
  hasSlot: boolean
  modelFound: boolean
  rfoundryMark: boolean
  warnings: string[]
  error: string | null
}

export interface InspectProgram {
  kind: FirmwareKind
  flagPresent: boolean
  flagEntry: string | null
  appBlank: boolean
  slotValid: boolean
  slotReason: string | null
}

export interface InspectResult {
  name: string
  size: number
  sha256: string
  archive: boolean
  entries: InspectEntry[]
  bundle: InspectBundle | null
  bundleError: string | null
  firmware: InspectFirmware | null
  program: InspectProgram | null
  codeplug: boolean
}

const radioLabel = (meta: BundleMeta): string => {
  const radio = meta.radio || {}
  return [radio.name, radio.model || radio.board, radio.uid ? `UID ${String(radio.uid).slice(-8)}` : '']
    .filter(Boolean).join(' · ')
}

export async function inspectLocalFile(name: string, bytes: Uint8Array): Promise<InspectResult> {
  const digest = await sha256(bytes)
  const result: InspectResult = {
    name, size: bytes.length, sha256: digest, archive: false, entries: [], bundle: null,
    bundleError: null, firmware: null, program: null, codeplug: false,
  }
  const looksZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  if (looksZip || /\.zip$/i.test(name)) {
    let files: Map<string, Uint8Array>
    try {
      files = await unzip(bytes)
      result.archive = true
      result.entries = [...files.entries()].map(([entryName, data]) => ({ name: entryName, size: data.length }))
    } catch (error) {
      result.bundleError = error instanceof Error ? error.message : String(error)
      return result
    }
    try {
      const bundle = await openBundle(bytes)
      result.bundle = {
        format: bundle.meta.format || '',
        created: bundle.meta.created || '',
        radio: radioLabel(bundle.meta),
        firmwareNow: describeFirmware(bundle.meta.firmware_now),
        firmwareBefore: bundle.meta.firmware_before ? describeFirmware(bundle.meta.firmware_before) : '',
        // openBundle already checked every part against its SHA-256, so reaching here means all parts verified.
        parts: [...bundle.parts.values()].map((part) => ({
          file: part.file, what: part.what, addr: hex(part.addr), size: part.size ?? part.data.length,
          sha256: part.sha256 || '', complete: part.complete, verified: true,
        })),
      }
    } catch (error) {
      result.bundleError = error instanceof BackupError ? error.message : (error instanceof Error ? error.message : String(error))
    }
    return result
  }
  result.codeplug = bytes.length === CODEPLUG_SPAN
  if (bytes.length >= LD6100.progSize) {
    try {
      const program = analyzeProgram(bytes.subarray(0, LD6100.progSize))
      result.program = {
        kind: program.kind,
        flagPresent: program.flagPresent,
        flagEntry: program.flagEntry === null ? null : hex(program.flagEntry),
        appBlank: program.appBlank,
        slotValid: program.slot.valid,
        slotReason: program.slot.valid ? null : (program.slot.reason || 'invalid codec slot'),
      }
    } catch (error) {
      result.bundleError = error instanceof Error ? error.message : String(error)
    }
    return result
  }
  try {
    const info = inspectFirmware(bytes)
    result.firmware = {
      ok: true, mode: info.mode, hasSlot: info.hasSlot, modelFound: info.modelFound,
      rfoundryMark: info.rfoundryMark, warnings: [...info.warnings], error: null,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    result.firmware = {
      ok: false, mode: null, hasSlot: false, modelFound: false, rfoundryMark: false, warnings: [], error: message,
    }
  }
  return result
}

export async function extractArchiveEntry(bytes: Uint8Array, entryName: string): Promise<Uint8Array | null> {
  const files = await unzip(bytes)
  return files.get(entryName) ?? null
}