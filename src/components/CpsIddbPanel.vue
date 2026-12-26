<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- DMR ID database (IDDB, formats N and C) editor: local codeplug image editing, RadioID / list import, CSV export,
     and reading / writing the database over the CPS serial session (differential sectors, read-back verified). -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from './StatusBadge.vue'
import type { CodeplugDocument } from '../lib/cps/codeplug'
import type { Ld6100CpsSession } from '../lib/cps/serial'
import {
  IDDB_END, TEXT_LENGTHS, TEXT_MAX, cleanText, estimateIddb, iddbImageOf, readHeader, readIddb, recordSize, unreadable, writeIddb,
  type IddbRecord,
} from '../lib/cps/iddb'
import {
  DEFAULT_TEMPLATE, TEMPLATES, formatRecord, parseIddbCsv, parseIddbJson, parseRadioId, recordsToCsv, toIddbRecords,
  type RadioIdEntry,
} from '../lib/cps/radioid'

const props = defineProps<{ document: CodeplugDocument | null; session: Ld6100CpsSession | null; busy: boolean }>()
const emit = defineEmits<{ touch: []; message: [text: string]; lock: [boolean]; cancel: [] }>()
const { t } = useI18n()

const SHOWN = 200
const TEXT_CHOICES = [16, 24, 32, 48]
const CUSTOM = '__custom__'

const records = ref<IddbRecord[]>([])
const format = ref<'N' | 'C'>('N')
const textLen = ref(32)
const source = ref<'none' | 'document' | 'radio'>('none')
const unreadableHeader = ref(false)
const dirty = ref(false)
const radioReady = ref(false)
const op = ref<'reading' | 'writing' | null>(null)
const cancelRequested = ref(false)
const progress = ref({ done: 0, total: 0 })
const search = ref('')
const listInput = ref<HTMLInputElement | null>(null)
const importKind = ref<'rid' | 'list'>('rid')

const importEntries = ref<RadioIdEntry[] | null>(null)
const importName = ref('')
const tplChoice = ref<string>(DEFAULT_TEMPLATE)
const customTpl = ref<string>(DEFAULT_TEMPLATE)
const upper = ref(true)
const importMax = ref(32)
const importMode = ref<'replace' | 'merge'>('replace')

const estimate = ref({ bytes: 0, fit: 0, capacity: 0 })
let estimateTimer = 0

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const validId = (id: number) => Number.isInteger(id) && id >= 1 && id <= 0xffffff
const validText = (text: string) => typeof text === 'string' && text.length <= TEXT_MAX && /^[ 0-9A-Za-z.]*$/.test(text)
const validRecords = computed(() => records.value.every((row) => validId(row.id) && validText(row.text))
  && new Set(records.value.map((row) => row.id)).size === records.value.length)
const disabled = computed(() => props.busy || op.value !== null)
const progressPercent = computed(() => progress.value.total ? Math.floor(progress.value.done * 100 / progress.value.total) : 0)
const docLimit = computed(() => props.document?.bytes.length ?? 0)
const limit = computed(() => source.value === 'radio' ? IDDB_END : (docLimit.value || IDDB_END))
const docLimitLabel = computed(() => `0x${(docLimit.value || 0x120000).toString(16)}`)

const sourceLabel = computed(() => source.value === 'radio' ? t('cps.iddbSourceRadio') : source.value === 'document' ? t('cps.iddbSourceDoc') : t('cps.iddbSourceEmpty'))
const capacityText = computed(() => format.value === 'C'
  ? t('cps.iddbCapacityC', { bytes: estimate.value.bytes.toLocaleString(), fit: estimate.value.fit === Number.POSITIVE_INFINITY ? '∞' : estimate.value.fit.toLocaleString() })
  : t('cps.iddbCapacityN', { rec: recordSize(textLen.value), bytes: estimate.value.bytes.toLocaleString(), capacity: estimate.value.capacity.toLocaleString() }))

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return records.value
  return records.value.filter((row) => String(row.id).includes(query) || row.text.toLowerCase().includes(query))
})
const shown = computed(() => filtered.value.slice(0, SHOWN))

const effectiveTemplate = computed(() => (tplChoice.value === CUSTOM ? customTpl.value : tplChoice.value) || DEFAULT_TEMPLATE)
const importMaxClamped = computed(() => Math.max(1, Math.min(TEXT_MAX, Number(importMax.value) || TEXT_MAX)))
const preview = computed(() => (importEntries.value ?? []).slice(0, 3).map((entry) => ({
  id: entry.id, text: formatRecord(entry, effectiveTemplate.value, { upper: upper.value, max: importMaxClamped.value }),
})))

function longestText(list: IddbRecord[]): number { return list.reduce((n, row) => Math.max(n, row.text.length), 0) }
function fitTextLen(longest: number): number { return TEXT_LENGTHS.find((n) => n >= longest) ?? TEXT_MAX }

function refreshEstimate() {
  window.clearTimeout(estimateTimer)
  const run = () => {
    const list = records.value.filter((row) => validId(row.id)).map((row) => ({ id: row.id, text: cleanText(row.text).slice(0, TEXT_MAX) }))
    try { estimate.value = estimateIddb(list, { format: format.value, textLen: textLen.value, end: limit.value }) }
    catch { estimate.value = { bytes: 0, fit: 0, capacity: 0 } }
  }
  if (format.value === 'N') run()
  else estimateTimer = window.setTimeout(run, 350)
}

function markDirty() {
  dirty.value = true
  emit('touch')
  refreshEstimate()
}

function loadFromDocument() {
  records.value = []
  format.value = 'N'
  textLen.value = 32
  source.value = 'none'
  unreadableHeader.value = false
  dirty.value = false
  const doc = props.document
  if (doc) {
    const bytes = doc.bytes
    const header = readHeader(bytes)
    if (header) {
      records.value = readIddb(bytes).map((row) => ({ ...row }))
      source.value = 'document'
      if (header.format === 'C') { format.value = 'C'; textLen.value = fitTextLen(longestText(records.value)) }
      else {
        format.value = 'N'
        textLen.value = header.format === 'N' && (TEXT_LENGTHS as readonly number[]).includes(header.textLen) ? header.textLen : fitTextLen(longestText(records.value))
      }
    } else {
      unreadableHeader.value = unreadable(bytes)
    }
  }
  refreshEstimate()
}

function reloadFromDocument() {
  importEntries.value = null
  loadFromDocument()
  emit('message', t('cps.iddbDocReloaded'))
}

function setFormat(next: 'N' | 'C') {
  if (next === format.value) return
  format.value = next
  if (next === 'N') textLen.value = fitTextLen(longestText(records.value))
  markDirty()
}
function setTextLen(value: number) {
  if (!(TEXT_LENGTHS as readonly number[]).includes(value)) return
  textLen.value = value
  markDirty()
}

function applyToDocument(announce = true): boolean {
  const doc = props.document
  if (!doc) { emit('message', t('cps.iddbNoDoc')); return false }
  if (!validRecords.value) { emit('message', t('cps.iddbBadRecords')); return false }
  const list = records.value.map((row) => ({ id: Number(row.id), text: cleanText(row.text).slice(0, TEXT_MAX) }))
  const end = doc.bytes.length
  if (format.value === 'N') {
    const fit = estimateIddb(list, { format: 'N', textLen: textLen.value, end }).fit
    if (list.length > fit && !window.confirm(t('cps.iddbDropConfirm', { fit, dropped: list.length - fit }))) return false
  }
  let result: ReturnType<typeof writeIddb>
  try { result = writeIddb(iddbImageOf(doc.bytes), list, { format: format.value, textLen: textLen.value, end }) }
  catch (error) { emit('message', t('cps.opFailed', { error: errorText(error) })); return false }
  records.value = [...list].sort((a, b) => a.id - b.id).slice(0, result.count).map((row) => ({ ...row }))
  source.value = readHeader(doc.bytes) ? 'document' : 'none'
  unreadableHeader.value = false
  dirty.value = false
  emit('touch')
  refreshEstimate()
  if (announce) emit('message', t('cps.iddbApplied', { count: result.count, format: format.value }))
  return true
}

async function cancelRadioOp() {
  if (!props.session || !op.value || cancelRequested.value) return
  cancelRequested.value = true
  const current = props.session
  emit('cancel')
  await current.close().catch(() => undefined)
}

function preventUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }

async function readRadioIddb() {
  if (!props.session) { emit('message', t('cps.iddbRadioNotConnected')); return }
  if (disabled.value) return
  op.value = 'reading'
  emit('lock', true)
  progress.value = { done: 0, total: 0 }
  window.addEventListener('beforeunload', preventUnload)
  try {
    const snap = await props.session.readIddb((done, total) => { progress.value = { done, total } })
    records.value = snap.records.map((row) => ({ ...row }))
    const header = snap.header
    unreadableHeader.value = header === null && unreadable(snap.image)
    if (header?.format === 'C') { format.value = 'C'; textLen.value = fitTextLen(longestText(records.value)) }
    else {
      format.value = 'N'
      textLen.value = header?.format === 'N' && (TEXT_LENGTHS as readonly number[]).includes(header.textLen) ? header.textLen : fitTextLen(longestText(records.value))
    }
    source.value = header ? 'radio' : 'none'
    radioReady.value = true
    dirty.value = false
    importEntries.value = null
    emit('message', t('cps.iddbRadioReadDone', { count: records.value.length, format: header?.format ?? '—' }))
  } catch (error) {
    emit('message', cancelRequested.value ? t('cps.iddbReadCancelled') : t('cps.opFailed', { error: errorText(error) }))
  } finally {
    cancelRequested.value = false
    window.removeEventListener('beforeunload', preventUnload)
    op.value = null
    progress.value = { done: 0, total: 0 }
    emit('lock', false)
    refreshEstimate()
  }
}

async function writeRadioIddb() {
  if (!props.session) { emit('message', t('cps.iddbRadioNotConnected')); return }
  if (!radioReady.value) { emit('message', t('cps.iddbNoRadioRead')); return }
  if (disabled.value) return
  if (!validRecords.value) { emit('message', t('cps.iddbBadRecords')); return }
  const list = records.value.map((row) => ({ id: Number(row.id), text: cleanText(row.text).slice(0, TEXT_MAX) }))
  const radioEstimate = estimateIddb(list, { format: format.value, textLen: textLen.value, end: IDDB_END })
  const count = format.value === 'N' ? Math.min(list.length, radioEstimate.fit) : list.length
  const dropped = format.value === 'N' ? Math.max(0, list.length - radioEstimate.fit) : 0
  let prompt = t('cps.iddbRadioConfirm', { count, format: format.value === 'C' ? 'C' : `N / ${textLen.value}` })
  if (dropped) prompt += `\n${t('cps.iddbDropConfirm', { fit: radioEstimate.fit, dropped })}`
  if (!window.confirm(prompt)) return
  op.value = 'writing'
  emit('lock', true)
  progress.value = { done: 0, total: 0 }
  window.addEventListener('beforeunload', preventUnload)
  try {
    const result = await props.session.writeIddb(list, { format: format.value, textLen: textLen.value }, (done, total) => { progress.value = { done, total } })
    const kept = [...list].sort((a, b) => a.id - b.id).slice(0, result.count).map((row) => ({ ...row }))
    records.value = kept
    dirty.value = false
    unreadableHeader.value = false
    if (props.document) {
      try {
        writeIddb(iddbImageOf(props.document.bytes), kept, { format: format.value, textLen: textLen.value, end: props.document.bytes.length })
        if (source.value !== 'radio') source.value = readHeader(props.document.bytes) ? 'document' : 'none'
        emit('touch')
      } catch { /* the radio database is larger than the local codeplug image: only the radio holds all of it */ }
    }
    emit('message', t('cps.iddbRadioWriteDone', {
      count: result.count, sectors: result.sectors,
      extra: result.dropped ? t('cps.iddbDropped', { dropped: result.dropped }) : '',
    }))
  } catch (error) {
    emit('message', cancelRequested.value ? t('cps.iddbWriteCancelled') : t('cps.opFailed', { error: errorText(error) }))
  } finally {
    cancelRequested.value = false
    window.removeEventListener('beforeunload', preventUnload)
    op.value = null
    progress.value = { done: 0, total: 0 }
    emit('lock', false)
    refreshEstimate()
  }
}

function pickImport(kind: 'rid' | 'list') {
  importKind.value = kind
  listInput.value?.click()
}
async function importPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const text = new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()))
  const asRadioId = () => {
    try {
      const entries = parseRadioId(text)
      importEntries.value = entries
      importName.value = file.name
      tplChoice.value = DEFAULT_TEMPLATE
      customTpl.value = DEFAULT_TEMPLATE
      upper.value = true
      importMax.value = format.value === 'C' ? TEXT_MAX : textLen.value
      importMode.value = records.value.length ? 'merge' : 'replace'
      emit('message', t('cps.iddbImportEntries', { count: entries.length }))
    } catch (error) {
      emit('message', t('cps.iddbImportBad', { error: errorText(error) }))
    }
  }
  if (importKind.value === 'rid') { asRadioId(); return }
  const trimmed = text.trim()
  if ((/\.json$/i.test(file.name) || trimmed.startsWith('[') || trimmed.startsWith('{')) && /"callsign"\s*:/i.test(text)) { asRadioId(); return }
  try {
    const isJson = /\.json$/i.test(file.name) || trimmed.startsWith('[') || trimmed.startsWith('{')
    const rows = isJson ? parseIddbJson(text) : parseIddbCsv(text)
    records.value = rows.map((row) => ({ ...row })).sort((a, b) => a.id - b.id)
    importEntries.value = null
    dirty.value = true
    emit('touch')
    refreshEstimate()
    emit('message', t('cps.iddbImportDone', { count: rows.length, total: records.value.length }))
  } catch (error) {
    emit('message', t('cps.iddbListBad', { error: errorText(error) }))
  }
}

function applyImport() {
  const entries = importEntries.value
  if (!entries) return
  try {
    const rows = toIddbRecords(entries, { template: effectiveTemplate.value, upper: upper.value, max: importMaxClamped.value })
    let next: IddbRecord[]
    if (importMode.value === 'merge' && records.value.length) {
      const map = new Map<number, string>()
      for (const row of records.value) map.set(Number(row.id), row.text)
      for (const row of rows) map.set(row.id, row.text)
      next = [...map.entries()].map(([id, text]) => ({ id, text })).sort((a, b) => a.id - b.id)
    } else {
      next = rows.map((row) => ({ ...row }))
    }
    records.value = next
    importEntries.value = null
    dirty.value = true
    emit('touch')
    refreshEstimate()
    emit('message', t('cps.iddbImportDone', { count: rows.length, total: next.length }))
  } catch (error) {
    emit('message', t('cps.iddbListBad', { error: errorText(error) }))
  }
}

function exportCsv() {
  const blob = new Blob([`\uFEFF${recordsToCsv(records.value.map((row) => ({ id: Number(row.id), text: cleanText(row.text).slice(0, TEXT_MAX) })))}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = 'ld6100-dmr-iddb.csv'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  emit('message', t('cps.iddbExportDone'))
}

function addRecord() {
  const highest = records.value.reduce((n, row) => Math.max(n, Number(row.id) || 0), 0)
  const id = highest < 0xffffff ? highest + 1 : 1
  records.value.push({ id, text: '' })
  records.value.sort((a, b) => Number(a.id) - Number(b.id))
  markDirty()
}
function removeRecord(row: IddbRecord) {
  records.value = records.value.filter((item) => item !== row)
  markDirty()
}
function clearAll() {
  if (!window.confirm(t('cps.iddbClearConfirm'))) return
  records.value = []
  markDirty()
}

function applyPending(): boolean { return applyToDocument(false) }
function hasPending(): boolean { return dirty.value }
defineExpose({ applyPending, hasPending })

watch(() => props.document, () => { importEntries.value = null; loadFromDocument() }, { immediate: true })
watch(() => props.session, () => { radioReady.value = false })
watch([format, textLen, limit], () => { refreshEstimate() })
onBeforeUnmount(() => { window.clearTimeout(estimateTimer) })
</script>

<template>
  <div class="iddb-panel">
    <input ref="listInput" class="visually-hidden" type="file" accept=".csv,.json,.txt,text/csv,application/json" @change="importPicked" />

    <div class="iddb-top">
      <div class="iddb-summary">
        <div class="iddb-meta">
          <span class="badge badge-info">{{ format === 'C' ? 'IDDB · C' : 'IDDB · N' }}</span>
          <span class="badge badge-soft">{{ t('cps.iddbCount', { count: records.length }) }}</span>
          <span class="iddb-source">{{ t('cps.iddbSource') }}: {{ sourceLabel }} · 0x50000–{{ source === 'radio' ? '0x4F0000' : docLimitLabel }}</span>
        </div>
        <p class="iddb-stats">{{ capacityText }}</p>
        <p class="code-note">{{ t('cps.iddbLimitHint') }}</p>
      </div>
      <div class="iddb-radio">
        <StatusBadge :tone="radioReady ? 'ok' : 'soft'">{{ radioReady ? t('cps.iddbRadioReady') : t('cps.iddbRadioNotRead') }}</StatusBadge>
        <button class="button button-small" :disabled="disabled || !session" @click="readRadioIddb">⇩ {{ op === 'reading' ? t('cps.iddbReading') : t('cps.iddbReadRadio') }}</button>
        <button class="button button-small button-primary" :disabled="disabled || !session || !radioReady || !validRecords || !!op" @click="writeRadioIddb">⇧ {{ op === 'writing' ? t('cps.iddbWriting') : t('cps.iddbWriteRadio') }}</button>
        <small v-if="!session">{{ t('cps.iddbRadioNotConnected') }}</small>
      </div>
    </div>

    <div v-if="op" class="cps-operation">
      <span>{{ op === 'reading' ? t('cps.iddbReading') : t('cps.iddbWriting') }}</span>
      <div class="progress"><i :style="{ width: `${progressPercent}%` }"></i></div>
      <small>{{ progress.total ? `${progressPercent}% · ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}` : t('cps.keepRadioConnected') }}</small>
      <button class="button button-small" :disabled="cancelRequested" @click="cancelRadioOp">{{ cancelRequested ? t('cps.cancelling') : t('cps.cancel') }}</button>
    </div>

    <div v-if="unreadableHeader" class="iddb-warning">⚠ {{ t('cps.iddbUnreadable') }}</div>
    <div v-if="!validRecords" class="iddb-warning">⚠ {{ t('cps.iddbBadRecords') }}</div>

    <div class="iddb-controls">
      <label>
        <span>{{ t('cps.iddbFormat') }}</span>
        <select :value="format" :disabled="disabled" @change="setFormat(($event.target as HTMLSelectElement).value as 'N' | 'C')">
          <option value="N">{{ t('cps.iddbFormatN') }}</option>
          <option value="C">{{ t('cps.iddbFormatC') }}</option>
        </select>
      </label>
      <label v-if="format === 'N'">
        <span>{{ t('cps.iddbTextLen') }}</span>
        <select :value="textLen" :disabled="disabled" @change="setTextLen(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="n in TEXT_CHOICES" :key="n" :value="n">{{ n }}</option>
        </select>
      </label>
      <label class="iddb-search">
        <span>&nbsp;</span>
        <input v-model="search" type="search" :placeholder="t('cps.iddbSearch')" />
      </label>
      <div class="iddb-actions">
        <button class="button button-small" :disabled="disabled" @click="pickImport('rid')">{{ t('cps.iddbImportRadioId') }}</button>
        <button class="button button-small" :disabled="disabled" @click="pickImport('list')">{{ t('cps.iddbImportList') }}</button>
        <button class="button button-small" :disabled="disabled || !records.length" @click="exportCsv">{{ t('cps.iddbExportCsv') }}</button>
        <button class="button button-small" :disabled="disabled || !document" @click="reloadFromDocument">{{ t('cps.iddbLoadFromDoc') }}</button>
        <button class="button button-small" :disabled="disabled || !records.length" @click="clearAll">{{ t('cps.iddbClearAll') }}</button>
        <button class="button button-small" :disabled="disabled" @click="addRecord">{{ t('cps.iddbAddRecord') }}</button>
      </div>
    </div>
    <p v-if="format === 'C'" class="code-note">{{ t('cps.iddbConvertHint') }}</p>
    <p v-if="!document" class="code-note">{{ t('cps.iddbNoDoc') }}</p>

    <div v-if="importEntries" class="iddb-import">
      <h3>{{ t('cps.iddbImportTitle') }}<small>{{ importName }}</small></h3>
      <p>{{ t('cps.iddbImportEntries', { count: importEntries.length }) }}</p>
      <div class="iddb-import-grid">
        <label>
          <span>{{ t('cps.iddbTemplate') }}</span>
          <select v-model="tplChoice">
            <option v-for="tpl in TEMPLATES" :key="tpl" :value="tpl">{{ tpl }}</option>
            <option :value="CUSTOM">{{ t('cps.iddbCustomOption') }}</option>
          </select>
        </label>
        <label v-if="tplChoice === CUSTOM">
          <span>{{ t('cps.iddbTemplateCustom') }}</span>
          <input v-model="customTpl" />
        </label>
        <label>
          <span>{{ t('cps.iddbMax') }}</span>
          <select v-model.number="importMax">
            <option v-for="n in TEXT_CHOICES" :key="n" :value="n">{{ n }}</option>
          </select>
        </label>
        <label>
          <span>{{ t('cps.iddbMode') }}</span>
          <select v-model="importMode">
            <option value="replace">{{ t('cps.iddbReplace') }}</option>
            <option value="merge">{{ t('cps.iddbMerge') }}</option>
          </select>
        </label>
        <label class="check-field"><input v-model="upper" type="checkbox" /><span>{{ t('cps.iddbUpper') }}</span></label>
      </div>
      <p v-if="tplChoice === CUSTOM" class="code-note">{{ t('cps.iddbTemplateCustom') }}</p>
      <div class="iddb-preview">
        <span>{{ t('cps.iddbPreview') }}</span>
        <code v-for="row in preview" :key="row.id">{{ row.id }} → {{ row.text || '∅' }}</code>
      </div>
      <div class="iddb-actions">
        <button class="button button-small button-primary" @click="applyImport">{{ t('cps.iddbApplyImport') }}</button>
        <button class="button button-small" @click="importEntries = null">{{ t('cps.iddbCancelImport') }}</button>
      </div>
    </div>

    <div v-if="dirty" class="iddb-dirty">
      <span>{{ t('cps.iddbDirty') }}</span>
      <button class="button button-small button-primary" :disabled="disabled || !document || !validRecords" @click="applyToDocument(true)">▤ {{ t('cps.iddbApply') }}</button>
    </div>

    <div class="iddb-list-wrap">
      <div v-if="!records.length" class="editor-empty compact-empty">
        <div class="empty-art"><span>⌗</span><i>＋</i></div>
        <h3>{{ t('cps.iddbSourceEmpty') }}</h3>
        <p>{{ t('cps.iddbEmptyHint') }}</p>
        <button class="button button-primary" :disabled="disabled" @click="pickImport('rid')">{{ t('cps.iddbImportRadioId') }}</button>
      </div>
      <table v-else class="iddb-table">
        <thead>
          <tr><th>#</th><th>{{ t('cps.iddbIdLabel') }}</th><th>{{ t('cps.iddbTextLabel') }}</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in shown" :key="index">
            <td class="iddb-index">{{ index + 1 }}</td>
            <td><input v-model.number="row.id" class="iddb-id" :class="{ invalid: !validId(row.id) }" type="number" min="1" max="16777215" :disabled="disabled" @input="markDirty" /></td>
            <td><input v-model="row.text" class="iddb-text" :class="{ invalid: !validText(row.text) }" :maxlength="TEXT_MAX" :disabled="disabled" @input="markDirty" /></td>
            <td><button class="delete-record" :disabled="disabled" :aria-label="t('cps.iddbDeleteRecord')" @click="removeRecord(row)">×</button></td>
          </tr>
        </tbody>
      </table>
      <p v-if="records.length && (filtered.length > shown.length)" class="empty-inline">{{ t('cps.iddbShownHint', { shown: shown.length, total: filtered.length }) }}</p>
      <p v-else-if="search && filtered.length !== records.length" class="empty-inline">{{ t('cps.iddbShownHint', { shown: filtered.length, total: records.length }) }}</p>
    </div>
  </div>
</template>

<style scoped>
.iddb-panel { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 18px; min-width: 0; }
.iddb-top { display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; align-items: flex-start; }
.iddb-summary { min-width: 0; flex: 1 1 260px; }
.iddb-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.iddb-source { color: var(--muted); font-size: 12px; }
.iddb-stats { margin: 8px 0 4px; font-size: 14px; font-weight: 600; }
.iddb-panel .code-note { margin: 2px 0 0; }
.iddb-radio { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: flex-end; max-width: 100%; }
.iddb-radio small { flex-basis: 100%; text-align: right; color: var(--muted); font-size: 12px; }
.iddb-warning { padding: 9px 12px; border-radius: 8px; background: var(--warn-soft); color: var(--warn); font-size: 13px; line-height: 1.6; }
.iddb-dirty { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; padding: 9px 12px; border-radius: 8px; background: var(--info-soft); color: var(--link); font-size: 13px; line-height: 1.5; }
.iddb-controls { display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: flex-end; padding: 10px 0; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
.iddb-controls > label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--muted); min-width: 0; }
.iddb-controls select, .iddb-controls input { min-width: 0; width: 100%; box-sizing: border-box; }
.iddb-controls input { min-height: 36px; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; font-size: 14px; }
.iddb-search { flex: 1 1 160px; min-width: 140px; }
.iddb-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.iddb-import { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
.iddb-import h3 { margin: 0; font-size: 12px; }
.iddb-import h3 small { color: var(--muted); font-weight: 400; margin-left: 6px; }
.iddb-import p { margin: 0; font-size: 13px; color: var(--muted); }
.iddb-import-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 10px; align-items: end; }
.iddb-import-grid > label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--muted); min-width: 0; }
.iddb-import-grid select, .iddb-import-grid input:not([type='checkbox']) { min-width: 0; }
.iddb-import-grid input:not([type='checkbox']) { min-height: 36px; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; font-size: 14px; }
.iddb-import-grid .check-field { flex-direction: row; align-items: center; gap: 6px; }
.iddb-preview { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 12px; color: var(--muted); }
.iddb-preview code { color: var(--text); font-size: 12px; }
.iddb-list-wrap { min-height: 120px; }
.iddb-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.iddb-table th { text-align: left; padding: 6px 8px; color: var(--muted); font-size: 11px; font-weight: 600; border-bottom: 1px solid var(--border); }
.iddb-table td { padding: 4px 6px; border-bottom: 1px solid var(--border); vertical-align: middle; }
.iddb-index { width: 42px; color: var(--faint); font-size: 12px; text-align: right; }
.iddb-table td:nth-child(2) { width: 130px; }
.iddb-table input { width: 100%; min-width: 0; box-sizing: border-box; min-height: 29px; padding: 5px 7px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); font: inherit; font-size: 13px; }
.iddb-table input.invalid { border-color: var(--warn); }
.iddb-panel .cps-operation { margin: 0; }
.compact-empty { padding: 18px 12px; }
@media (max-width: 640px) {
  .iddb-radio { justify-content: flex-start; }
  .iddb-radio small { text-align: left; }
  .iddb-table td:nth-child(2) { width: 96px; }
}
</style>