// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The codec slot read back from a radio and kept in this browser (IndexedDB, database rfoundry-flasher, store codecs),
// so that an install that stops halfway or overwrites the slot can be finished from the saved copy. Port of the
// storage subset of site/static/js/flasher/codecsave.js: one record per board and codec profile (keyed by chip UID
// when known, else null) plus a "last" pointer. The copy is never deleted. A page that cannot keep it (private window,
// storage disabled) gets false and keeps going; for the LD-6100 app-only write the slot is not erased, so the copy is
// a recovery aid rather than a precondition.

const DB = 'rfoundry-flasher'
const STORE = 'codecs'

export interface CodecStore {
  put(key: string, value: Uint8Array): Promise<void>
  get(key: string): Promise<Uint8Array | null>
}

export class MemoryCodecStore implements CodecStore {
  private data = new Map<string, Uint8Array>()
  async put(key: string, value: Uint8Array): Promise<void> { this.data.set(key, value.slice()) }
  async get(key: string): Promise<Uint8Array | null> {
    const v = this.data.get(key)
    return v ? v.slice() : null
  }
  clear(): void { this.data.clear() }
}

// In-memory adapter used by the protocol tests; the page uses indexedDB when available.
export const memoryCodecStore = (): MemoryCodecStore => new MemoryCodecStore()

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return }
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE) }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const r = fn(t.objectStore(STORE))
    t.oncomplete = () => { db.close(); resolve(r.result as T) }
    t.onerror = t.onabort = () => { db.close(); reject(t.error) }
  }))
}

export const indexedDbCodecStore = (): CodecStore | null => {
  if (typeof indexedDB === 'undefined') return null
  return {
    async put(key: string, value: Uint8Array): Promise<void> { await tx('readwrite', (s) => s.put(value, key)) },
    async get(key: string): Promise<Uint8Array | null> {
      if (typeof indexedDB === 'undefined') return null
      try {
        const v = await tx<unknown>('readonly', (s) => s.get(key))
        return v instanceof Uint8Array ? v : null
      } catch { return null }
    },
  }
}

const recordId = (boardId: string, profile: string, uid: string | null = null): string =>
  `${boardId}-${profile}${uid ? `-${uid.toLowerCase()}` : ''}`
const lastId = (boardId: string): string => `${boardId}-last`

// true when saved; false where the browser keeps nothing (private window, storage off).
export async function saveCodec(store: CodecStore | null, boardId: string, profile: string, slot: Uint8Array, uid: string | null = null): Promise<boolean> {
  if (!store) return false
  try {
    if (uid) await store.put(lastId(boardId), new TextEncoder().encode(uid.toLowerCase()))
    await store.put(recordId(boardId, profile, uid), slot)
    return true
  } catch { return false }
}

// The saved slot for this board/profile, checked by the caller against the codec profile; null when none.
export async function loadCodec(store: CodecStore | null, boardId: string, profile: string, uid: string | null = null, strict = false): Promise<Uint8Array | null> {
  if (!store) return null
  try {
    let ids: Array<string | null> = uid ? [uid, ...(strict ? [] : [null])] : [null]
    if (!uid) {
      const last = await store.get(lastId(boardId))
      if (last && last.length) ids = [new TextDecoder().decode(last), null]
    }
    for (const id of ids) {
      const got = await store.get(recordId(boardId, profile, id))
      if (got && got.length) return got
    }
    return null
  } catch { return null }
}