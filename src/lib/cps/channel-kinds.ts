// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Native channel-mode tags (RFKV keys 0x0400 + channel - 1): decode and encode the kinds the LD-6100 codeplug editor
// understands from the RadioFoundry site's channel-modes layer. Unknown kinds and unknown parameter bytes stay intact.

export const MODE_TAG_KEY = 0x0400
export const TAG_TX = 0x01
export const TAG_BASE_OWN = 0x02
export const TAG_FALLBACK = 0x04
const TAG_HDR = 5
const TAG_FB = 4

export interface ChannelTag {
  kind: number
  system: number
  check: number
  flags: number
  fbChan: number
  fbCheck: number
  params: Uint8Array
}

// P25 conventional and NXDN fields share a loose bag so Vue templates and saved drafts stay plain JSON.
export interface ChannelKindParams {
  squelch?: 0 | 1
  rxNac?: number
  txNac?: number
  rate9600?: boolean
  rxRan?: number
  txRan?: number
  txKeyId?: number
  txDgid?: number
  rxDgid?: number
  txVw?: boolean
}

export interface ChannelKindMeta {
  id: number
  token: string
  short: string
  ownFreqs: boolean
  defaultTx: boolean
  contacts: boolean
  rxList: boolean
}

export const KIND_META: Record<number, ChannelKindMeta> = {
  1: { id: 1, token: 'DMR_TRUNK', short: 'T3', ownFreqs: false, defaultTx: true, contacts: true, rxList: true },
  2: { id: 2, token: 'P25', short: 'P25', ownFreqs: true, defaultTx: true, contacts: true, rxList: true },
  3: { id: 3, token: 'P25_TRUNK', short: 'P25T', ownFreqs: false, defaultTx: true, contacts: true, rxList: true },
  4: { id: 4, token: 'NXDN', short: 'NXDN', ownFreqs: true, defaultTx: true, contacts: true, rxList: false },
  5: { id: 5, token: 'DMR_AES', short: 'AES', ownFreqs: true, defaultTx: true, contacts: true, rxList: true },
  103: { id: 103, token: 'YSF', short: 'YSF', ownFreqs: true, defaultTx: true, contacts: false, rxList: false },
}

export const EDITABLE_KINDS: ReadonlyArray<number> = [2, 4, 103]

export function kindMeta(kind: number | undefined): ChannelKindMeta | null {
  return kind != null ? KIND_META[kind] ?? null : null
}

const u16 = (b: Uint8Array, o: number): number => (o + 2 <= b.length ? b[o] | (b[o + 1] << 8) : 0)
const put16 = (b: Uint8Array, o: number, v: number): void => { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff }

// Channel names are stored as up to 16 UTF-8 bytes padded with 0xFF (same bytes as a channel record's name field).
export function encodeChannelName(name: string): Uint8Array {
  const out = new Uint8Array(16).fill(0xff)
  const encoded = new TextEncoder().encode(name)
  let size = Math.min(16, encoded.length)
  while (size > 0 && (encoded[size] & 0xc0) === 0x80) size--
  out.set(encoded.subarray(0, size))
  return out
}

// FNV-1a 32 over the stored name, halves XORed: the check word in a channel tag or fallback reference.
export function nameCheck(name: string): number {
  const bytes = encodeChannelName(name)
  let h = 0x811c9dc5
  let end = false
  for (let i = 0; i < bytes.length; i++) {
    end = end || bytes[i] === 0x00 || bytes[i] === 0xff
    h = Math.imul(h ^ (end ? 0 : bytes[i]), 0x01000193) >>> 0
  }
  return (h ^ (h >>> 16)) & 0xffff
}

export function decodeTag(raw: Uint8Array | number[] | null | undefined): ChannelTag | null {
  if (!raw) return null
  const value = raw instanceof Uint8Array ? raw : Uint8Array.from(raw)
  if (value.length < TAG_HDR || value[0] === 0 || value[0] === 0xff) return null
  const fb = (value[4] & TAG_FALLBACK) !== 0
  if (fb && value.length < TAG_HDR + TAG_FB) return null
  return {
    kind: value[0], system: value[1], check: u16(value, 2), flags: value[4],
    fbChan: fb ? u16(value, 5) : 0, fbCheck: fb ? u16(value, 7) : 0,
    params: value.slice(fb ? TAG_HDR + TAG_FB : TAG_HDR),
  }
}

export function encodeTag(tag: ChannelTag): Uint8Array {
  const header = tag.flags & TAG_FALLBACK ? TAG_HDR + TAG_FB : TAG_HDR
  const out = new Uint8Array(header + tag.params.length)
  out[0] = tag.kind
  out[1] = tag.system
  put16(out, 2, tag.check)
  out[4] = tag.flags
  if (header > TAG_HDR) {
    put16(out, 5, tag.fbChan)
    put16(out, 7, tag.fbCheck)
  }
  out.set(tag.params, header)
  return out
}

// A tag applies to a channel record only when its name check matches and the record is a safe stand-in shape
// (DMR receive-only) or the tag says the base record stands on its own.
export function tagLive(tag: ChannelTag | null, record: { name: string; mode: 'FM' | 'DMR'; rxOnly: boolean }): boolean {
  if (!tag) return false
  return tag.check === nameCheck(record.name)
    && ((tag.flags & TAG_BASE_OWN) !== 0 || (record.mode === 'DMR' && record.rxOnly))
}

// --- P25 conventional (kind 2) ---

export const NAC_DEFAULT = 0x293
export const NAC_ANY = 0xf7e
export const NAC_REPEAT_ANY = 0xf7f
const NAC_SET = 0x8000

const nacField = (word: number, fallback: number): number =>
  (word & NAC_SET) && !(word & 0x7000) ? word & 0x0fff : fallback
const nacOut = (value: number, fallback: number): number =>
  value === fallback ? 0 : NAC_SET | (value & 0x0fff)

function decodeP25(bytes: Uint8Array): ChannelKindParams {
  const squelch = bytes[0] & 3
  let rx = nacField(u16(bytes, 1), NAC_DEFAULT)
  if (rx === NAC_REPEAT_ANY) rx = NAC_DEFAULT
  const txDefault = rx === NAC_ANY ? NAC_DEFAULT : rx
  let tx = nacField(u16(bytes, 3), txDefault)
  if (tx === NAC_ANY || tx === NAC_REPEAT_ANY) tx = txDefault
  return { squelch: squelch === 1 ? 1 : 0, rxNac: rx, txNac: tx }
}

function encodeP25(params: ChannelKindParams, prev: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(Math.max(5, prev?.length ?? 0))
  if (prev) out.set(prev)
  const rx = params.rxNac ?? NAC_DEFAULT
  const tx = params.txNac ?? (rx === NAC_ANY ? NAC_DEFAULT : rx)
  out[0] = (out[0] & ~3) | (params.squelch === 1 ? 1 : 0)
  put16(out, 1, nacOut(rx, NAC_DEFAULT))
  put16(out, 3, nacOut(tx, rx === NAC_ANY ? NAC_DEFAULT : rx))
  return out
}

// --- NXDN conventional (kind 4) ---

export const RAN_MAX = 63
const TX_RAN_SET = 0x80
const TX_RAN_DEFAULT = 1
const RATE_4800 = 4
const nxdnTxDefault = (rx: number): number => (rx !== 0 ? rx : TX_RAN_DEFAULT)

function decodeNxdn(bytes: Uint8Array): ChannelKindParams {
  const flags = bytes[0] ?? 0
  let rx = bytes[1] ?? 0
  if (rx > RAN_MAX) rx = 0
  const txRaw = bytes[2] ?? 0
  const params: ChannelKindParams = {
    rate9600: (flags & RATE_4800) === 0,
    squelch: (flags & 3) === 1 ? 1 : 0,
    rxRan: rx,
    txRan: (txRaw & 0xc0) === TX_RAN_SET ? txRaw & RAN_MAX : nxdnTxDefault(rx),
  }
  if (bytes.length >= 5 && bytes[3] === 1) params.txKeyId = bytes[4]
  return params
}

function encodeNxdn(params: ChannelKindParams, prev: Uint8Array | null): Uint8Array {
  const withKey = params.txKeyId != null
  const out = new Uint8Array(Math.max(withKey ? 5 : 3, prev?.length ?? 0))
  if (prev) out.set(prev)
  const rx = params.rxRan != null && params.rxRan >= 0 && params.rxRan <= RAN_MAX ? params.rxRan : 0
  const tx = params.txRan ?? nxdnTxDefault(rx)
  out[0] = (out[0] & ~7) | (params.squelch === 1 ? 1 : 0) | (params.rate9600 === false ? RATE_4800 : 0)
  out[1] = rx
  out[2] = tx === nxdnTxDefault(rx) ? 0 : TX_RAN_SET | (tx & RAN_MAX)
  if (withKey) {
    out[3] = 1
    out[4] = params.txKeyId as number
  } else if (out.length >= 5 && out[3] === 1) {
    out.fill(0, 3, 5)
  }
  return out
}

// --- YSF (kind 103) ---

export const DGID_MAX = 99

function decodeYsf(bytes: Uint8Array): ChannelKindParams {
  const tx = bytes[0] ?? 0
  const rx = bytes[1] ?? 0
  return {
    txDgid: tx <= DGID_MAX ? tx : 0,
    rxDgid: rx <= DGID_MAX ? rx : 0,
    txVw: ((bytes[2] ?? 0) & 1) !== 0,
  }
}

function encodeYsf(params: ChannelKindParams, prev: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(Math.max(3, prev?.length ?? 0))
  if (prev) out.set(prev)
  out[0] = (params.txDgid ?? 0) >= 0 && (params.txDgid ?? 0) <= DGID_MAX ? params.txDgid as number : 0
  out[1] = (params.rxDgid ?? 0) >= 0 && (params.rxDgid ?? 0) <= DGID_MAX ? params.rxDgid as number : 0
  out[2] = params.txVw ? 1 : 0
  return out
}

export function decodeKindParams(kind: number, bytes: Uint8Array): ChannelKindParams | null {
  if (kind === 2) return decodeP25(bytes)
  if (kind === 4) return decodeNxdn(bytes)
  if (kind === 103) return decodeYsf(bytes)
  return null
}

export function defaultKindParams(kind: number): ChannelKindParams | null {
  if (kind === 2) return { squelch: 0, rxNac: NAC_DEFAULT, txNac: NAC_DEFAULT }
  if (kind === 4) return { rate9600: true, squelch: 0, rxRan: 0, txRan: TX_RAN_DEFAULT }
  if (kind === 103) return { txDgid: 0, rxDgid: 0, txVw: false }
  return null
}

export function encodeKindParams(kind: number, params: ChannelKindParams | null, prev: Uint8Array | null): Uint8Array {
  if (!params) return prev ? prev.slice() : new Uint8Array(0)
  if (kind === 2) return encodeP25(params, prev)
  if (kind === 4) return encodeNxdn(params, prev)
  if (kind === 103) return encodeYsf(params, prev)
  return prev ? prev.slice() : new Uint8Array(0)
}

export function sameKindParams(a: ChannelKindParams | null | undefined, b: ChannelKindParams | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) {
    if ((a as Record<string, unknown>)[key] !== (b as Record<string, unknown>)[key]) return false
  }
  return true
}