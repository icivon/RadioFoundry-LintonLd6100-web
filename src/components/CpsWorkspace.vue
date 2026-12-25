<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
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
const operation = ref<'connecting' | 'reading' | 'writing' | null>(null)
const childBusy = ref(false)
const progress = ref({ done: 0, total: 0 })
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
function touch() { dirty.value = true; message.value = '' }
function errorText(error: unknown) { return error instanceof Error ? error.message : String(error) }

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
    message.value = t('cps.radioConnected', { board: connected.radio.board, git: connected.radio.git || '—' })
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
    dirty.value = false
    radioBaselineReady.value = true
    message.value = t('cps.radioReadDone', {
      channels: model.channels.length, contacts: model.contacts.length, zones: model.zones.length,
      rxLists: model.rxLists.length, dtmf: model.dtmfContacts.length, aprs: model.aprs.length,
    })
  } catch (error) {
    message.value = t('cps.opFailed', { error: errorText(error) })
  } finally { operation.value = null; progress.value = { done: 0, total: 0 } }
}
async function writeRadio() {
  if (busy.value || !session.value || !document.value || !radioBaselineReady.value) return
  if (problems.value.length) { message.value = t('cps.fixProblems'); active.value = 'checks'; return }
  if (!window.confirm(t('cps.confirmWriteSafety'))) return
  operation.value = 'writing'
  progress.value = { done: 0, total: 0 }
  window.addEventListener('beforeunload', preventUnload)
  try {
    await session.value.writeCodeplug(document.value, (done, total) => { progress.value = { done, total } }, { keepIdentity: keepIdentity.value })
    dirty.value = false
    message.value = t('cps.radioWriteDone')
  } catch (error) {
    radioBaselineReady.value = false
    message.value = t('cps.opFailed', { error: errorText(error) })
  } finally {
    operation.value = null
    progress.value = { done: 0, total: 0 }
    window.removeEventListener('beforeunload', preventUnload)
  }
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
  dirty.value = true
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
    if (/\.csv$/i.test(file.name)) {
      const model = blankCodeplug()
      model.channels = parseChannelCsv(new TextDecoder().decode(bytes))
      document.value = model
      fileName.value = file.name.replace(/\.csv$/i, '')
    } else {
      document.value = decodeCodeplug(bytes)
      fileName.value = file.name.replace(/\.bin$/i, '')
    }
    dirty.value = false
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
    dirty.value = false
    message.value = t('cps.savedBin')
  } catch (error) { message.value = t('cps.opFailed', { error: errorText(error) }) }
}
function exportCsv() {
  if (!document.value) return
  download(`${fileName.value || 'ld6100-codeplug'}-channels.csv`, 'text/csv;charset=utf-8', `\uFEFF${channelsToCsv(document.value.channels)}`)
  message.value = t('cps.csvExported')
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
onBeforeUnmount(() => { void session.value?.close() })
onBeforeRouteLeave(() => {
  if (operation.value === 'writing' || childBusy.value) {
    message.value = t('cps.noLeaveWhileWriting')
    return false
  }
  return true
})
</script>

<template>
  <div class="cps-workspace">
    <div class="cps-toolbar">
      <StatusBadge :tone="connectedRadio ? 'ok' : 'info'">{{ connectedRadio ? t('cps.connectedDevice', { board: connectedRadio.board }) : t('cps.offlineEditor') }}</StatusBadge>
      <button class="button" :disabled="busy || !!connectedRadio" @click="connectRadio">{{ operation === 'connecting' ? t('cps.connecting') : t('cps.connectRadio') }}</button>
      <button class="button" :disabled="busy" @click="readRadio">{{ operation === 'reading' ? t('cps.reading') : t('cps.readRadio') }}</button>
      <button class="button" :disabled="busy || !session || !radioBaselineReady || !document" @click="writeRadio">{{ operation === 'writing' ? t('cps.writing') : t('cps.writeRadio') }}</button>
          <label class="keep-identity"><input v-model="keepIdentity" type="checkbox" :disabled="busy" /><span>{{ t('cps.keepIdentity') }}</span></label>
      <button v-if="operation === 'reading'" class="button" @click="cancelRead">{{ t('cps.cancelRead') }}</button>
      <button v-else-if="connectedRadio" class="button" :disabled="busy" @click="disconnectRadio">{{ t('cps.disconnectRadio') }}</button>
      <button class="button" :disabled="busy" @click="startBlank">＋ {{ t('cps.newCodeplug') }}</button>
      <button class="button" :disabled="busy" @click="openPicker">⇧ {{ t('cps.open') }}</button>
      <button class="button" :disabled="busy || !document" @click="saveBinary">▤ {{ t('cps.saveBin') }}</button>
      <button class="button" :disabled="busy || !document" @click="exportCsv">⇩ {{ t('cps.exportCsv') }}</button>
      <input ref="fileInput" class="visually-hidden" type="file" accept=".bin,.csv" @change="openPicked" />
      <input ref="tableInput" class="visually-hidden" type="file" accept=".csv,text/csv" @change="tablePicked" />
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
          <div class="editor-section-heading"><span>{{ t('cps.channelCount', { count: channels.length }) }}</span><button class="button button-small" @click="addChannel">＋ {{ t('cps.addChannel') }}</button></div>
          <div v-if="channels.length" class="cps-record-list"><article v-for="channel in channels" :key="channel.number" class="cps-record-card"><div class="record-number">{{ String(channel.number).padStart(3, '0') }}</div><div class="record-fields"><label><span>{{ t('cps.channelName') }}</span><input v-model="channel.name" maxlength="16" @input="touch" /></label><label><span>{{ t('cps.rxFrequency') }}</span><input v-model.number="channel.rxMHz" type="number" step="0.00001" @input="touch" /></label><label><span>{{ t('cps.txFrequency') }}</span><input v-model.number="channel.txMHz" type="number" step="0.00001" @input="touch" /></label><label><span>{{ t('cps.mode') }}</span><select v-model="channel.mode" @change="touch"><option>FM</option><option>DMR</option></select></label><label><span>{{ t('cps.rxTone') }}</span><input v-model="channel.rxTone" placeholder="88.5 / D023N" @input="touch" /></label><label><span>{{ t('cps.txTone') }}</span><input v-model="channel.txTone" placeholder="88.5 / D023N" @input="touch" /></label><label><span>{{ t('cps.power') }}</span><input v-model.number="channel.power" type="number" min="0" max="255" @input="touch" /></label></div><button class="delete-record" :aria-label="t('cps.deleteChannel')" @click="removeChannel(channel.number)">×</button></article></div>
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
        <CpsIddbPanel v-else-if="active === 'iddb'" ref="iddbPanel" :document="document" :session="session" :busy="busy" @touch="touch" @message="showMessage" @lock="childBusy = $event" />
        <div v-else-if="document && active === 'checks'" class="cps-check-list"><div :class="problems.length ? 'check-error' : 'check-ok'"><b>{{ problems.length ? '!' : '✓' }}</b>{{ problems.length ? t('cps.problemCount', { count: problems.length }) : t('cps.checkPass') }}</div><ul v-if="problems.length"><li v-for="(problem, index) in problems" :key="index">{{ problem }}</li></ul><p>{{ t('cps.checkScope') }}</p></div>
        <div v-else class="editor-empty"><div class="empty-art"><span>▤</span><i>⌁</i></div><h3>{{ t('cps.noDocument') }}</h3><p>{{ t('cps.noData') }}</p><button class="button button-primary" @click="openPicker">{{ t('cps.open') }}</button></div>
      </section>
      <aside class="cps-notes"><section class="surface-card note-card"><span class="note-icon">i</span><h3>{{ t('cps.prerequisite') }}</h3><p>{{ t('cps.prereqText') }}</p></section><section class="surface-card note-card"><span class="note-icon">⌁</span><h3>{{ t('cps.compatibility') }}</h3><p>{{ t('cps.compatText') }}</p></section><section class="surface-card note-card"><span class="note-icon">⛨</span><h3>{{ t('cps.protect') }}</h3><p>{{ t('cps.protectText') }}</p></section></aside>
    </div>
  </div>
</template>

<style scoped>
.heading-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
  .keep-identity { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); cursor: pointer; }
  .keep-identity input { margin: 0; }
.general-panel { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.record-fields.general-fields { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 900px) {
  .record-fields.general-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 560px) {
  .record-fields.general-fields { grid-template-columns: 1fr; }
  .heading-actions { justify-content: flex-start; }
}
</style>