// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Flasher diagnostics: notes, wire events and errors kept for the log box and a downloadable "Report a Problem"
// archive. Mirrors the role of site/static/js/flasher/diag.js: stages are named, failures print to the console as
// `[rfoundry] <stage> failed:` and nothing is uploaded anywhere.

export type DiagLevel = 'note' | 'wire' | 'error'

export interface DiagEntry {
  time: string
  level: DiagLevel
  stage?: string
  message: string
}

export interface DiagReport {
  format: 'rfoundry-diag/1'
  created: string
  entries: DiagEntry[]
  context: Record<string, unknown>
}

export class DiagLog {
  entries: DiagEntry[] = []
  private max: number
  private consoleError: (message?: unknown, ...rest: unknown[]) => void

  constructor({ max = 600, consoleError = console.error.bind(console) }: { max?: number; consoleError?: (message?: unknown, ...rest: unknown[]) => void } = {}) {
    this.max = max
    this.consoleError = consoleError
  }

  private add(level: DiagLevel, message: string, stage?: string): DiagEntry {
    const entry: DiagEntry = { time: new Date().toISOString(), level, ...(stage ? { stage } : {}), message }
    this.entries.push(entry)
    if (this.entries.length > this.max) this.entries.splice(0, this.entries.length - this.max)
    return entry
  }

  note(message: string, stage?: string): DiagEntry { return this.add('note', message, stage) }
  wire(message: string, stage?: string): DiagEntry { return this.add('wire', message, stage) }

  error(stage: string, error: unknown): DiagEntry {
    const message = error instanceof Error ? error.message : String(error)
    // Keep the console error in the raw protocol wording, prefixed with the stage, as upstream does.
    this.consoleError(`[rfoundry] ${stage} failed:`, error)
    return this.add('error', message, stage)
  }

  clear(): void { this.entries = [] }

  lines(): string[] {
    return this.entries.map((e) => `${e.time}  [${e.level}${e.stage ? ' ' + e.stage : ''}]  ${e.message}`)
  }

  text(): string { return this.lines().join('\n') }

  report(context: Record<string, unknown> = {}): DiagReport {
    return { format: 'rfoundry-diag/1', created: new Date().toISOString(), entries: this.entries.slice(), context }
  }
}