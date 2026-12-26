// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Channel names share the firmware CODEPLUG_NAME_LEN limit: 16 UTF-8 bytes in the codeplug record, NUL/0xFF padded.
// Chinese characters take 3 bytes, ASCII takes 1; trimming must never cut a UTF-8 sequence in half.
export const CHANNEL_NAME_MAX_BYTES = 16

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length
}

export function clipChannelName(text: string, maxBytes = CHANNEL_NAME_MAX_BYTES): string {
  if (maxBytes <= 0) return ''
  const bytes = encoder.encode(text)
  if (bytes.length <= maxBytes) return text
  let size = maxBytes
  while (size > 0 && (bytes[size] & 0xc0) === 0x80) size--
  return decoder.decode(bytes.subarray(0, size))
}

export function channelNameWithinLimit(text: string, maxBytes = CHANNEL_NAME_MAX_BYTES): boolean {
  return utf8ByteLength(text) <= maxBytes
}