// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Browser download and compact size formatting helpers for the local tools.

import { formatNumber } from '../format.ts'

export function formatByteSize(size: number, locale: string): string {
  if (size >= 1024 * 1024) return `${formatNumber(size / 1024 / 1024, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MB`
  if (size >= 1024) return `${formatNumber(size / 1024, locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`
  return `${formatNumber(size, locale)} B`
}

export function downloadBytes(name: string, data: Uint8Array, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function downloadText(name: string, text: string, type = 'text/plain;charset=utf-8'): void {
  downloadBytes(name, new TextEncoder().encode(text), type)
}