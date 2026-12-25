// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The image stamp (docs/spec/image-stamp.md): the 32-byte record the flasher fills before it writes an image, here
// the radio's model. Port of site/static/js/flasher/stamp.js. A release's manifest names the record's offset and its
// hash covers the blank image: verify the manifest first (manifest.ts), then patch a copy. An image without one (a
// local build) is searched for the magic, which must appear once. A board whose flash-boards entry has stamp: null
// (Linton LD-6100) stamps nothing and the image goes as it is.

export const STAMP_MAGIC = 'RFoundryStmp'
export const STAMP_SIZE = 32
export const STAMP_VERSION = 1
export const STAMP_MODEL_AT = 16
export const STAMP_MODEL_MAX = 15

export interface StampManifest {
  stamp?: { offset: number | string; size?: number | string }
}

export interface StampConfig {
  default: string
  looks?: Record<string, string>
  identity?: Record<string, string>
}

export class StampError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StampError'
  }
}

export const validModel = (text: unknown): text is string =>
  typeof text === 'string' && text.length > 0 && text.length <= STAMP_MODEL_MAX && /^[\x20-\x7E]+$/.test(text)

function magicAt(image: Uint8Array, off: number): boolean {
  if (off < 0 || off + STAMP_MAGIC.length > image.length) return false
  for (let i = 0; i < STAMP_MAGIC.length; i++) if (image[off + i] !== STAMP_MAGIC.charCodeAt(i)) return false
  return true
}

// The record's offset in image, or null when the image has none (a build from before the stamp): the manifest's offset
// when it names one, else the one place the magic appears.
export function findStamp(image: Uint8Array, manifest: StampManifest | null = null): number | null {
  const st = manifest?.stamp
  if (st) {
    const off = Number(st.offset)
    if (Number(st.size ?? STAMP_SIZE) !== STAMP_SIZE || !magicAt(image, off))
      throw new StampError(`the manifest's image stamp at 0x${off.toString(16).toUpperCase()} holds no stamp record`)
    return off
  }
  const offs: number[] = []
  const first = STAMP_MAGIC.charCodeAt(0)
  for (let i = image.indexOf(first); i >= 0 && i + STAMP_MAGIC.length <= image.length; i = image.indexOf(first, i + 1))
    if (magicAt(image, i)) offs.push(i)
  if (offs.length > 1) throw new StampError(`the image stamp's magic appears ${offs.length} times: not a RadioFoundry image as built`)
  return offs.length ? offs[0] : null
}

// The stamped model at off, "" when blank or malformed (as the radio reads it).
export function readStamp(image: Uint8Array, off: number): string {
  if (off + STAMP_SIZE > image.length || image[off + STAMP_MAGIC.length] !== STAMP_VERSION) return ''
  let s = ''
  for (let i = off + STAMP_MODEL_AT; i < off + STAMP_SIZE; i++) {
    if (image[i] === 0) return s
    if (image[i] < 0x20 || image[i] > 0x7e) return ''
    s += String.fromCharCode(image[i])
  }
  return ''
}

// A copy of image with model stamped in, or image itself when model is null.
export function patchStamp(image: Uint8Array, model: string | null, manifest: StampManifest | null = null): Uint8Array {
  if (model == null) return image
  if (!validModel(model)) throw new StampError(`model ${model}: the image stamp holds 1 to ${STAMP_MODEL_MAX} printable ASCII characters`)
  const off = findStamp(image, manifest)
  if (off === null) throw new StampError(`the image has no image stamp (a build from before it): it can't carry the model ${model}`)
  if (image[off + STAMP_MAGIC.length] !== STAMP_VERSION)
    throw new StampError(`the image stamp is version ${image[off + STAMP_MAGIC.length]}; this flasher writes version ${STAMP_VERSION}`)
  const out = image.slice()
  out.fill(0, off + STAMP_MODEL_AT, off + STAMP_SIZE)
  for (let i = 0; i < model.length; i++) out[off + STAMP_MODEL_AT + i] = model.charCodeAt(i)
  return out
}

// {model, why} the flasher stamps; model null for none. stamp: the board's entry ({default, looks, identity}),
// or null: the board stamps nothing. running: VERSION model= of the RadioFoundry being replaced.
export function chooseStamp(
  stamp: StampConfig | null | undefined,
  { running = null, identity = null, look = null }: { running?: string | null; identity?: string | null; look?: string | null } = {},
): { model: string | null; why: string | null } {
  if (!stamp) return { model: null, why: null }
  if (validModel(running || '')) return { model: running, why: 'running' }
  if (identity != null && Object.hasOwn(stamp.identity || {}, identity)) return { model: stamp.identity![identity], why: 'identity' }
  if (look && Object.hasOwn(stamp.looks || {}, look)) return { model: stamp.looks![look], why: 'look' }
  return { model: stamp.default, why: 'default' }
}

// The image the flasher writes: verified against its manifest already, stamped when the board stamps a model.
export function stampFor(
  stamp: StampConfig | null | undefined,
  image: Uint8Array,
  manifest: StampManifest | null,
  ctx: Parameters<typeof chooseStamp>[1] = {},
): { image: Uint8Array; model: string | null; why: string | null } {
  const { model, why } = chooseStamp(stamp, ctx)
  if (model === null || findStamp(image, manifest) === null) return { image, model: null, why: null }
  return { image: patchStamp(image, model, manifest), model, why }
}