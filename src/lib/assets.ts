// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
export function assetUrl(name: string): string {
  return `${import.meta.env.BASE_URL}assets/${name}`
}
