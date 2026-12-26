<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Editors and CSV import/export for the RX group lists, DTMF contacts and APRS configurations of a codeplug. -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CodeplugDocument } from '../lib/cps/codeplug'
import {
  APRS_COUNT, DTMF_COUNT, LIST_COUNT, RX_LIST_CONTACTS,
  aprsToCsv, dtmfToCsv, parseAprsCsv, parseDtmfCsv, parseRxListsCsv, rxListsToCsv, validDtmf,
  type AprsRecord, type DtmfContactRecord, type RxListRecord,
} from '../lib/cps/tables'
import {
  APRS_ALTERNATE_TABLE, APRS_OVERLAY_CHARS, APRS_PRIMARY_TABLE,
  aprsSymbolLabel, aprsSymbolsForTable, isStandardAprsTable, isValidAprsSymbolCode,
  type AprsSymbol,
} from '../lib/cps/aprs-symbols'

const props = defineProps<{ document: CodeplugDocument; kind: 'rxlists' | 'dtmf' | 'aprs' }>()
const emit = defineEmits<{ touch: []; message: [text: string] }>()
const { t, locale } = useI18n()
const fileInput = ref<HTMLInputElement | null>(null)

const rxLists = computed(() => props.document.rxLists)
const dtmfContacts = computed(() => props.document.dtmfContacts)
const aprsRecords = computed(() => props.document.aprs)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function freeNumber(used: number[], limit: number): number {
  for (let number = 1; number <= limit; number++) if (!used.includes(number)) return number
  return 0
}

function addRx() {
  const number = freeNumber(rxLists.value.map((row) => row.number), LIST_COUNT)
  if (!number) { emit('message', t('cps.fullRxLists')); return }
  props.document.rxLists.push({ number, name: `RX ${number}`, contacts: [] })
  props.document.rxLists.sort((a, b) => a.number - b.number)
  emit('touch')
}
const contactChoices = computed(() => [...props.document.contacts].sort((a, b) => a.number - b.number))
const hasContact = (number: number) => props.document.contacts.some((contact) => contact.number === number)
function contactLabel(contact: CodeplugDocument['contacts'][number]): string {
  const name = contact.name.trim() || '—'
  const type = contact.type === 'All' ? t('cps.callAll') : contact.type === 'Private' ? t('cps.callPrivate') : t('cps.callGroup')
  return `${name} · ${type} · ${contact.id}`
}
function toggleRxContact(row: RxListRecord, number: number, event: Event): void {
  const input = event.target as HTMLInputElement
  const chosen = new Set(row.contacts.filter(hasContact))
  if (input.checked) {
    if (chosen.size >= RX_LIST_CONTACTS) {
      input.checked = false
      emit('message', t('cps.rxContactsMax', { max: RX_LIST_CONTACTS }))
      return
    }
    chosen.add(number)
  } else {
    chosen.delete(number)
  }
  row.contacts = contactChoices.value.filter((contact) => chosen.has(contact.number)).map((contact) => contact.number)
  emit('touch')
}
function removeRx(row: RxListRecord) {
  if (!window.confirm(t('cps.confirmDelete', { number: row.number }))) return
  props.document.rxLists = props.document.rxLists.filter((item) => item.number !== row.number)
  emit('touch')
}

function addDtmf() {
  const number = freeNumber(dtmfContacts.value.map((row) => row.number), DTMF_COUNT)
  if (!number) { emit('message', t('cps.fullDtmf')); return }
  props.document.dtmfContacts.push({ number, name: `DTMF ${number}`, code: '1' })
  props.document.dtmfContacts.sort((a, b) => a.number - b.number)
  emit('touch')
}
function removeDtmf(row: DtmfContactRecord) {
  if (!window.confirm(t('cps.confirmDelete', { number: row.number }))) return
  props.document.dtmfContacts = props.document.dtmfContacts.filter((item) => item.number !== row.number)
  emit('touch')
}

const blankAprs = (number: number): AprsRecord => ({
  number, name: `APRS ${number}`, ssid: 0, lat: 0, lon: 0, path1: 'WIDE1-1', path2: 'WIDE2-1',
  symTable: '/', symCode: '>', comment: '', txMHz: 0, baud300: false, useFixed: false, qsy: false, silent: false, ambiguity: 0,
})
function addAprs() {
  const number = freeNumber(aprsRecords.value.map((row) => row.number), APRS_COUNT)
  if (!number) { emit('message', t('cps.fullAprs')); return }
  props.document.aprs.push(blankAprs(number))
  props.document.aprs.sort((a, b) => a.number - b.number)
  emit('touch')
}
function removeAprs(row: AprsRecord) {
  if (!window.confirm(t('cps.confirmDelete', { number: row.number }))) return
  props.document.aprs = props.document.aprs.filter((item) => item.number !== row.number)
  emit('touch')
}

function symbolChoicesFor(table: string): AprsSymbol[] {
  return aprsSymbolsForTable(table)
}
function symbolLabel(symbol: AprsSymbol): string {
  return aprsSymbolLabel(symbol, locale.value)
}
function setSymTable(row: AprsRecord, event: Event) {
  row.symTable = (event.target as HTMLSelectElement).value
  emit('touch')
}
function setSymCode(row: AprsRecord, event: Event) {
  row.symCode = (event.target as HTMLSelectElement).value
  emit('touch')
}

function csvText(): string {
  if (props.kind === 'rxlists') return rxListsToCsv(props.document.rxLists)
  if (props.kind === 'dtmf') return dtmfToCsv(props.document.dtmfContacts)
  return aprsToCsv(props.document.aprs)
}
function exportCsv() {
  const blob = new Blob([`\uFEFF${csvText()}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = `ld6100-${props.kind}.csv`
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function importCsv() { fileInput.value?.click() }
async function picked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const text = new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()))
    if (props.kind === 'rxlists') {
      const rows = parseRxListsCsv(text)
      props.document.rxLists = rows
      emit('touch')
      emit('message', t('cps.csvImported', { count: rows.length }))
    } else if (props.kind === 'dtmf') {
      const rows = parseDtmfCsv(text)
      const bad = rows.find((row) => !validDtmf(row.code))
      if (bad) throw new Error(`${t('cps.dtmfCode')}: ${bad.code || '—'}`)
      props.document.dtmfContacts = rows
      emit('touch')
      emit('message', t('cps.csvImported', { count: rows.length }))
    } else {
      const rows = parseAprsCsv(text)
      if (rows.length > APRS_COUNT) throw new Error(t('cps.fullAprs'))
      props.document.aprs = rows
      emit('touch')
      emit('message', t('cps.csvImported', { count: rows.length }))
    }
  } catch (error) {
    emit('message', t('cps.csvImportBad', { error: errorText(error) }))
  }
}
</script>

<template>
  <div class="cps-tables">
    <input ref="fileInput" class="visually-hidden" type="file" accept=".csv,text/csv" @change="picked" />
    <template v-if="kind === 'rxlists'">
      <div class="editor-section-heading">
        <span>{{ t('cps.rxListsCount', { count: rxLists.length }) }}</span>
        <div class="table-actions">
          <button class="button button-small" @click="importCsv">⇧ {{ t('cps.importRxCsv') }}</button>
          <button class="button button-small" @click="exportCsv">⇩ {{ t('cps.exportRxCsv') }}</button>
          <button class="button button-small" @click="addRx">＋ {{ t('cps.addRxList') }}</button>
        </div>
      </div>
      <div v-if="rxLists.length" class="cps-record-list">
        <article v-for="row in rxLists" :key="row.number" class="cps-record-card compact-record">
          <div class="record-number">{{ String(row.number).padStart(2, '0') }}</div>
          <div class="record-fields rx-fields">
            <label><span>{{ t('cps.rxListName') }}</span><input v-model="row.name" maxlength="16" @input="emit('touch')" /></label>
            <div class="check-field multi-field">
              <span class="check-title">{{ t('cps.rxListContacts') }} ({{ row.contacts.filter(hasContact).length }}/{{ RX_LIST_CONTACTS }})</span>
              <div v-if="contactChoices.length" class="check-grid" role="group" :aria-label="`${t('cps.rxListContacts')} ${row.name}`">
                <label v-for="contact in contactChoices" :key="contact.number" class="check-item" :class="{ checked: row.contacts.includes(contact.number) }">
                  <input type="checkbox" :checked="row.contacts.includes(contact.number)" @change="toggleRxContact(row, contact.number, $event)" />
                  <span>{{ contactLabel(contact) }}</span>
                </label>
              </div>
              <p v-else class="field-hint">{{ t('cps.noContacts') }}</p>
              <small class="field-hint">{{ t('cps.multiSelectHint') }}</small>
            </div>
          </div>
          <button class="delete-record" :aria-label="t('cps.deleteRxList')" @click="removeRx(row)">×</button>
        </article>
      </div>
      <div v-else class="editor-empty"><div class="empty-art"><span>◫</span><i>＋</i></div><h3>{{ t('cps.noRxLists') }}</h3><p>{{ t('cps.rxListHint') }}</p><button class="button button-primary" @click="addRx">{{ t('cps.addRxList') }}</button></div>
    </template>

    <template v-else-if="kind === 'dtmf'">
      <div class="editor-section-heading">
        <span>{{ t('cps.dtmfCount', { count: dtmfContacts.length }) }}</span>
        <div class="table-actions">
          <button class="button button-small" @click="importCsv">⇧ {{ t('cps.importDtmfCsv') }}</button>
          <button class="button button-small" @click="exportCsv">⇩ {{ t('cps.exportDtmfCsv') }}</button>
          <button class="button button-small" @click="addDtmf">＋ {{ t('cps.addDtmf') }}</button>
        </div>
      </div>
      <div v-if="dtmfContacts.length" class="cps-record-list">
        <article v-for="row in dtmfContacts" :key="row.number" class="cps-record-card compact-record">
          <div class="record-number">{{ String(row.number).padStart(2, '0') }}</div>
          <div class="record-fields rx-fields">
            <label><span>{{ t('cps.dtmfName') }}</span><input v-model="row.name" maxlength="16" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.dtmfCode') }}</span><input v-model="row.code" maxlength="16" :class="{ invalid: !validDtmf(row.code) }" @input="row.code = row.code.toUpperCase(); emit('touch')" /></label>
          </div>
          <button class="delete-record" :aria-label="t('cps.deleteDtmf')" @click="removeDtmf(row)">×</button>
        </article>
      </div>
      <div v-else class="editor-empty"><div class="empty-art"><span>⌗</span><i>＋</i></div><h3>{{ t('cps.noDtmf') }}</h3><button class="button button-primary" @click="addDtmf">{{ t('cps.addDtmf') }}</button></div>
    </template>

    <template v-else>
      <div class="editor-section-heading">
        <span>{{ t('cps.aprsCount', { count: aprsRecords.length }) }}</span>
        <div class="table-actions">
          <button class="button button-small" @click="importCsv">⇧ {{ t('cps.importAprsCsv') }}</button>
          <button class="button button-small" @click="exportCsv">⇩ {{ t('cps.exportAprsCsv') }}</button>
          <button class="button button-small" @click="addAprs">＋ {{ t('cps.addAprs') }}</button>
        </div>
      </div>
      <div v-if="aprsRecords.length" class="cps-record-list">
        <article v-for="row in aprsRecords" :key="row.number" class="cps-record-card">
          <div class="record-number">{{ String(row.number).padStart(2, '0') }}</div>
          <div class="record-fields aprs-fields">
            <label><span>{{ t('cps.aprsName') }}</span><input v-model="row.name" maxlength="8" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsSsid') }}</span><input v-model.number="row.ssid" type="number" min="0" max="15" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsLat') }}</span><input v-model.number="row.lat" type="number" step="0.0001" min="-90" max="90" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsLon') }}</span><input v-model.number="row.lon" type="number" step="0.0001" min="-180" max="180" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsPath1') }}</span><input v-model="row.path1" maxlength="10" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsPath2') }}</span><input v-model="row.path2" maxlength="10" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsSymTable') }}</span>
              <select :value="row.symTable" @change="setSymTable(row, $event)">
                <option v-if="!isStandardAprsTable(row.symTable)" :value="row.symTable">{{ t('cps.aprsCustomValue', { value: row.symTable || '—' }) }}</option>
                <option :value="APRS_PRIMARY_TABLE">{{ t('cps.aprsSymTablePrimary') }}</option>
                <option :value="APRS_ALTERNATE_TABLE">{{ t('cps.aprsSymTableAlternate') }}</option>
                <optgroup :label="t('cps.aprsSymTableOverlay')">
                  <option v-for="char in APRS_OVERLAY_CHARS" :key="char" :value="char">{{ t('cps.aprsSymTableOverlayOption', { char }) }}</option>
                </optgroup>
              </select>
            </label>
            <label><span>{{ t('cps.aprsSymCode') }}</span>
              <select :value="row.symCode" @change="setSymCode(row, $event)">
                <option v-if="!isValidAprsSymbolCode(row.symCode)" :value="row.symCode">{{ t('cps.aprsCustomValue', { value: row.symCode || '—' }) }}</option>
                <option v-for="symbol in symbolChoicesFor(row.symTable)" :key="symbol.code" :value="symbol.code">{{ symbolLabel(symbol) }}</option>
              </select>
            </label>
            <label class="aprs-wide"><span>{{ t('cps.aprsComment') }}</span><input v-model="row.comment" maxlength="23" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsTx') }}</span><input v-model.number="row.txMHz" type="number" step="0.0001" min="0" max="600" @input="emit('touch')" /></label>
            <label><span>{{ t('cps.aprsAmbiguity') }}</span><input v-model.number="row.ambiguity" type="number" min="0" max="4" @input="emit('touch')" /></label>
            <div class="aprs-flags">
              <label class="check-field"><input v-model="row.baud300" type="checkbox" @change="emit('touch')" /><span>{{ t('cps.aprsBaud300') }}</span></label>
              <label class="check-field"><input v-model="row.useFixed" type="checkbox" @change="emit('touch')" /><span>{{ t('cps.aprsFixed') }}</span></label>
              <label class="check-field"><input v-model="row.qsy" type="checkbox" @change="emit('touch')" /><span>{{ t('cps.aprsQsy') }}</span></label>
              <label class="check-field"><input v-model="row.silent" type="checkbox" @change="emit('touch')" /><span>{{ t('cps.aprsSilent') }}</span></label>
            </div>
          </div>
          <button class="delete-record" :aria-label="t('cps.deleteAprs')" @click="removeAprs(row)">×</button>
        </article>
      </div>
      <div v-else class="editor-empty"><div class="empty-art"><span>◈</span><i>＋</i></div><h3>{{ t('cps.noAprs') }}</h3><button class="button button-primary" @click="addAprs">{{ t('cps.addAprs') }}</button></div>
    </template>
  </div>
</template>

<style scoped>
.table-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.record-fields.rx-fields { grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); align-items: start; }
.record-fields .multi-select { height: auto; min-height: 120px; padding: 6px; }
.record-fields .multi-select option { padding: 5px 8px; }
.field-hint { display: block; margin-top: 4px; color: var(--muted); font-size: 12px; line-height: 1.35; }
.record-fields.aprs-fields { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.aprs-wide { grid-column: span 2; }
.aprs-flags { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; grid-column: span 4; }
.check-field { display: flex !important; align-items: center; gap: 6px; margin: 0; }
.record-fields .check-field input { width: auto; min-height: 0; margin: 0; padding: 0; }
.check-field > span { margin: 0 !important; font-size: 12px !important; color: var(--text) !important; }
.invalid { border-color: var(--warn); }
@media (max-width: 900px) {
  .record-fields.aprs-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .aprs-wide, .aprs-flags { grid-column: span 2; }
}
@media (max-width: 560px) {
  .record-fields.rx-fields, .record-fields.aprs-fields { grid-template-columns: 1fr; }
  .aprs-wide, .aprs-flags { grid-column: auto; }
  .table-actions { justify-content: flex-start; }
}
</style>