// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Local CPS draft autosave. Stores the raw codeplug image (base64) plus the editable tables so a reload can restore
// work even when an edited record is temporarily invalid and encodeCodeplug() would refuse it.

import type { CodeplugDocument } from './codeplug.ts'
import { CODEPLUG_SIZE } from './codeplug.ts'

export const DRAFT_KEY = 'rf-ld6100-cps-draft-v1'
const DRAFT_VERSION = 1

export interface CpsDraft {
  version: number
  fileName: string
  savedAt: number
  bytes: string
  tables: string
}

export interface RestoredDraft {
  document: CodeplugDocument
  fileName: string
  savedAt: number
}

interface DraftStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function defaultStorage(): DraftStorage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x2000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const part = bytes.subarray(offset, Math.min(offset + chunk, bytes.length))
    for (let i = 0; i < part.length; i++) binary += String.fromCharCode(part[i])
  }
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function encodeDraft(document: CodeplugDocument, fileName: string): CpsDraft {
  const tables = JSON.stringify({
    channels: document.channels, contacts: document.contacts, zones: document.zones, general: document.general,
    rxLists: document.rxLists, dtmfContacts: document.dtmfContacts, aprs: document.aprs,
  })
  return { version: DRAFT_VERSION, fileName, savedAt: Date.now(), bytes: toBase64(document.bytes), tables }
}

export function decodeDraft(raw: unknown): RestoredDraft | null {
  try {
    if (!raw || typeof raw !== 'object') return null
    const draft = raw as Partial<CpsDraft>
    if (draft.version !== DRAFT_VERSION || typeof draft.bytes !== 'string' || typeof draft.tables !== 'string') return null
    const bytes = fromBase64(draft.bytes)
    if (bytes.length !== CODEPLUG_SIZE) return null
    const tables = JSON.parse(draft.tables) as Record<string, unknown>
    if (!Array.isArray(tables.channels) || !Array.isArray(tables.contacts) || !Array.isArray(tables.zones) ||
      !Array.isArray(tables.rxLists) || !Array.isArray(tables.dtmfContacts) || !Array.isArray(tables.aprs) ||
      !tables.general || typeof tables.general !== 'object') return null
    const document: CodeplugDocument = {
      bytes,
      channels: tables.channels as CodeplugDocument['channels'],
      contacts: tables.contacts as CodeplugDocument['contacts'],
      zones: tables.zones as CodeplugDocument['zones'],
      general: tables.general as CodeplugDocument['general'],
      rxLists: tables.rxLists as CodeplugDocument['rxLists'],
      dtmfContacts: tables.dtmfContacts as CodeplugDocument['dtmfContacts'],
      aprs: tables.aprs as CodeplugDocument['aprs'],
    }
    return { document, fileName: typeof draft.fileName === 'string' ? draft.fileName : 'ld6100-draft', savedAt: Number(draft.savedAt) || 0 }
  } catch {
    return null
  }
}

export function saveDraft(document: CodeplugDocument, fileName: string, storage: DraftStorage | null = defaultStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(DRAFT_KEY, JSON.stringify(encodeDraft(document, fileName)))
    return true
  } catch {
    return false
  }
}

export function loadDraft(storage: DraftStorage | null = defaultStorage()): RestoredDraft | null {
  if (!storage) return null
  try {
    const text = storage.getItem(DRAFT_KEY)
    if (!text) return null
    const restored = decodeDraft(JSON.parse(text))
    if (!restored) storage.removeItem(DRAFT_KEY)
    return restored
  } catch {
    try { storage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
    return null
  }
}

export function clearDraft(storage: DraftStorage | null = defaultStorage()): void {
  if (!storage) return
  try { storage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
}