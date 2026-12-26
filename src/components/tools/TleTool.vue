<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from '../StatusBadge.vue'
import { Ld6100CpsSession } from '../../lib/cps/serial.ts'
import {
  CELESTRAK_AMATEUR_TLE, DEFAULT_SELECTED_IDS, MAX_SELECTED_PROFILES, buildTleBundle, fetchOnlineTle,
  filterFmSatellites, parseTleCatalog, profileById, type SatelliteBundle, type TleRecord,
} from '../../lib/tools/satellite.ts'
import { SatelliteRadioError, pushSatelliteBundle, supportsSatellitePush } from '../../lib/tools/satellite-radio.ts'
import { downloadText } from '../../lib/tools/file.ts'
import { formatNumber } from '../../lib/format.ts'

const { t, locale } = useI18n()
const fileInput = ref<HTMLInputElement | null>(null)
const catalog = ref<TleRecord[] | null>(null)
const source = ref('')
const provider = ref(CELESTRAK_AMATEUR_TLE)
const selected = ref<number[]>([])
const search = ref('')
const fetching = ref(false)
const pushing = ref(false)
const stage = ref('')
const error = ref('')

const maxSelected = MAX_SELECTED_PROFILES
const fmRecords = computed(() => filterFmSatellites(catalog.value ?? []))
const matching = computed(() => {
  const q = search.value.trim().toLocaleLowerCase()
  return fmRecords.value.filter((record) => `${record.name} ${record.catalog_id}`.toLocaleLowerCase().includes(q))
})
const buildState = computed<{ bundle: SatelliteBundle | null; error: string }>(() => {
  if (!catalog.value || !selected.value.length) return { bundle: null, error: '' }
  try {
    return { bundle: buildTleBundle(catalog.value, selected.value, { provider: provider.value }), error: '' }
  } catch (cause) {
    return { bundle: null, error: cause instanceof Error ? cause.message : String(cause) }
  }
})
const bundle = computed(() => buildState.value.bundle)

function applyCatalog(records: TleRecord[], label: string, providerUrl: string): void {
  catalog.value = records
  source.value = label
  provider.value = providerUrl
  const fm = filterFmSatellites(records).map((record) => record.catalog_id)
  const defaults = DEFAULT_SELECTED_IDS.filter((id) => fm.includes(id))
  selected.value = defaults.length ? [...defaults] : fm.slice(0, maxSelected)
}

function loadCatalog(text: string, label: string, providerUrl: string): void {
  error.value = ''
  stage.value = ''
  try {
    applyCatalog(parseTleCatalog(text), label, providerUrl)
  } catch (cause) {
    catalog.value = null
    selected.value = []
    error.value = t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
  }
}

async function picked(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  loadCatalog(await file.text(), file.name, file.name)
}

async function fetchOnline(): Promise<void> {
  fetching.value = true
  error.value = ''
  try {
    const result = await fetchOnlineTle()
    applyCatalog(result.records, result.label, result.provider)
  } catch (cause) {
    error.value = t('tools.tleFetchFailed', { error: cause instanceof Error ? cause.message : String(cause) })
  } finally {
    fetching.value = false
  }
}

function toggle(id: number, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked
  if (checked && !selected.value.includes(id)) {
    if (selected.value.length >= maxSelected) {
      (event.target as HTMLInputElement).checked = false
      error.value = t('tools.tleLimit')
      return
    }
    selected.value = [...selected.value, id]
  } else if (!checked) {
    selected.value = selected.value.filter((item) => item !== id)
  }
  error.value = ''
}

function profileLabel(id: number): string {
  const profile = profileById(id)
  if (!profile) return `NORAD ${id}`
  const mhz = (hz: number) => formatNumber(hz / 1e6, locale.value, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
  return t('tools.tleProfile', {
    rx: mhz(profile.rxHz), tx: mhz(profile.txHz),
    tone: profile.toneHz ? `${formatNumber(profile.toneHz, locale.value)} Hz` : t('tools.tleToneOff'),
  })
}

function downloadBundle(): void {
  if (!bundle.value) return
  downloadText(`ld6100-satellites-${bundle.value.records.length}.json`, JSON.stringify(bundle.value, null, 2), 'application/json')
}

async function pushToRadio(): Promise<void> {
  if (!bundle.value) { error.value = t('tools.tleNeedBundle'); return }
  if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('tools.tlePushConfirm'))) return
  error.value = ''
  stage.value = ''
  pushing.value = true
  let session: Ld6100CpsSession | null = null
  try {
    const connected = await Ld6100CpsSession.connect()
    session = connected.session
    if (!supportsSatellitePush(connected.radio.features)) {
      throw Object.assign(new Error(t('tools.tleNoSatellite')), { plain: true })
    }
    await pushSatelliteBundle({ request: (command, payload) => session!.request(command, payload) }, bundle.value, (value) => {
      const keys = { writing: 'tleStageWriting', committing: 'tleStageCommitting', verifying: 'tleStageVerifying', done: 'tleStageDone' } as const
      stage.value = t(`tools.${keys[value]}`)
    })
  } catch (cause) {
    if (cause instanceof SatelliteRadioError && cause.code) {
      const keys = { 'single-band': 'tleErrSingleBand', band: 'tleErrBand', 'profile-version': 'tleErrProfileVersion' } as const
      error.value = t(`tools.${keys[cause.code]}`)
    } else if (cause instanceof Error && /status 4|unavailable/i.test(cause.message)) {
      error.value = t('tools.tleUnavailable')
    } else if (cause && typeof cause === 'object' && 'plain' in cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    } else {
      error.value = t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
    }
  } finally {
    await session?.close()
    pushing.value = false
  }
}
</script>

<template>
  <article class="surface-card tool-card tool-panel" id="tool-tle">
    <div class="tool-heading"><span class="tool-icon">SAT</span><span class="tool-index">02</span></div>
    <div><h2>{{ t('tools.tle') }}</h2><p>{{ t('tools.tleText') }}</p></div>
    <div class="tool-tags"><span>.TLE · 3LE · JSON</span><StatusBadge tone="ok">{{ t('tools.ready') }}</StatusBadge></div>

    <div class="tool-form">
      <input ref="fileInput" hidden type="file" aria-hidden="true" tabindex="-1" accept=".tle,.txt,.3le,text/plain" @change="picked" />
      <div class="tool-actions">
        <button type="button" class="button button-small" @click="fileInput?.click()">⇧ {{ t('tools.tlePick') }}</button>
        <button type="button" class="button button-small" :disabled="fetching" @click="fetchOnline">
          {{ fetching ? t('tools.tleFetching') : t('tools.tleFetch') }}
        </button>
      </div>
      <p v-if="catalog" class="small muted">{{ t('tools.tleSource', { source }) }}</p>
      <template v-if="catalog">
        <div class="tool-actions">
          <input v-model="search" type="search" :placeholder="t('tools.tleSearch')" :aria-label="t('tools.tleSearch')" />
          <span class="small muted">{{ t('tools.tleSelected', { count: selected.length, max: maxSelected }) }}</span>
        </div>
        <div v-if="!fmRecords.length" class="tool-message">{{ t('tools.tleNoFm') }}</div>
        <div v-else class="tle-profile-list">
          <label v-for="record in matching" :key="record.catalog_id" class="tle-profile-row">
            <input type="checkbox" :checked="selected.includes(record.catalog_id)" @change="toggle(record.catalog_id, $event)" />
            <span><b>{{ record.name }}</b><small>#{{ record.catalog_id }} · {{ profileLabel(record.catalog_id) }}</small></span>
          </label>
        </div>
      </template>
      <p v-else class="tool-message">{{ t('tools.tleEmpty') }}</p>
      <p v-if="buildState.error" class="tool-message tool-error" role="alert">{{ t('tools.error', { error: buildState.error }) }}</p>
      <p v-else-if="bundle" class="tool-message tool-ok">{{ t('tools.tleBundleReady', { count: bundle.records.length }) }}</p>
      <div class="tool-actions">
        <button type="button" class="button button-small" :disabled="!bundle" @click="downloadBundle">{{ t('tools.tleBuild') }}</button>
        <button type="button" class="button button-small button-primary" :disabled="!bundle || pushing" @click="pushToRadio">
          {{ pushing ? t('tools.tlePushing') : t('tools.tlePush') }}
        </button>
      </div>
      <p v-if="stage" class="small live-status" role="status" aria-live="polite">{{ stage }}</p>
    </div>

    <p v-if="error" class="tool-message tool-error" role="alert">{{ error }}</p>
    <p class="small muted">{{ t('tools.tlePushNote') }}</p>
  </article>
</template>