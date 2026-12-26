<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Codeplug settings area (RFKV, docs/spec/codeplug-settings.md): edits the six scalar keys in place, keeps
     signaling-tone record keys and every unknown key byte for byte, and leaves newer-version areas read-only. -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from './StatusBadge.vue'
import type { CodeplugDocument } from '../lib/cps/codeplug'
import {
  ID_MAX, KEYS, KV_ADDR, KV_SIZE, RECORD_KEYS, decodeArea, getKey, putKeys,
  type KvScalarRow, type KvScalarValue,
} from '../lib/cps/kv'

const props = defineProps<{ document: CodeplugDocument | null; busy: boolean }>()
const emit = defineEmits<{ touch: []; message: [text: string] }>()
const { t } = useI18n()

const revision = ref(0)
const area = computed(() => {
  revision.value
  return props.document ? decodeArea(props.document.bytes) : null
})
const readOnly = computed(() => !props.document || area.value?.state === 'newer')
const scalarKeys = new Set(KEYS.map((row) => row.key))
const recordKeys = new Set(RECORD_KEYS.map((row) => row.key))
const entries = computed(() => area.value?.state === 'valid' ? area.value.entries : [])
const recordCount = computed(() => entries.value.filter((entry) => recordKeys.has(entry.key)).length)
const unknownCount = computed(() => entries.value.filter((entry) => !scalarKeys.has(entry.key) && !recordKeys.has(entry.key)).length)
const stateTone = computed(() => {
  const state = area.value?.state
  return state === 'valid' ? 'ok' : state === 'empty' ? 'info' : state === 'newer' ? 'warn' : 'warn'
})
const stateText = computed(() => {
  const state = area.value?.state
  if (state === 'valid') return t('cps.kvStateValid', { count: entries.value.length })
  if (state === 'empty') return t('cps.kvStateEmpty')
  if (state === 'newer') return t('cps.kvStateNewer')
  return t('cps.kvStateBad')
})

function label(row: KvScalarRow): string {
  return t(`cps.kv${row.name[0].toUpperCase()}${row.name.slice(1)}`)
}
function valueOf(row: KvScalarRow): KvScalarValue | null {
  if (!area.value || area.value.state !== 'valid') return null
  return getKey(area.value.entries, row)
}
function idMode(row: KvScalarRow): 'inherit' | 'set' {
  return valueOf(row) === null ? 'inherit' : 'set'
}
function boolMode(row: KvScalarRow): '' | 'on' | 'off' {
  const value = valueOf(row)
  return value === null ? '' : value ? 'on' : 'off'
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
function apply(row: KvScalarRow, value: KvScalarValue | null) {
  if (!props.document || readOnly.value || props.busy) return
  try {
    if (value !== null && !(row.type === 'bool' ? typeof value === 'boolean' : typeof value === 'number' && Number.isInteger(value) && value >= row.min && value <= row.max)) {
      emit('message', t('cps.kvInvalid', { name: label(row), detail: String(value) }))
      return
    }
    if (!putKeys(props.document.bytes, { [row.name]: value })) {
      emit('message', t('cps.kvStateNewer'))
      return
    }
    revision.value++
    emit('touch')
    emit('message', t('cps.kvApplied'))
  } catch (error) {
    emit('message', t('cps.kvInvalid', { name: label(row), detail: errorText(error) }))
  }
}
function onIdMode(row: KvScalarRow, event: Event) {
  const mode = (event.target as HTMLSelectElement).value
  apply(row, mode === 'inherit' ? null : 0)
}
function onIdInput(row: KvScalarRow, event: Event) {
  const input = event.target as HTMLInputElement
  const parsed = Number(input.value)
  if (!Number.isInteger(parsed) || parsed < row.min || parsed > row.max) {
    emit('message', t('cps.kvInvalid', { name: label(row), detail: input.value || '—' }))
    input.value = String(valueOf(row) ?? 0)
    return
  }
  apply(row, parsed)
}
function onBoolChange(row: KvScalarRow, event: Event) {
  const mode = (event.target as HTMLSelectElement).value
  apply(row, mode === '' ? null : mode === 'on')
}
</script>

<template>
  <div class="kv-panel">
    <div class="editor-section-heading">
      <span>{{ t('cps.kvKeysTitle') }}</span>
      <StatusBadge :tone="stateTone">{{ stateText }}</StatusBadge>
    </div>
    <div class="kv-body">
      <p class="code-note">{{ t('cps.kvLead', { start: `0x${KV_ADDR.toString(16).toUpperCase()}`, end: `0x${(KV_ADDR + KV_SIZE - 1).toString(16).toUpperCase()}` }) }}</p>
      <p v-if="area?.state === 'newer'" class="kv-warning" role="note">{{ t('cps.kvNewerNote') }}</p>
      <div v-if="document && area?.state !== 'newer'" class="kv-grid">
        <label v-for="row in KEYS" :key="row.name" class="kv-field">
          <span>{{ label(row) }}</span>
          <div v-if="row.type === 'bool'" class="kv-control">
            <select :value="boolMode(row)" :disabled="busy || readOnly" :aria-label="label(row)" @change="onBoolChange(row, $event)">
              <option value="">{{ t('cps.kvInherit') }}</option>
              <option value="on">{{ t('cps.kvOn') }}</option>
              <option value="off">{{ t('cps.kvOff') }}</option>
            </select>
          </div>
          <div v-else class="kv-control kv-id-control">
            <select :value="idMode(row)" :disabled="busy || readOnly" :aria-label="`${label(row)} — ${t('cps.kvMode')}`" @change="onIdMode(row, $event)">
              <option value="inherit">{{ t('cps.kvInherit') }}</option>
              <option value="set">{{ t('cps.kvSet') }}</option>
            </select>
            <input v-if="idMode(row) === 'set'" :value="valueOf(row) ?? 0" type="number" min="0" :max="ID_MAX" step="1" :disabled="busy || readOnly" :aria-label="label(row)" @change="onIdInput(row, $event)" />
          </div>
        </label>
      </div>
      <p class="code-note">{{ t('cps.kvIdRange', { max: ID_MAX.toLocaleString('en-US') }) }}</p>
      <p class="code-note">{{ t('cps.kvPreserved', { records: recordCount, unknown: unknownCount }) }}</p>
    </div>
  </div>
</template>

<style scoped>
.kv-panel { display: flex; flex-direction: column; gap: 12px; }
.kv-body { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
.kv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.kv-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.kv-field > span { font-size: 13px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.kv-control { display: flex; align-items: center; gap: 8px; min-width: 0; }
.kv-control select { min-width: 118px; }
.kv-control input { min-width: 0; flex: 1 1 auto; width: 100%; min-height: 36px; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); font-family: inherit; font-size: 14px; line-height: 1.35; box-shadow: 0 1px 1px color-mix(in srgb, var(--text) 4%, transparent); transition: border-color .15s ease, box-shadow .15s ease; }
.kv-control input:hover:not(:disabled) { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); }
.kv-control input:focus { outline: none; border-color: var(--focus); box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 22%, transparent); }
.kv-control input:disabled { background: var(--surface-2); cursor: not-allowed; opacity: .62; }
.kv-id-control select { flex: 0 0 auto; max-width: 46%; }
.kv-id-control input { flex: 1 1 auto; width: 100%; }
.kv-warning { margin: 0; padding: 10px 12px; border: 1px solid var(--warn); border-radius: var(--radius-sm, 8px); color: var(--text); font-size: 14px; line-height: 1.5; }
@media (max-width: 760px) { .kv-grid { grid-template-columns: 1fr; } }
</style>