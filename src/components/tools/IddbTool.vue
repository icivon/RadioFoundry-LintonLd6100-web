<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from '../StatusBadge.vue'
import { Ld6100CpsSession } from '../../lib/cps/serial.ts'
import {
  ALL_COUNTRIES, cachedRadioIdDatabase, fetchRadioIdOnline, selectRadioIdRecords,
  type RadioIdOnlineDatabase,
} from '../../lib/tools/radioid-online.ts'
import { formatNumber } from '../../lib/format.ts'
import { formatByteSize } from '../../lib/tools/file.ts'

const { t, locale } = useI18n()
const database = ref<RadioIdOnlineDatabase | null>(null)
const loading = ref(false)
const loadError = ref('')
const loadCancelled = ref(false)
const download = ref({ loaded: 0, total: 0 })
const region = ref('')
const format = ref<'C' | 'N'>('C')
const pushing = ref(false)
const cancelling = ref(false)
const cancelled = ref(false)
const stage = ref<'' | 'connecting' | 'reading' | 'writing'>('')
const progress = ref({ done: 0, total: 0 })
const error = ref('')
const result = ref<{ count: number; dropped: number; region: string; format: 'C' | 'N' } | null>(null)
let activeSession: Ld6100CpsSession | null = null
let loadController: AbortController | null = null
let cancelRequested = false

const downloadPercent = computed(() => download.value.total ? Math.min(100, Math.floor(download.value.loaded * 100 / download.value.total)) : 0)
const progressPercent = computed(() => progress.value.total ? Math.min(100, Math.floor(progress.value.done * 100 / progress.value.total)) : 0)
const regionLabel = computed(() => region.value === ALL_COUNTRIES ? t('tools.iddbAllShort') : region.value)
const loadingText = computed(() => {
  if (download.value.total) return `${t('tools.iddbLoading')} ${downloadPercent.value}%`
  if (download.value.loaded) return `${t('tools.iddbLoading')} ${formatByteSize(download.value.loaded, locale.value)}`
  return t('tools.iddbLoading')
})
const stageText = computed(() => {
  const map = { connecting: 'iddbStageConnecting', reading: 'iddbStageReading', writing: 'iddbStageWriting' } as const
  if (!stage.value) return ''
  const suffix = progress.value.total ? ` · ${progressPercent.value}%` : ''
  return `${t(`tools.${map[stage.value]}`)}${suffix}`
})

async function loadOnline(): Promise<void> {
  if (loading.value) return
  loading.value = true
  loadError.value = ''
  loadCancelled.value = false
  download.value = { loaded: 0, total: 0 }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  loadController = controller
  try {
    const loaded = await fetchRadioIdOnline({
      signal: controller?.signal,
      onProgress: (done, total) => { download.value = { loaded: done, total } },
    })
    database.value = loaded
  } catch (cause) {
    if (controller?.signal.aborted) {
      loadCancelled.value = true
    } else {
      loadError.value = cause instanceof Error ? cause.message : String(cause)
    }
  } finally {
    if (loadController === controller) loadController = null
    loading.value = false
    download.value = { loaded: 0, total: 0 }
  }
}

function cancelLoad(): void {
  loadController?.abort()
}

async function cancelImport(): Promise<void> {
  if (!pushing.value || cancelling.value || result.value) return
  cancelRequested = true
  cancelling.value = true
  const current = activeSession
  if (current) await current.close().catch(() => undefined)
}

async function importToRadio(): Promise<void> {
  const db = database.value
  if (!db || !region.value || pushing.value) return
  const records = selectRadioIdRecords(db, region.value)
  if (!records.length) { error.value = t('tools.iddbNoRecords'); return }
  if (typeof window !== 'undefined' && typeof window.confirm === 'function' &&
    !window.confirm(t('tools.iddbImportConfirm', { count: formatNumber(records.length, locale.value), region: regionLabel.value, format: format.value }))) return
  error.value = ''
  result.value = null
  cancelled.value = false
  cancelling.value = false
  cancelRequested = false
  pushing.value = true
  stage.value = 'connecting'
  progress.value = { done: 0, total: 0 }
  let session: Ld6100CpsSession | null = null
  try {
    const connected = await Ld6100CpsSession.connect()
    session = connected.session
    activeSession = session
    if (cancelRequested) throw new Error('Import cancelled')
    stage.value = 'reading'
    await session.readIddb((done, total) => { progress.value = { done, total } })
    if (cancelRequested) throw new Error('Import cancelled')
    stage.value = 'writing'
    progress.value = { done: 0, total: 0 }
    const written = await session.writeIddb(records, { format: format.value }, (done, total) => { progress.value = { done, total } })
    if (cancelRequested) throw new Error('Import cancelled')
    result.value = { count: written.count, dropped: written.dropped, region: regionLabel.value, format: format.value }
  } catch (cause) {
    if (cancelRequested) {
      cancelled.value = true
    } else {
      error.value = t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
    }
  } finally {
    await session?.close().catch(() => undefined)
    activeSession = null
    pushing.value = false
    cancelling.value = false
    cancelRequested = false
    stage.value = ''
    progress.value = { done: 0, total: 0 }
  }
}

onMounted(() => {
  const cached = cachedRadioIdDatabase()
  if (cached) database.value = cached
  else void loadOnline()
})
</script>

<template>
  <article class="surface-card tool-card tool-panel" id="tool-iddb">
    <div class="tool-heading"><span class="tool-icon">ID</span><span class="tool-index">01</span></div>
    <div><h2>{{ t('tools.iddb') }}</h2><p>{{ t('tools.iddbText') }}</p></div>
    <div class="tool-tags"><span>RadioID · ONLINE</span><StatusBadge tone="info">{{ t('tools.iddbOnlineBadge') }}</StatusBadge></div>

    <div class="tool-form">
      <template v-if="loading">
        <p class="small muted" role="status" aria-live="polite">{{ loadingText }}</p>
        <div v-if="downloadPercent" class="tool-progress" role="progressbar" :aria-valuenow="downloadPercent" aria-valuemin="0" aria-valuemax="100">
          <span :style="{ width: `${downloadPercent}%` }"></span>
        </div>
        <div class="tool-actions">
          <button type="button" class="button button-small" @click="cancelLoad">{{ t('tools.iddbCancel') }}</button>
        </div>
      </template>
      <template v-else-if="loadCancelled">
        <p class="small muted" role="status">{{ t('tools.iddbLoadCancelled') }}</p>
        <div class="tool-actions">
          <button type="button" class="button button-small" @click="loadOnline">↻ {{ t('tools.iddbReload') }}</button>
        </div>
      </template>
      <template v-else-if="loadError">
        <p class="tool-message tool-error" role="alert">{{ t('tools.iddbLoadFailed', { error: loadError }) }}</p>
        <div class="tool-actions">
          <button type="button" class="button button-small" @click="loadOnline">↻ {{ t('tools.iddbReload') }}</button>
        </div>
      </template>
      <template v-else-if="database">
        <p class="small muted">{{ t('tools.iddbLoaded', { count: formatNumber(database.total, locale), countries: formatNumber(database.countries.length, locale), source: database.source }) }}</p>
        <label class="tool-field">
          <span>{{ t('tools.iddbCountry') }}</span>
          <select v-model="region" :disabled="pushing">
            <option value="" disabled>{{ t('tools.iddbCountryPh') }}</option>
            <option :value="ALL_COUNTRIES">{{ t('tools.iddbAll', { count: formatNumber(database.total, locale) }) }}</option>
            <option v-for="country in database.countries" :key="country.name" :value="country.name">
              {{ country.name }} ({{ formatNumber(country.count, locale) }})
            </option>
          </select>
        </label>
        <label class="tool-field">
          <span>{{ t('tools.iddbFormat') }}</span>
          <select v-model="format" :disabled="pushing">
            <option value="C">{{ t('tools.iddbFormatC') }}</option>
            <option value="N">{{ t('tools.iddbFormatN') }}</option>
          </select>
        </label>
        <div class="tool-actions">
          <button type="button" class="button button-small button-primary" :disabled="!region || pushing" @click="importToRadio">
            {{ pushing ? t('tools.iddbImporting') : t('tools.iddbImport') }}
          </button>
          <button v-if="pushing" type="button" class="button button-small" :disabled="cancelling" @click="cancelImport">
            {{ cancelling ? t('tools.iddbCancelling') : t('tools.iddbCancel') }}
          </button>
        </div>
        <template v-if="pushing">
          <p class="small live-status" role="status" aria-live="polite">{{ stageText }}</p>
          <div v-if="progress.total" class="tool-progress" role="progressbar" :aria-valuenow="progressPercent" aria-valuemin="0" aria-valuemax="100">
            <span :style="{ width: `${progressPercent}%` }"></span>
          </div>
        </template>
        <p v-if="error" class="tool-message tool-error" role="alert">{{ error }}</p>
        <p v-else-if="cancelled" class="tool-message" role="status">{{ t('tools.iddbImportCancelled') }}</p>
        <p v-else-if="result" class="tool-message tool-ok">
          {{ result.dropped
            ? t('tools.iddbImportDoneDropped', { count: formatNumber(result.count, locale), dropped: formatNumber(result.dropped, locale), region: result.region, format: result.format })
            : t('tools.iddbImportDone', { count: formatNumber(result.count, locale), region: result.region, format: result.format }) }}
        </p>
      </template>
    </div>
    <p class="small muted">{{ t('tools.iddbNote') }}</p>
  </article>
</template>