<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave } from 'vue-router'
import StatusBadge from './StatusBadge.vue'
import CpsIddbPanel from './CpsIddbPanel.vue'
import CpsKvPanel from './CpsKvPanel.vue'
import CpsTables from './CpsTables.vue'
import {
  blankCodeplug, channelsToCsv, contactsToCsv, decodeCodeplug, encodeCodeplug, parseChannelCsv, parseContactsCsv, parseZonesCsv, zonesToCsv,
  type CodeplugDocument,
} from '../lib/cps/codeplug'
import { Ld6100CpsSession } from '../lib/cps/serial'
import { validDtmf } from '../lib/cps/tables'
import { exportChirpCsv, importChirpCsv, isChirpCsv } from '../lib/cps/chirp'
import { importQdmr } from '../lib/cps/qdmr'
import type { ImportNote } from '../lib/cps/chirp'
import type { WritePreview } from '../lib/cps/diff'
import { clearDraft, loadDraft, saveDraft } from '../lib/cps/draft'

type Tab = 'radio' | 'channels' | 'zones' | 'contacts' | 'rxlists' | 'dtmf' | 'aprs' | 'iddb' | 'settings' | 'checks'
const { t } = useI18n()
const tabs: Tab[] = ['radio', 'channels', 'zones', 'contacts', 'rxlists', 'dtmf', 'aprs', 'iddb', 'settings', 'checks']
const tabIcons: Record<Tab, string> = { radio: '⚙', channels: '◫', zones: '◈', contacts: '◎', rxlists: '☰', dtmf: '⌗', aprs: '◈', iddb: '⌗', settings: '⚒', checks: '✓' }
const active = ref<Tab>('channels')
const document = ref<CodeplugDocument | null>(null)
const fileName = ref('')
const dirty = ref(false)
const message = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const tableInput = ref<HTMLInputElement | null>(null)
const tableImport = ref<'contacts' | 'zones' | null>(null)
const iddbPanel = ref<InstanceType<typeof CpsIddbPanel> | null>(null)
// shallowRef: the serial session holds private state and must not be wrapped in a reactive proxy
const session = shallowRef<Ld6100CpsSession | null>(null)
const connectedRadio = ref<{ board: string; features: string; git: string; uid: string } | null>(null)
const radioBaselineReady = ref(false)
const keepIdentity = ref(true)
const operation = ref<'connecting' | 'reading' | 'writing' | 'previewing' | null>(null)
const childBusy = ref(false)
const progress = ref({ done: 0, total: 0 })
const pendingWrite = ref<{ preview: WritePreview } | null>(null)
const draftInfo = ref<{ fileName: string; savedAt: number } | null>(null)
const undoCount = ref(0)
const redoCount = ref(0)
const busy = computed(() => operation.value !== null || childBusy.value)
const progressPercent = computed(() => progress.value.total ? Math.floor(progress.value.done * 100 / progress.value.total) : 0)
const channels = computed(() => document.value?.channels ?? [])
const contacts = computed(() => document.value?.contacts ?? [])
const zones = computed(() => document.value?.zones ?? [])
const problems = computed(() => {
  const issues: string[] = []
  const names = new Set<string>()
  for (const channel of channels.value) {
    if (!channel.name.trim()) issues.push(`${t('cps.channels')} ${channel.number}: ${t('cps.emptyName')}`)
    if (names.has(channel.name.toLowerCase())) issues.push(`${t('cps.channels')}: ${t('cps.duplicateName')} ${channel.name}`)
    names.add(channel.name.toLowerCase())
    if (!((channel.rxMHz >= 134 && channel.rxMHz <= 176) || (channel.rxMHz >= 400 && channel.rxMHz <= 480))) issues.push(`${channel.name}: ${t('cps.invalidRx')}`)
    if (!((channel.txMHz >= 136 && channel.txMHz <= 174) || (channel.txMHz >= 400 && channel.txMHz <= 480))) issues.push(`${channel.name}: ${t('cps.invalidTx')}`)
  }
  const channelNumbers = new Set(channels.value.map((channel) => channel.number))
  for (const zone of zones.value) {
    for (const number of zone.channels) if (!channelNumbers.has(number)) issues.push(`${zone.name}: ${t('cps.zoneMissingChannel', { number })}`)
  }
  const contactNumbers = new Set(contacts.value.map((contact) => contact.number))
  for (const list of document.value?.rxLists ?? []) {
    if (!list.name.trim()) issues.push(`RX ${list.number}: ${t('cps.emptyName')}`)
    for (const number of list.contacts) if (!contactNumbers.has(number)) issues.push(`${list.name || `RX ${list.number}`}: ${t('cps.missingContact', { number })}`)
  }
  for (const row of document.value?.dtmfContacts ?? []) {
    if (!validDtmf(row.code)) issues.push(`DTMF ${row.number}: ${t('cps.invalidDtmf', { code: row.code || '—' })}`)
  }
  for (const row of document.value?.aprs ?? []) {
    if (!row.name.trim() || Math.abs(Number(row.lat)) > 90 || Math.abs(Number(row.lon)) > 180) issues.push(`APRS ${row.number}: ${t('cps.invalidAprs')}`)
  }
  return issues
})

function nextNumber(used: number[]): number {
  for (let number = 1; number <= 1024; number++) if (!used.includes(number)) return number
  throw new Error(t('cps.fullTable'))
}
function tabCount(tab: Tab): string | number {
  if (!document.value) return ''
  if (tab === 'channels') return channels.value.length
  if (tab === 'contacts') return contacts.value.length
  if (tab === 'zones') return zones.value.length
  if (tab === 'rxlists') return document.value.rxLists.length
  if (tab === 'dtmf') return document.value.dtmfContacts.length
  if (tab === 'aprs') return document.value.aprs.length
  return ''
}
function showMessage(text: string) { message.value = text }
function touch() { dirty.value = true; message.value = ''; scheduleHistory(); scheduleDraft() }

interface Snapshot { bytes: Uint8Array; tables: string }
const HISTORY_LIMIT = 20
let undoStack: Snapshot[] = []
let redoStack: Snapshot[] = []
let currentSnapshot: Snapshot | null = null
let historyTimer: number | null = null
let draftTimer: number | null = null

function tablesJson(doc: CodeplugDocument): string {
  return JSON.stringify({
    channels: doc.channels, contacts: doc.contacts, zones: doc.zones, general: doc.general,
    rxLists: doc.rxLists, dtmfContacts: doc.dtmfContacts, aprs: doc.aprs,
  })
}
function captureSnapshot(): Snapshot | null {
  return document.value ? { bytes: document.value.bytes.slice(), tables: tablesJson(document.value) } : null
}
function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  if (a.tables !== b.tables || a.bytes.length !== b.bytes.length) return false
  for (let i = 0; i < a.bytes.length; i++) if (a.bytes[i] !== b.bytes[i]) return false
  return true
}
function syncHistoryCounts() { undoCount.value = undoStack.length; redoCount.value = redoStack.length }
function clearHistoryTimer() {
  if (historyTimer !== null) { window.clearTimeout(historyTimer); historyTimer = null }
}
function resetHistory() {
  clearHistoryTimer()
  undoStack = []
  redoStack = []
  currentSnapshot = captureSnapshot()
  syncHistoryCounts()
}
function commitHistory() {
  if (!document.value) return
  const next = captureSnapshot()
  if (!next) return
  if (!currentSnapshot) { currentSnapshot = next; return }
  if (sameSnapshot(currentSnapshot, next)) return
  undoStack.push(currentSnapshot)
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift()
  currentSnapshot = next
  redoStack = []
  syncHistoryCounts()
}
function scheduleHistory() {
  clearHistoryTimer()
  historyTimer = window.setTimeout(() => { historyTimer = null; commitHistory() }, 500)
}
function applySnapshot(snapshot: Snapshot) {
  const tables = JSON.parse(snapshot.tables) as Pick<CodeplugDocument, 'channels' | 'contacts' | 'zones' | 'general' | 'rxLists' | 'dtmfContacts' | 'aprs'>
  document.value = { bytes: snapshot.bytes.slice(), ...tables }
}
function undo() {
  if (busy.value || !document.value) return
  if (historyTimer !== null) { clearHistoryTimer(); commitHistory() }
  const previous = undoStack.pop()
  if (!previous) return
  const current = captureSnapshot()
  if (current) redoStack.push(current)
  currentSnapshot = previous
  applySnapshot(previous)
  dirty.value = true
  syncHistoryCounts()
  message.value = t('cps.undoDone')
  scheduleDraft()
}
function redo() {
  if (busy.value || !document.value) return
  if (historyTimer !== null) { clearHistoryTimer(); commitHistory() }
  const next = redoStack.pop()
  if (!next) return
  const current = captureSnapshot()
  if (current) undoStack.push(current)
  currentSnapshot = next
  applySnapshot(next)
  dirty.value = true
  syncHistoryCounts()
  message.value = t('cps.redoDone')
  scheduleDraft()
}
function onKeydown(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return
  const key = event.key.toLowerCase()
  if (key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo() }
  else if (key === 'y') { event.preventDefault(); redo() }
}
function clearDraftTimer() {
  if (draftTimer !== null) { window.clearTimeout(draftTimer); draftTimer = null }
}
function flushDraft() {
  clearDraftTimer()
  if (!document.value || !dirty.value) return
  if (saveDraft(document.value, fileName.value || 'ld6100-codeplug')) draftInfo.value = null
}
function scheduleDraft() {
  clearDraftTimer()
  draftTimer = window.setTimeout(() => { draftTimer = null; flushDraft() }, 800)
}
function markSaved() {
  dirty.value = false
  clearDraftTimer()
  clearDraft()
  draftInfo.value = null
  resetHistory()
}
function markDocumentLoaded(isDirty = false) {
  dirty.value = isDirty
  clearDraft()
  draftInfo.value = null
  resetHistory()
  if (isDirty) scheduleDraft()
}
function restoreDraft() {
  if (busy.value) return
  const restored = loadDraft()
  if (!restored) { draftInfo.value = null; message.value = t('cps.draftBad'); return }
  document.value = restored.document
  fileName.value = restored.fileName
  active.value = 'channels'
  markDocumentLoaded(true)
  message.value = t('cps.draftRestored')
}
function discardDraft() {
  if (busy.value) return
  draftInfo.value = null
  clearDraftTimer()
  clearDraft()
  message.value = t('cps.draftDiscarded')
}
function diffRows(preview: WritePreview): Array<{ key: keyof WritePreview['areas']; bytes: number }> {
  return (Object.keys(preview.areas) as Array<keyof WritePreview['areas']>)
    .filter((key) => preview.areas[key] > 0)
    .map((key) => ({ key, bytes: preview.areas[key] }))
}
function errorText(error: unknown) { return error instanceof Error ? error.message : String(error) }
function notesText(notes: ImportNote[]): string {
  if (!notes.length) return ''
  return notes.map((note) => `${t(`cps.note_${note.code}`) === `cps.note_${note.code}` ? note.code : t(`cps.note_${note.code}`)}${note.n > 1 ? ` ×${note.n}` : ''}`).join('; ')
}
function importSuffix(notes: ImportNote[]): string {
  const summary = notesText(notes)
  return summary ? ` · ${t('cps.importNotes', { notes: summary })}` : ''
}

async function connectRadio() {
  if (busy.value) return
  operation.value = 'connecting'
  message.value = ''
  try {
    if (session.value) {
      await session.value.close()
      session.value = null
      connectedRadio.value = null
      radioBaselineReady.value = false
    }
    const connected = await Ld6100CpsSession.connect()
    session.value = connected.session
    connectedRadio.value = connected.radio
    message.value = t('cps.radioConnected', { board: connected.radio.board, git: connected.radio.git || '—', features: connected.radio.features || '—' })
  } catch (error) {
    message.value = t('cps.opFailed', { error: errorText(error) })
  } finally { operation.value = null }
}
async function readRadio() {
  if (busy.value) return
  if (!session.value) await connectRadio()
  if (!session.value) return
  operation.value = 'reading'
  radioBaselineReady.value = false
  progress.value = { done: 0, total: 0 }
  try {
    const model = await session.value.readCodeplug((done, total) => { progress.value = { done, total } })
    document.value = model
    fileName.value = 'ld6100-radio-read'
    active.value = 'channels'
    markDocumentLoaded(false)
    radioBaselineReady.value = true
    message.value = t('cps.radioReadDone', {
      channels: model.channels.length, contacts: model.contacts.length, zones: model.zones.length,
      rxLists: model.rxLists.length, dtmf: model.dtmfContacts.length, aprs: model.aprs.length,
      transport: session.value.transport,
    })
  } catch (error) {
    message.value = t('cps.opFailed', { error: errorText(error) })
  } finally { operation.value = null; progress.value = { done: 0, total: 0 } }
}
async function writeRadio() {
  if (busy.value || !session.value || !document.value || !radioBaselineReady.value) return
  if (problems.value.length) { message.value = t('cps.fixProblems'); active.value = 'checks'; return }
  if (historyTimer !== null) { clearHistoryTimer(); commitHistory() }
  operation.value = 'previewing'
  message.value = ''
  try {
    const preview = await session.value.previewCodeplugWrite(document.value, { keepIdentity: keepIdentity.value })
    pendingWrite.value = { preview }
  } catch (error) {
    message.value = t('cps.opFailed', { error: errorText(error) })
  } finally { operation.value = null }
}
async function confirmWrite() {
  const pending = pendingWrite.value
  pendingWrite.value = null
  if (!pending || pending.preview.noChanges || busy.value || !session.value || !document.value || !radioBaselineReady.value) return
  operation.value = 'writing'
  progress.value = { done: 0, total: 0 }
  message.value = ''
  window.addEventListener('beforeunload', preventUnload)
  try {
    await session.value.writeCodeplug(document.value, (done, total) => { progress.value = { done, total } }, { keepIdentity: keepIdentity.value })
    markSaved()
    message.value = t('cps.radioWriteDone', { transport: session.value.transport })
  } catch (error) {
    radioBaselineReady.value = false
    message.value = t('cps.opFailed', { error: errorText(error) })
  } finally {
    operation.value = null
    progress.value = { done: 0, total: 0 }
    window.removeEventListener('beforeunload', preventUnload)
  }
}
function handleIddbCancel() {
  session.value = null
  connectedRadio.value = null
  radioBaselineReady.value = false
}
async function cancelRead() {
  if (operation.value !== 'reading') return
  await session.value?.close()
  session.value = null
  connectedRadio.value = null
  radioBaselineReady.value = false
  operation.value = null
  message.value = t('cps.readCancelled')
}
function preventUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
async function disconnectRadio() {
  if (busy.value) return
  await session.value?.close()
  session.value = null
  connectedRadio.value = null
  radioBaselineReady.value = false
  message.value = t('cps.radioDisconnected')
}
function startBlank() {
  document.value = blankCodeplug()
  radioBaselineReady.value = false
  fileName.value = 'ld6100-codeplug'
  active.value = 'channels'
  markDocumentLoaded(true)
  message.value = t('cps.newDocument')
}
function openPicker() { fileInput.value?.click() }
async function openPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const decoder = new TextDecoder()
    if (/\.ya?ml$/i.test(file.name)) {
      const imported = importQdmr(decoder.decode(bytes))
      const model = blankCodeplug()
      model.channels = imported.channels
      model.contacts = imported.contacts
      model.rxLists = imported.rxLists
      model.dtmfContacts = imported.dtmfContacts
      model.aprs = imported.aprs
      model.zones = imported.zones
      Object.assign(model.general, imported.general)
      document.value = model
      fileName.value = file.name.replace(/\.ya?ml$/i, '')
      markDocumentLoaded(false)
      active.value = 'channels'
      message.value = t('cps.qdmrImported', {
        channels: imported.channels.length, contacts: imported.contacts.length, zones: imported.zones.length,
        rxLists: imported.rxLists.length, dtmf: imported.dtmfContacts.length, aprs: imported.aprs.length,
      }) + importSuffix(imported.notes)
      return
    }
    if (/\.csv$/i.test(file.name)) {
      const text = decoder.decode(bytes)
      if (isChirpCsv(text)) {
        const zoneName = file.name.replace(/\.csv$/i, '') || 'CHIRP'
        const imported = importChirpCsv(text, zoneName)
        const model = blankCodeplug()
        model.channels = imported.channels
        model.zones = imported.zones.map((zone, slot) => ({ ...zone, slot }))
        document.value = model
        fileName.value = file.name.replace(/\.csv$/i, '')
        markDocumentLoaded(false)
        active.value = 'channels'
        message.value = t('cps.chirpImported', { channels: imported.channels.length, zones: imported.zones.length }) + importSuffix(imported.notes)
        return
      }
      const model = blankCodeplug()
      model.channels = parseChannelCsv(text)
      document.value = model
      fileName.value = file.name.replace(/\.csv$/i, '')
    } else {
      document.value = decodeCodeplug(bytes)
      fileName.value = file.name.replace(/\.bin$/i, '')
    }
    markDocumentLoaded(false)
    active.value = 'channels'
    message.value = t('cps.opened', { channels: document.value.channels.length, contacts: document.value.contacts.length, zones: document.value.zones.length })
  } catch (error) {
    message.value = t('cps.opFailed', { error: errorText(error) })
  }
}
function download(name: string, type: string, data: Uint8Array | string) {
  const blob = new Blob([data as BlobPart], { type })
  const url = URL.createObjectURL(blob)
  const anchor = window.document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function saveBinary() {
  if (!document.value) return
  if (iddbPanel.value?.hasPending() && !iddbPanel.value.applyPending()) return
  try {
    const bytes = encodeCodeplug(document.value)
    document.value.bytes = bytes.slice()
    download(`${fileName.value || 'ld6100-codeplug'}.bin`, 'application/octet-stream', bytes)
    markSaved()
    message.value = t('cps.savedBin')
  } catch (error) { message.value = t('cps.opFailed', { error: errorText(error) }) }
}
function exportCsv() {
  if (!document.value) return
  download(`${fileName.value || 'ld6100-codeplug'}-channels.csv`, 'text/csv;charset=utf-8', `\uFEFF${channelsToCsv(document.value.channels)}`)
  message.value = t('cps.csvExported')
}
function exportChirp() {
  if (!document.value) return
  try {
    const exported = exportChirpCsv(document.value.channels)
    download(`${fileName.value || 'ld6100-codeplug'}-chirp.csv`, 'text/csv;charset=utf-8', `\uFEFF${exported.text}`)
    message.value = t('cps.csvExported') + importSuffix(exported.notes)
  } catch (error) { message.value = t('cps.opFailed', { error: errorText(error) }) }
}
function exportContactsCsv() {
  if (!document.value) return
  download(`${fileName.value || 'ld6100-codeplug'}-contacts.csv`, 'text/csv;charset=utf-8', `\uFEFF${contactsToCsv(document.value.contacts)}`)
  message.value = t('cps.csvExported')
}
function exportZonesCsv() {
  if (!document.value) return
  download(`${fileName.value || 'ld6100-codeplug'}-zones.csv`, 'text/csv;charset=utf-8', `\uFEFF${zonesToCsv(document.value.zones)}`)
  message.value = t('cps.csvExported')
}
function tableImportClick(kind: 'contacts' | 'zones') {
  tableImport.value = kind
  tableInput.value?.click()
}
async function tablePicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !document.value || !tableImport.value) return
  try {
    const text = new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()))
    if (tableImport.value === 'contacts') {
      const start = contacts.value.reduce((n, contact) => Math.max(n, contact.number), 0) + 1
      const rows = parseContactsCsv(text, start)
      if (contacts.value.length + rows.length > 1024) throw new Error(t('cps.fullContacts'))
      const used = new Set(contacts.value.map((contact) => contact.number))
      for (const row of rows) {
        if (!Number.isInteger(row.number) || row.number < 1 || row.number > 1024 || used.has(row.number)) throw new Error(t('cps.duplicateNumber', { number: row.number }))
        used.add(row.number)
      }
      document.value.contacts.push(...rows)
      document.value.contacts.sort((a, b) => a.number - b.number)
      message.value = t('cps.csvImported', { count: rows.length })
    } else {
      const rows = parseZonesCsv(text)
      if (zones.value.length + rows.length > 68) throw new Error(t('cps.fullZones'))
      const base = zones.value.length
      document.value.zones.push(...rows.map((zone, index) => ({ ...zone, slot: base + index })))
      message.value = t('cps.csvImported', { count: rows.length })
    }
    touch()
  } catch (error) {
    message.value = t('cps.csvImportBad', { error: errorText(error) })
  }
}
function addChannel() {
  if (!document.value) return
  try {
    const number = nextNumber(channels.value.map((row) => row.number))
    document.value.channels.push({ number, name: `${t('cps.newChannel')} ${number}`, rxMHz: 446.00625, txMHz: 446.00625, mode: 'FM', power: 0, rxTone: '', txTone: '' })
    document.value.channels.sort((a, b) => a.number - b.number)
    touch()
  } catch (error) { message.value = t('cps.opFailed', { error: errorText(error) }) }
}
function removeChannel(number: number) {
  if (!document.value || !window.confirm(t('cps.confirmDelete', { number }))) return
  document.value.channels = document.value.channels.filter((row) => row.number !== number)
  for (const zone of document.value.zones) zone.channels = zone.channels.filter((entry) => entry !== number)
  touch()
}
function addContact() {
  if (!document.value) return
  try {
    const number = nextNumber(contacts.value.map((row) => row.number))
    document.value.contacts.push({ number, name: `${t('cps.newContact')} ${number}`, id: 1, type: 'Group' })
    document.value.contacts.sort((a, b) => a.number - b.number)
    touch()
  } catch (error) { message.value = t('cps.opFailed', { error: errorText(error) }) }
}
function removeContact(number: number) {
  if (!document.value || !window.confirm(t('cps.confirmDelete', { number }))) return
  document.value.contacts = document.value.contacts.filter((row) => row.number !== number)
  touch()
}
function addZone() {
  if (!document.value) return
  if (zones.value.length >= 68) { message.value = t('cps.fullZones'); return }
  document.value.zones.push({ slot: zones.value.length, name: `${t('cps.newZone')} ${zones.value.length + 1}`, channels: [] })
  touch()
}
function removeZone(slot: number) {
  if (!document.value || !window.confirm(t('cps.confirmDelete', { number: slot + 1 }))) return
  document.value.zones = document.value.zones.filter((zone) => zone.slot !== slot)
  document.value.zones.forEach((zone, index) => { zone.slot = index })
  touch()
}
onMounted(() => {
  const draft = loadDraft()
  if (draft) draftInfo.value = { fileName: draft.fileName, savedAt: draft.savedAt }
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  clearHistoryTimer()
  flushDraft()
  void session.value?.close()
})
onBeforeRouteLeave(() => {
  if (operation.value === 'writing' || childBusy.value) {
    message.value = t('cps.noLeaveWhileWriting')
    return false
  }
  flushDraft()
  return true
})
</script>

<template>
  <div class="cps-workspace">
    <div class="cps-toolbar">
      <StatusBadge :tone="connectedRadio ? 'ok' : 'info'">{{ connectedRadio ? t('cps.connectedDevice', { board: connectedRadio.board }) : t('cps.offlineEditor') }}</StatusBadge>
      <button class="button" :disabled="busy || !!connectedRadio" @click="connectRadio">{{ operation === 'connecting' ? t('cps.connecting') : t('cps.connectRadio') }}</button>
      <button class="button" :disabled="busy" @click="readRadio">{{ operation === 'reading' ? t('cps.reading') : t('cps.readRadio') }}</button>
      <button class="button" :disabled="busy || !session || !radioBaselineReady || !document" @click="writeRadio">{{ operation === 'writing' ? t('cps.writing') : operation === 'previewing' ? t('cps.previewing') : t('cps.writeRadio') }}</button>
          <label class="keep-identity"><input v-model="keepIdentity" type="checkbox" :disabled="busy" /><span>{{ t('cps.keepIdentity') }}</span></label>
      <button v-if="operation === 'reading'" class="button" @click="cancelRead">{{ t('cps.cancelRead') }}</button>
      <button v-else-if="connectedRadio" class="button" :disabled="busy" @click="disconnectRadio">{{ t('cps.disconnectRadio') }}</button>
      <button class="button" :disabled="busy" @click="startBlank">＋ {{ t('cps.newCodeplug') }}</button>
      <button class="button" :disabled="busy" @click="openPicker">⇧ {{ t('cps.open') }}</button>
      <button class="button" :disabled="busy || !document" @click="saveBinary">▤ {{ t('cps.saveBin') }}</button>
      <button class="button" :disabled="busy || !document || !undoCount" :title="t('cps.undoHint')" @click="undo">↶ {{ t('cps.undo') }}</button>
      <button class="button" :disabled="busy || !document || !redoCount" :title="t('cps.redoHint')" @click="redo">↷ {{ t('cps.redo') }}</button>
      <button class="button" :disabled="busy || !document" @click="exportCsv">⇩ {{ t('cps.exportCsv') }}</button>
      <input ref="fileInput" class="visually-hidden" type="file" accept=".bin,.csv,.yml,.yaml" @change="openPicked" />
      <input ref="tableInput" class="visually-hidden" type="file" accept=".csv,text/csv" @change="tablePicked" />
    </div>
    <div v-if="draftInfo" class="cps-draft" role="status">
      <span>{{ t('cps.draftAvailable', { name: draftInfo.fileName, time: new Date(draftInfo.savedAt).toLocaleString() }) }}</span>
      <div class="heading-actions">
        <button class="button button-small" :disabled="busy" @click="restoreDraft">{{ t('cps.draftRestore') }}</button>
        <button class="button button-small" :disabled="busy" @click="discardDraft">{{ t('cps.draftDiscard') }}</button>
      </div>
    </div>
    <div v-if="message" class="cps-feedback" role="status">{{ message }}</div>
    <div v-if="operation" class="cps-operation"><span>{{ t(`cps.${operation}`) }}</span><div class="progress"><i :style="{ width: `${progressPercent}%` }"></i></div><small>{{ progress.total ? `${progressPercent}% · ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}` : t('cps.keepRadioConnected') }}</small></div>
    <div class="cps-layout">
      <aside class="surface-card cps-sidebar">
        <div class="empty-device"><span class="device-placeholder">LD</span><b>{{ fileName || t('cps.empty') }}</b><StatusBadge :tone="dirty ? 'warn' : 'soft'">{{ document ? (dirty ? t('cps.unsaved') : t('cps.localReady')) : 'OFFLINE' }}</StatusBadge></div>
        <div class="cps-nav"><button v-for="tab in tabs" :key="tab" :class="{ selected: active === tab }" @click="active = tab"><span>{{ tabIcons[tab] }}</span>{{ t(`cps.${tab}`) }}<i>{{ tabCount(tab) }}</i></button></div>
        <div class="sidebar-foot">{{ t('cps.localOnly') }}</div>
      </aside>
      <section class="surface-card cps-editor">
        <div class="editor-top"><div><span class="tiny-label">CODEPLUG / {{ t(`cps.${active}`).toUpperCase() }}</span><h2>{{ t(`cps.${active}`) }}</h2></div><StatusBadge :tone="document ? 'ok' : 'info'">{{ document ? t('cps.localReady') : t('cps.noDocument') }}</StatusBadge></div>
        <template v-if="document && active === 'channels'">
          <div class="editor-section-heading"><span>{{ t('cps.channelCount', { count: channels.length }) }}</span><div class="heading-actions"><button class="button button-small" :disabled="!channels.length" @click="exportChirp">{{ t('cps.exportChirpCsv') }}</button><button class="button button-small" @click="addChannel">＋ {{ t('cps.addChannel') }}</button></div></div>
          <div v-if="channels.length" class="channel-table-wrap" tabindex="0" :aria-label="t('cps.channels')">
            <table class="channel-table">
              <colgroup>
                <col style="width: 48px" />
                <col />
                <col style="width: 112px" />
                <col style="width: 112px" />
                <col style="width: 78px" />
                <col style="width: 104px" />
                <col style="width: 104px" />
                <col style="width: 64px" />
                <col style="width: 40px" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{{ t('cps.channelName') }}</th>
                  <th scope="col">{{ t('cps.rxFrequency') }}</th>
                  <th scope="col">{{ t('cps.txFrequency') }}</th>
                  <th scope="col">{{ t('cps.mode') }}</th>
                  <th scope="col">{{ t('cps.rxTone') }}</th>
                  <th scope="col">{{ t('cps.txTone') }}</th>
                  <th scope="col">{{ t('cps.power') }}</th>
                  <th scope="col" class="channel-action"><span class="visually-hidden">{{ t('cps.deleteChannel') }}</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="channel in channels" :key="channel.number">
                  <th scope="row" class="channel-number">{{ String(channel.number).padStart(3, '0') }}</th>
                  <td><input v-model="channel.name" maxlength="16" :aria-label="`${t('cps.channelName')} #${channel.number}`" @input="touch" /></td>
                  <td><input v-model.number="channel.rxMHz" type="number" step="0.00001" :aria-label="`${t('cps.rxFrequency')} #${channel.number}`" @input="touch" /></td>
                  <td><input v-model.number="channel.txMHz" type="number" step="0.00001" :aria-label="`${t('cps.txFrequency')} #${channel.number}`" @input="touch" /></td>
                  <td><select v-model="channel.mode" :aria-label="`${t('cps.mode')} #${channel.number}`" @change="touch"><option>FM</option><option>DMR</option></select></td>
                  <td><input v-model="channel.rxTone" placeholder="88.5 / D023N" :aria-label="`${t('cps.rxTone')} #${channel.number}`" @input="touch" /></td>
                  <td><input v-model="channel.txTone" placeholder="88.5 / D023N" :aria-label="`${t('cps.txTone')} #${channel.number}`" @input="touch" /></td>
                  <td><input v-model.number="channel.power" type="number" min="0" max="255" :aria-label="`${t('cps.power')} #${channel.number}`" @input="touch" /></td>
                  <td class="channel-action"><button class="delete-record" :aria-label="`${t('cps.deleteChannel')} #${channel.number}`" @click="removeChannel(channel.number)">×</button></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="editor-empty"><div class="empty-art"><span>▤</span><i>＋</i></div><h3>{{ t('cps.noChannels') }}</h3><p>{{ t('cps.addFirstChannel') }}</p><button class="button button-primary" @click="addChannel">{{ t('cps.addChannel') }}</button></div>
        </template>
        <template v-else-if="document && active === 'contacts'">
          <div class="editor-section-heading">
            <span>{{ t('cps.contactCount', { count: contacts.length }) }}</span>
            <div class="heading-actions">
              <button class="button button-small" @click="tableImportClick('contacts')">⇧ {{ t('cps.importContactsCsv') }}</button>
              <button class="button button-small" :disabled="!contacts.length" @click="exportContactsCsv">⇩ {{ t('cps.exportContactsCsv') }}</button>
              <button class="button button-small" @click="addContact">＋ {{ t('cps.addContact') }}</button>
            </div>
          </div>
          <div class="cps-record-list"><article v-for="contact in contacts" :key="contact.number" class="cps-record-card compact-record"><div class="record-number">{{ String(contact.number).padStart(3, '0') }}</div><div class="record-fields"><label><span>{{ t('cps.contactName') }}</span><input v-model="contact.name" maxlength="16" @input="touch" /></label><label><span>DMR ID</span><input v-model.number="contact.id" type="number" min="1" max="16777215" @input="touch" /></label><label><span>{{ t('cps.callType') }}</span><select v-model="contact.type" @change="touch"><option>Group</option><option>Private</option><option>All</option></select></label></div><button class="delete-record" :aria-label="t('cps.deleteContact')" @click="removeContact(contact.number)">×</button></article><p v-if="!contacts.length" class="empty-inline">{{ t('cps.noContacts') }}</p></div>
        </template>
        <template v-else-if="document && active === 'zones'">
          <div class="editor-section-heading">
            <span>{{ t('cps.zoneCount', { count: zones.length }) }}</span>
            <div class="heading-actions">
              <button class="button button-small" @click="tableImportClick('zones')">⇧ {{ t('cps.importZonesCsv') }}</button>
              <button class="button button-small" :disabled="!zones.length" @click="exportZonesCsv">⇩ {{ t('cps.exportZonesCsv') }}</button>
              <button class="button button-small" @click="addZone">＋ {{ t('cps.addZone') }}</button>
            </div>
          </div>
          <div class="cps-record-list"><article v-for="zone in zones" :key="zone.slot" class="cps-record-card compact-record"><div class="record-number">{{ String(zone.slot + 1).padStart(2, '0') }}</div><div class="record-fields"><label><span>{{ t('cps.zoneName') }}</span><input v-model="zone.name" maxlength="16" @input="touch" /></label><label class="zone-members"><span>{{ t('cps.zoneChannels') }}</span><input :value="zone.channels.join(', ')" :placeholder="t('cps.zoneChannelsHint')" @change="zone.channels = ($event.target as HTMLInputElement).value.split(',').map(Number).filter((number) => Number.isInteger(number) && number > 0 && number <= 1024); touch()" /></label></div><button class="delete-record" :aria-label="t('cps.deleteZone')" @click="removeZone(zone.slot)">×</button></article><p v-if="!zones.length" class="empty-inline">{{ t('cps.noZones') }}</p></div>
        </template>
        <template v-else-if="document && active === 'radio'">
          <div class="editor-section-heading"><span>{{ t('cps.generalTitle') }}</span><StatusBadge tone="info">{{ t('cps.radioDataPreserved') }}</StatusBadge></div>
          <div class="general-panel">
            <div class="record-fields general-fields">
              <label><span>{{ t('cps.radioName') }}</span><input v-model="document.general.radioName" maxlength="8" @input="touch" /></label>
              <label><span>{{ t('cps.localDmrId') }}</span><input v-model.number="document.general.dmrId" type="number" min="0" max="16777215" step="1" @input="touch" /></label>
              <label><span>{{ t('cps.groupHang') }}</span><input v-model.number="document.general.groupHang" type="number" min="0" max="255" step="1" @input="touch" /></label>
              <label><span>{{ t('cps.privateHang') }}</span><input v-model.number="document.general.privateHang" type="number" min="0" max="255" step="1" @input="touch" /></label>
              <label><span>{{ t('cps.bootLine1') }}</span><input v-model="document.general.bootLine1" maxlength="16" @input="touch" /></label>
              <label><span>{{ t('cps.bootLine2') }}</span><input v-model="document.general.bootLine2" maxlength="16" @input="touch" /></label>
            </div>
            <p class="code-note">{{ t('cps.generalHint') }}</p>
            <p class="code-note">{{ t('cps.radioInfo') }}</p>
          </div>
        </template>
        <CpsKvPanel v-else-if="document && active === 'settings'" :document="document" :busy="busy" @touch="touch" @message="showMessage" />
        <CpsTables v-else-if="document && (active === 'rxlists' || active === 'dtmf' || active === 'aprs')" :document="document" :kind="active" @touch="touch" @message="showMessage" />
        <CpsIddbPanel v-else-if="active === 'iddb'" ref="iddbPanel" :document="document" :session="session" :busy="busy" @touch="touch" @message="showMessage" @lock="childBusy = $event" @cancel="handleIddbCancel" />
        <div v-else-if="document && active === 'checks'" class="cps-check-list"><div :class="problems.length ? 'check-error' : 'check-ok'"><b>{{ problems.length ? '!' : '✓' }}</b>{{ problems.length ? t('cps.problemCount', { count: problems.length }) : t('cps.checkPass') }}</div><ul v-if="problems.length"><li v-for="(problem, index) in problems" :key="index">{{ problem }}</li></ul><p>{{ t('cps.checkScope') }}</p></div>
        <div v-else class="editor-empty"><div class="empty-art"><span>▤</span><i>⌁</i></div><h3>{{ t('cps.noDocument') }}</h3><p>{{ t('cps.noData') }}</p><button class="button button-primary" @click="openPicker">{{ t('cps.open') }}</button></div>
      </section>
      <aside class="cps-notes"><section class="surface-card note-card"><span class="note-icon">i</span><h3>{{ t('cps.prerequisite') }}</h3><p>{{ t('cps.prereqText') }}</p></section><section class="surface-card note-card"><span class="note-icon">⌁</span><h3>{{ t('cps.compatibility') }}</h3><p>{{ t('cps.compatText') }}</p></section><section class="surface-card note-card"><span class="note-icon">⛨</span><h3>{{ t('cps.protect') }}</h3><p>{{ t('cps.protectText') }}</p></section></aside>
    </div>
    <div v-if="pendingWrite" class="cps-dialog-backdrop" role="presentation" @click.self="pendingWrite = null">
      <section class="surface-card cps-dialog" role="dialog" aria-modal="true" aria-labelledby="cps-diff-title">
        <h3 id="cps-diff-title">{{ t('cps.diffTitle') }}</h3>
        <p class="code-note">{{ t('cps.diffLead') }}</p>
        <p v-if="pendingWrite.preview.noChanges" class="diff-none">{{ t('cps.diffNone') }}</p>
        <template v-else>
          <p class="diff-total">{{ t('cps.diffTotal', { bytes: pendingWrite.preview.changedBytes, blocks: pendingWrite.preview.blocks.length }) }}</p>
          <ul class="diff-areas">
            <li v-for="row in diffRows(pendingWrite.preview)" :key="row.key"><span>{{ t(`cps.diffArea_${row.key}`) }}</span><b>{{ row.bytes.toLocaleString() }}</b></li>
          </ul>
          <p class="code-note">{{ t('cps.diffMergeNote') }}</p>
          <p class="code-note">{{ pendingWrite.preview.keepIdentity ? t('cps.diffKeepIdentity') : t('cps.diffReplaceIdentity') }}</p>
        </template>
        <div class="dialog-actions">
          <button class="button" @click="pendingWrite = null">{{ pendingWrite.preview.noChanges ? t('cps.close') : t('cps.cancel') }}</button>
          <button v-if="!pendingWrite.preview.noChanges" class="button button-primary" :disabled="busy" @click="confirmWrite">{{ t('cps.diffConfirm') }}</button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.cps-draft { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; margin-bottom: 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2, transparent); font-size: 15px; }
.cps-dialog-backdrop { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.55); }
.cps-dialog { width: min(520px, 100%); max-height: 90vh; overflow: auto; display: flex; flex-direction: column; gap: 10px; padding: 20px; }
.cps-dialog h3 { margin: 0; }
.diff-total { margin: 0; font-weight: 600; }
.diff-areas { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.diff-areas li { display: flex; justify-content: space-between; gap: 12px; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 15px; }
.diff-none { margin: 0; }
.dialog-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
.heading-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
  .keep-identity { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; color: var(--muted); cursor: pointer; }
  .keep-identity input { margin: 0; }
.general-panel { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.channel-table-wrap { max-height: 62vh; margin: 10px; overflow: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); }
.channel-table { width: 100%; min-width: 880px; border-collapse: collapse; table-layout: fixed; }
.channel-table th, .channel-table td { padding: 5px 7px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: middle; }
.channel-table thead th { position: sticky; top: 0; z-index: 1; background: var(--surface-2, var(--bg)); color: var(--muted); font-size: 13px; font-weight: 600; white-space: nowrap; }
.channel-table tbody tr:last-child th, .channel-table tbody tr:last-child td { border-bottom: 0; }
.channel-table tbody tr:hover { background: var(--surface-2, transparent); }
.channel-number { color: var(--accent); font: 13px Consolas, 'SFMono-Regular', monospace; white-space: nowrap; }
.channel-table input, .channel-table select { width: 100%; min-width: 0; min-height: 30px; padding: 4px 6px; border: 1px solid var(--border); border-radius: 5px; background: var(--surface); color: var(--text); font-family: inherit; font-size: 14px; }
.channel-table input:focus, .channel-table select:focus { outline: 2px solid var(--focus); outline-offset: 1px; }
.channel-table .delete-record { width: 26px; height: 26px; padding: 0; line-height: 1; }
.channel-action { text-align: center; }
@media (max-width: 780px) {
  .channel-table-wrap { max-height: 58vh; margin: 8px; }
  .channel-table th, .channel-table td { padding: 4px 5px; }
}
.record-fields.general-fields { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 900px) {
  .record-fields.general-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 560px) {
  .record-fields.general-fields { grid-template-columns: 1fr; }
  .heading-actions { justify-content: flex-start; }
}
</style>