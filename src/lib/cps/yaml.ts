// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The YAML subset a qdmr codeplug file uses (docs/spec/qdmr-yaml.md 2): block maps and lists, flow maps and lists,
// plain, single- and double-quoted scalars, literal and folded block scalars, comments, document markers and local
// tags (!default). Anchors, aliases, complex keys and multiple documents are refused with a YamlError. Migrated from
// the RadioFoundry site's codeplug/yaml.js (parser only; the LD-6100 site imports qdmr files).

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue } | Tag

// A tagged value: !default "" parses to new Tag("!default", "")
export class Tag {
  tag: string
  value: YamlValue
  constructor(tag: string, value: YamlValue) {
    this.tag = tag
    this.value = value
  }
}

export class YamlError extends Error {
  line?: number
  constructor(message: string, line?: number) {
    super(line ? `line ${line}: ${message}` : message)
    this.name = 'YamlError'
    this.line = line
  }
}

interface SourceLine {
  indent: number
  text: string
  raw: string
  line: number
}

// Lines with their indent, comments removed; blank and comment-only lines kept as indent -1 placeholders. A line that
// holds a block scalar's text keeps its raw form, since # there is text.
function lines(text: string): SourceLine[] {
  const out: SourceLine[] = []
  const src = String(text).replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let i = 0; i < src.length; i++) {
    const raw = src[i]
    if (raw.includes('\t') && /^\s*\t/.test(raw)) throw new YamlError('tab in indentation', i + 1)
    const body = stripComment(raw)
    const t = body.trim()
    if (t === '') {
      out.push({ indent: -1, text: '', raw, line: i + 1 })
      continue
    }
    if (/^(---|\.\.\.)(\s|$)/.test(body)) {
      if (t.startsWith('...')) break
      if (out.some((line) => line.indent >= 0)) throw new YamlError('more than one document', i + 1)
      const rest = t.slice(3).trim()
      if (rest) out.push({ indent: 0, text: rest, raw, line: i + 1 })
      continue
    }
    if (t.startsWith('%')) continue // a directive
    out.push({ indent: body.length - body.trimStart().length, text: t, raw, line: i + 1 })
  }
  return out
}

// The line without its comment: # after whitespace (or at the start) and outside quotes
function stripComment(s: string): string {
  let quote: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) {
        if (quote === "'" && s[i + 1] === "'") i++
        else quote = null
      }
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s[{,:-]/.test(s[i - 1])) quote = c
    } else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i).replace(/\s+$/, '')
    }
  }
  return s.replace(/\s+$/, '')
}

export function parse(text: string): YamlValue {
  const parser = new BlockParser(lines(text))
  parser.skipBlank()
  if (parser.done()) return null
  const value = parser.node(parser.cur().indent)
  parser.skipBlank()
  if (!parser.done()) throw new YamlError('unexpected text', parser.cur().line)
  return value
}

const isSeqItem = (text: string): boolean => text === '-' || text.startsWith('- ')

class BlockParser {
  private ls: SourceLine[]
  i = 0
  constructor(lines: SourceLine[]) {
    this.ls = lines
  }
  done(): boolean { return this.i >= this.ls.length }
  cur(): SourceLine { return this.ls[this.i] }
  skipBlank(): void {
    while (!this.done() && this.cur().indent < 0) this.i++
  }

  // The node whose first line is the current one, at this indent
  node(indent: number): YamlValue {
    const line = this.cur()
    if (isSeqItem(line.text)) return this.seq(indent)
    if (keyOf(line.text, line.line)) return this.map(indent)
    this.i++
    return this.inlineRest(line.text, line, indent)
  }

  private seq(indent: number): YamlValue[] {
    const out: YamlValue[] = []
    for (;;) {
      this.skipBlank()
      if (this.done()) break
      const line = this.cur()
      if (line.indent !== indent || !isSeqItem(line.text)) {
        if (line.indent > indent) throw new YamlError('bad indentation', line.line)
        break
      }
      const rest = line.text.slice(1).trimStart()
      if (rest === '') {
        this.i++
        out.push(this.child(indent))
      } else {
        // "- key: value" opens a map whose keys line up with "key"; "- - x" a nested list
        const inner = line.indent + (line.text.length - rest.length)
        if (isSeqItem(rest) || keyOf(rest, line.line)) {
          this.ls[this.i] = { ...line, indent: inner, text: rest }
          out.push(this.node(inner))
        } else {
          this.i++
          out.push(this.inlineRest(rest, line, indent))
        }
      }
    }
    return out
  }

  private map(indent: number): { [key: string]: YamlValue } {
    const out: { [key: string]: YamlValue } = {}
    for (;;) {
      this.skipBlank()
      if (this.done()) break
      const line = this.cur()
      if (line.indent !== indent) {
        if (line.indent > indent) throw new YamlError('bad indentation', line.line)
        break
      }
      if (isSeqItem(line.text)) break
      const kv = keyOf(line.text, line.line)
      if (!kv) throw new YamlError('expected a key', line.line)
      if (Object.prototype.hasOwnProperty.call(out, kv.key)) throw new YamlError(`duplicate key ${kv.key}`, line.line)
      this.i++
      if (kv.rest === '') {
        // the value is on the following lines: deeper, or a list at the same indent
        this.skipBlank()
        if (!this.done() && this.cur().indent === indent && isSeqItem(this.cur().text)) out[kv.key] = this.seq(indent)
        else out[kv.key] = this.child(indent)
      } else {
        out[kv.key] = this.inlineRest(kv.rest, line, indent)
      }
    }
    return out
  }

  // The block node below a line at indent, or null if none follows
  private child(indent: number): YamlValue {
    this.skipBlank()
    if (this.done() || this.cur().indent <= indent) return null
    return this.node(this.cur().indent)
  }

  // An inline value; a block scalar or a flow collection may continue on the following lines
  private inlineRest(input: string, line: SourceLine, indent: number): YamlValue {
    let text = input
    let tag: string | null = null
    const m = /^(![\w!-]*)(?:\s+|$)/.exec(text)
    if (m) {
      tag = m[1]
      text = text.slice(m[0].length)
    }
    if (/^[&*]/.test(text)) throw new YamlError('anchors and aliases are not supported', line.line)
    let value: YamlValue
    if (/^[|>][-+0-9]*$/.test(text)) {
      value = this.blockScalar(text, indent)
    } else if (text === '' && tag) {
      value = this.child(indent)
    } else {
      // a flow collection or a quoted scalar left open continues on the next lines
      while (open(text) && !this.done()) {
        const next = this.cur()
        this.i++
        if (next.indent >= 0) text += ' ' + next.text
      }
      const flowParser = new FlowParser(text, line.line)
      value = flowParser.value(false)
      flowParser.end()
    }
    return tag ? new Tag(tag, value) : value
  }

  private blockScalar(head: string, indent: number): string {
    const folded = head[0] === '>'
    const chomp = head.includes('-') ? 'strip' : head.includes('+') ? 'keep' : 'clip'
    const body: string[] = []
    let blockIndent: number | null = null
    while (!this.done()) {
      const line = this.cur()
      const lead = line.raw.length - line.raw.trimStart().length
      if (line.raw.trim() !== '' && lead <= indent) break
      if (blockIndent === null && line.raw.trim() !== '') blockIndent = lead
      body.push(line.raw.trim() === '' ? '' : line.raw.slice(blockIndent ?? lead))
      this.i++
    }
    let s: string
    if (folded) {
      s = ''
      body.forEach((x, index) => {
        if (index === 0) s = x
        else if (x === '' || body[index - 1] === '') s += '\n' + x
        else s += ' ' + x
      })
    } else s = body.join('\n')
    s = s.replace(/\n+$/, '')
    if (chomp === 'clip' && s) s += '\n'
    if (chomp === 'keep') s += '\n'
    return s
  }
}

interface KeySplit { key: string; rest: string }

// {key, rest} if the text starts a map entry ("key: value" or "key:"), else null
function keyOf(text: string, line: number): KeySplit | null {
  if (text.startsWith('? ')) throw new YamlError('complex keys are not supported', line)
  if (text[0] === '{' || text[0] === '[') return null
  let key: string
  let i: number
  if (text[0] === '"' || text[0] === "'") {
    const flowParser = new FlowParser(text, line)
    key = flowParser.quoted()
    i = flowParser.i
  } else {
    const m = /^[^#:]*?(?=:(\s|$))/.exec(text)
    if (!m || m[0] === '' || (/^[-?|>!&*%@`]/.test(m[0]) && !/^-\w/.test(m[0]))) return null
    key = m[0].trim()
    i = m[0].length
  }
  if (text[i] !== ':' || (i + 1 < text.length && !/\s/.test(text[i + 1]))) return null
  return { key: String(key), rest: text.slice(i + 1).trim() }
}

// True while a flow collection or a quoted scalar in the text isn't closed
function open(text: string): boolean {
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\' && quote === '"') i++
      else if (c === quote) {
        if (quote === "'" && text[i + 1] === "'") i++
        else quote = null
      }
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(text[i - 1]))) quote = c
    else if (c === '[' || c === '{') depth++
    else if (c === ']' || c === '}') depth--
  }
  return quote !== null || depth > 0
}

class FlowParser {
  s: string
  i = 0
  line: number
  constructor(s: string, line: number) {
    this.s = s
    this.line = line
  }
  private err(msg: string): YamlError { return new YamlError(msg, this.line) }
  private ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++
  }
  end(): void {
    this.ws()
    if (this.i < this.s.length) throw this.err(`unexpected "${this.s.slice(this.i, this.i + 10)}"`)
  }

  // One value; inFlow: inside [] or {}, where , ] } end a plain scalar
  value(inFlow: boolean): YamlValue {
    this.ws()
    let tag: string | null = null
    const m = /^![\w!-]*/.exec(this.s.slice(this.i))
    if (m) {
      tag = m[0]
      this.i += m[0].length
      this.ws()
    }
    const c = this.s[this.i]
    let value: YamlValue
    if (c === '&' || c === '*') throw this.err('anchors and aliases are not supported')
    if (c === '[') value = this.list()
    else if (c === '{') value = this.mapping()
    else if (c === '"' || c === "'") value = this.quoted()
    else value = this.plain(inFlow)
    return tag ? new Tag(tag, value) : value
  }

  private list(): YamlValue[] {
    const out: YamlValue[] = []
    this.i++
    for (;;) {
      this.ws()
      if (this.s[this.i] === ']') {
        this.i++
        return out
      }
      out.push(this.value(true))
      this.ws()
      if (this.s[this.i] === ',') this.i++
      else if (this.s[this.i] !== ']') throw this.err('expected , or ]')
    }
  }

  private mapping(): { [key: string]: YamlValue } {
    const out: { [key: string]: YamlValue } = {}
    this.i++
    for (;;) {
      this.ws()
      if (this.s[this.i] === '}') {
        this.i++
        return out
      }
      const key = this.s[this.i] === '"' || this.s[this.i] === "'" ? this.quoted() : this.plain(true, true)
      this.ws()
      let value: YamlValue = null
      if (this.s[this.i] === ':') {
        this.i++
        value = this.value(true)
      }
      out[String(key)] = value
      this.ws()
      if (this.s[this.i] === ',') this.i++
      else if (this.s[this.i] !== '}') throw this.err('expected , or }')
    }
  }

  quoted(): string {
    const quote = this.s[this.i++]
    let out = ''
    for (;;) {
      if (this.i >= this.s.length) throw this.err('unclosed quote')
      const c = this.s[this.i++]
      if (c === quote) {
        if (quote === "'" && this.s[this.i] === "'") {
          out += "'"
          this.i++
          continue
        }
        return out
      }
      if (c === '\\' && quote === '"') out += this.escape()
      else out += c
    }
  }

  private escape(): string {
    const c = this.s[this.i++]
    const simple: { [key: string]: string } = {
      0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
      ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029',
    }
    if (c in simple) return simple[c]
    const len = ({ x: 2, u: 4, U: 8 } as { [key: string]: number })[c]
    if (!len) throw this.err(`unknown escape \\${c}`)
    const hex = this.s.slice(this.i, this.i + len)
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== len) throw this.err('bad escape')
    this.i += len
    return String.fromCodePoint(parseInt(hex, 16))
  }

  // A plain scalar, resolved to null, a boolean, a number or a string; asKey: stops at ':' too
  plain(inFlow: boolean, asKey = false): YamlValue {
    const start = this.i
    while (this.i < this.s.length) {
      const c = this.s[this.i]
      if (inFlow && (c === ',' || c === ']' || c === '}')) break
      if (c === ':' && (asKey || inFlow) && (this.i + 1 >= this.s.length || /[\s,\]}]/.test(this.s[this.i + 1]))) break
      this.i++
    }
    return resolve(this.s.slice(start, this.i).trim())
  }
}

// The core schema's resolution of a plain scalar
export function resolve(s: string): YamlValue {
  if (s === '' || s === '~' || /^(null|Null|NULL)$/.test(s)) return null
  if (/^(true|True|TRUE)$/.test(s)) return true
  if (/^(false|False|FALSE)$/.test(s)) return false
  if (/^[-+]?\d+$/.test(s)) return Number(s)
  if (/^0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16)
  if (/^[-+]?(\.\d+|\d+(\.\d*)?)([eE][-+]?\d+)?$/.test(s)) return Number(s)
  return s
}