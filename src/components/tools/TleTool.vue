<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from '../StatusBadge.vue'
import { Ld6100CpsSession } from '../../lib/cps/serial.ts'
import {
  DEFAULT_SELECTED_IDS, MAX_SELECTED_PROFILES, ONLINE_TLE_SOURCES, SATELLITE_FREQUENCY_CATALOG_INFO,
  buildTleBundle, fetchCustomTle, fetchOnlineTle, matchedProfileById, parseTleCatalog, profileById,
  type OnlineTleSource, type SatelliteBundle, type SatelliteFrequencyProfile, type TleRecord,
} from '../../lib/tools/satellite.ts'
import { SatelliteRadioError, pushSatelliteBundle, supportsSatellitePush } from '../../lib/tools/satellite-radio.ts'
import { downloadText } from '../../lib/tools/file.ts'
import { formatNumber } from '../../lib/format.ts'

const { t, locale } = useI18n()
const fileInput = ref<HTMLInputElement | null>(null)
const catalog = ref<TleRecord[] | null>(null)
const source = ref('')
const provider = ref(ONLINE_TLE_SOURCES[0].url)
const sourceId = ref(ONLINE_TLE_SOURCES[0].id)
const customUrl = ref('')
const selected = ref<number[]>([])
const customFreqs = reactive<Record<number, { rxMHz: string; txMHz: string; toneHz: string }>>({})
const search = ref('')
const fetching = ref(false)
const pushing = ref(false)
const stage = ref('')
const error = ref('')
const viaSnapshot = ref(false)

const maxSelected = MAX_SELECTED_PROFILES
const records = computed(() => catalog.value ?? [])
const autoCount = computed(() => records.value.filter((record) => !!matchedProfileById(record.catalog_id)).length)
const matching = computed(() => {
  const q = search.value.trim().toLocaleLowerCase()
  return records.value.filter((record) => `${record.name} ${record.catalog_id}`.toLocaleLowerCase().includes(q))
})
const buildState = computed<{ bundle: SatelliteBundle | null; error: string }>(() => {
  if (!catalog.value || !selected.value.length) return { bundle: null, error: '' }
  const profiles: SatelliteFrequencyProfile[] = []
  for (const id of selected.value) {
    if (profileById(id)) continue
    const profile = customProfile(id)
    if (!profile) return { bundle: null, error: t('tools.tleNeedCustomFreq', { id }) }
    profiles.push(profile)
  }
  try {
    return { bundle: buildTleBundle(catalog.value, selected.value, { provider: provider.value, profiles }), error: '' }
  } catch (cause) {
    return { bundle: null, error: cause instanceof Error ? cause.message : String(cause) }
  }
})
const bundle = computed(() => buildState.value.bundle)

function sourceLabel(item: OnlineTleSource): string {
  const keys: Record<string, string> = { 'amsat-daily': 'tleSourceAmsat' }
  return keys[item.id] ? t(`tools.${keys[item.id]}`) : item.label
}

function customProfile(id: number): SatelliteFrequencyProfile | null {
  const entry = customFreqs[id]
  if (!entry) return null
  const parse = (value: string | number): number => Number(String(value ?? '').replace(',', '.').trim())
  const rxMHz = parse(entry.rxMHz), txMHz = parse(entry.txMHz)
  const toneHz = String(entry.toneHz ?? '').trim() ? parse(entry.toneHz) : 0
  if (!Number.isFinite(rxMHz) || rxMHz <= 0 || !Number.isFinite(txMHz) || txMHz <= 0 || !Number.isFinite(toneHz) || toneHz < 0) return null
  if (toneHz > 0 && (toneHz < 60 || toneHz > 260)) return null
  const rxHz = Math.round(rxMHz * 1e6), txHz = Math.round(txMHz * 1e6), toneTenths = Math.round(toneHz * 10)
  if (rxHz <= 0 || rxHz >= 1e9 || txHz <= 0 || txHz >= 1e9) return null
  return { catalog_id: id, rx_hz: rxHz, tx_hz: txHz, tx_tone_tenths: toneTenths }
}

function formatProfile(rxHz: number, txHz: number, toneTenths: number): string {
  const mhz = (hz: number) => formatNumber(hz / 1e6, locale.value, { minimumFractionDigits: 3, maximumFractionDigits: 3 })
  const tone = toneTenths > 0
    ? `${formatNumber(toneTenths / 10, locale.value, { maximumFractionDigits: 1 })} Hz`
    : t('tools.tleToneOff')
  return t('tools.tleProfile', { rx: mhz(rxHz), tx: mhz(txHz), tone })
}

function recordProfileLabel(id: number): string {
  const builtIn = profileById(id)
  if (builtIn) return formatProfile(builtIn.rxHz, builtIn.txHz, builtIn.toneHz)
  const custom = customProfile(id)
  if (custom) return formatProfile(custom.rx_hz, custom.tx_hz, custom.tx_tone_tenths)
  const auto = matchedProfileById(id)
  return auto ? formatProfile(auto.rx_hz, auto.tx_hz, auto.tx_tone_tenths) : t('tools.tleNoBuiltIn')
}

function defaultCustomEntry(id: number): { rxMHz: string; txMHz: string; toneHz: string } {
  const auto = matchedProfileById(id)
  if (!auto) return { rxMHz: '', txMHz: '', toneHz: '' }
  return {
    rxMHz: (auto.rx_hz / 1e6).toFixed(3),
    txMHz: (auto.tx_hz / 1e6).toFixed(3),
    toneHz: auto.tx_tone_tenths > 0 ? String(Number((auto.tx_tone_tenths / 10).toFixed(1))) : '',
  }
}

function applyCatalog(list: TleRecord[], label: string, providerUrl: string, snapshot = false): void {
  catalog.value = list
  source.value = label
  provider.value = providerUrl
  viaSnapshot.value = snapshot
  for (const key of Object.keys(customFreqs)) delete customFreqs[Number(key)]
  const present = new Set(list.map((record) => record.catalog_id))
  selected.value = DEFAULT_SELECTED_IDS.filter((id) => present.has(id))
  error.value = ''
  stage.value = ''
}

function loadCatalog(text: string, label: string, providerUrl: string): void {
  error.value = ''
  stage.value = ''
  try {
    applyCatalog(parseTleCatalog(text), label, providerUrl)
  } catch (cause) {
    catalog.value = null
    selected.value = []
    viaSnapshot.value = false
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
  stage.value = ''
  try {
    const result = sourceId.value === 'custom'
      ? await fetchCustomTle(customUrl.value)
      : await fetchOnlineTle(sourceId.value, fetch, import.meta.env.BASE_URL)
    applyCatalog(result.records, result.label, result.provider, !!result.viaSnapshot)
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
    if (!profileById(id) && !customFreqs[id]) customFreqs[id] = defaultCustomEntry(id)
    selected.value = [...selected.value, id]
  } else if (!checked) {
    selected.value = selected.value.filter((item) => item !== id)
  }
  error.value = ''
}

function profileLabel(id: number): string {
  return recordProfileLabel(id)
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
      <div class="tle-source-fields">
        <label class="tool-field">
          <span>{{ t('tools.tleSourceLabel') }}</span>
          <select v-model="sourceId" :disabled="fetching">
            <option v-for="item in ONLINE_TLE_SOURCES" :key="item.id" :value="item.id">{{ sourceLabel(item) }}</option>
            <option value="custom">{{ t('tools.tleSourceCustom') }}</option>
          </select>
        </label>
        <label v-if="sourceId === 'custom'" class="tool-field">
          <span>{{ t('tools.tleCustomUrlLabel') }}</span>
          <input v-model.trim="customUrl" type="url" placeholder="https://example.org/amateur.tle" :disabled="fetching" />
        </label>
      </div>
      <div class="tool-actions">
        <button type="button" class="button button-small button-primary" :disabled="fetching" @click="fetchOnline">
          {{ fetching ? t('tools.tleFetching') : t('tools.tleFetch') }}
        </button>
        <button type="button" class="button button-small" @click="fileInput?.click()">⇧ {{ t('tools.tlePick') }}</button>
      </div>
      <p v-if="catalog" class="small muted">{{ t('tools.tleSource', { source }) }} · {{ t('tools.tleCatalogInfo', { total: formatNumber(catalog.length, locale), builtin: formatNumber(autoCount, locale) }) }}</p>
      <p v-if="catalog && viaSnapshot" class="small muted">{{ t('tools.tleSnapshotNote') }}</p>
      <template v-if="catalog">
        <div class="tool-actions">
          <input v-model="search" type="search" :placeholder="t('tools.tleSearch')" :aria-label="t('tools.tleSearch')" />
          <span class="small muted">{{ t('tools.tleSelected', { count: selected.length, max: maxSelected }) }}</span>
        </div>
        <div v-if="!matching.length" class="tool-message">{{ t('tools.tleNoMatch') }}</div>
        <div v-else class="tle-profile-list">
          <div v-for="record in matching" :key="record.catalog_id" class="tle-profile-row">
            <label class="tle-profile-check">
              <input type="checkbox" :checked="selected.includes(record.catalog_id)" @change="toggle(record.catalog_id, $event)" />
              <span>
                <b>{{ record.name }}</b>
                <small>#{{ record.catalog_id }} · {{ profileLabel(record.catalog_id) }}</small>
              </span>
            </label>
            <div v-if="selected.includes(record.catalog_id) && !profileById(record.catalog_id)" class="tle-custom-fields">
              <p v-if="matchedProfileById(record.catalog_id)" class="small muted tle-auto-note">{{ t('tools.tleAutoMatched', { source: SATELLITE_FREQUENCY_CATALOG_INFO.source }) }}</p>
              <label><span>{{ t('tools.tleRxMhz') }}</span><input v-model="customFreqs[record.catalog_id].rxMHz" type="number" min="1" max="999" step="0.001" inputmode="decimal" placeholder="145.960" /></label>
              <label><span>{{ t('tools.tleTxMhz') }}</span><input v-model="customFreqs[record.catalog_id].txMHz" type="number" min="1" max="999" step="0.001" inputmode="decimal" placeholder="435.250" /></label>
              <label><span>{{ t('tools.tleToneHz') }}</span><input v-model="customFreqs[record.catalog_id].toneHz" type="number" min="60" max="260" step="0.1" inputmode="decimal" placeholder="0" /></label>
            </div>
          </div>
        </div>
      </template>
      <p v-else-if="!fetching" class="tool-message">{{ t('tools.tleEmpty') }}</p>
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