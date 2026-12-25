<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from '../StatusBadge.vue'
import { DEFAULT_TEMPLATE, TEMPLATES } from '../../lib/cps/radioid.ts'
import { TEXT_LENGTHS } from '../../lib/cps/iddb.ts'
import { buildIddbDatabase, IddbBuildError, type IddbBuildResult } from '../../lib/tools/iddb-build.ts'
import { downloadBytes, downloadText, formatByteSize } from '../../lib/tools/file.ts'
import { formatNumber } from '../../lib/format.ts'

const { t, locale } = useI18n()
const fileInput = ref<HTMLInputElement | null>(null)
const fileName = ref('')
const sourceText = ref('')
const format = ref<'N' | 'C'>('N')
const textLen = ref<16 | 24 | 32 | 48>(32)
const template = ref(DEFAULT_TEMPLATE)
const upper = ref(false)
const callsOnly = ref(false)
const country = ref('')
const query = ref('')
const result = ref<IddbBuildResult | null>(null)
const error = ref('')

const templates = TEMPLATES
const lengths = TEXT_LENGTHS

function describeError(cause: unknown): string {
  if (cause instanceof IddbBuildError) {
    const keys = { empty: 'errEmpty', 'no-records': 'errNoRecords', 'too-large': 'errTooLarge', invalid: 'errInvalid' } as const
    return t(`tools.${keys[cause.code]}`)
  }
  return t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
}

function build(): void {
  error.value = ''
  result.value = null
  if (!sourceText.value || !fileName.value) return
  try {
    result.value = buildIddbDatabase(fileName.value, sourceText.value, {
      format: format.value, textLen: textLen.value, template: template.value, upper: upper.value,
      callsOnly: callsOnly.value, country: country.value, query: query.value,
    })
  } catch (cause) {
    error.value = describeError(cause)
  }
}

async function picked(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  fileName.value = file.name
  sourceText.value = await file.text()
  build()
}

function exportBin(): void {
  if (!result.value) return
  downloadBytes(`ld6100-iddb-${result.value.format}-${result.value.textLen}.bin`, result.value.bytes)
}

function exportCsv(): void {
  if (!result.value) return
  downloadText(`ld6100-iddb-${result.value.format}-${result.value.textLen}.csv`, result.value.csv, 'text/csv;charset=utf-8')
}
</script>

<template>
  <article class="surface-card tool-card tool-panel" id="tool-iddb">
    <div class="tool-heading"><span class="tool-icon">ID</span><span class="tool-index">01</span></div>
    <div><h2>{{ t('tools.iddb') }}</h2><p>{{ t('tools.iddbText') }}</p></div>
    <div class="tool-tags"><span>CSV · JSON · .BIN</span><StatusBadge tone="ok">{{ t('tools.ready') }}</StatusBadge></div>

    <div class="tool-form">
      <input ref="fileInput" hidden type="file" aria-hidden="true" tabindex="-1" accept=".csv,.json,text/csv,application/json" @change="picked" />
      <div class="tool-actions">
        <button type="button" class="button button-small" @click="fileInput?.click()">⇧ {{ t('tools.iddbPick') }}</button>
        <span class="small muted">{{ fileName || t('tools.noFile') }}</span>
      </div>
      <div class="record-fields tool-fields">
        <label><span>{{ t('tools.iddbFormat') }}</span>
          <select v-model="format">
            <option value="N">N</option>
            <option value="C">C</option>
          </select>
        </label>
        <label><span>{{ t('tools.iddbTextLen') }}</span>
          <select v-model.number="textLen">
            <option v-for="length in lengths" :key="length" :value="length">{{ length }}</option>
          </select>
        </label>
        <label><span>{{ t('tools.iddbTemplate') }}</span>
          <input v-model="template" list="iddb-template-list" />
          <datalist id="iddb-template-list"><option v-for="item in templates" :key="item" :value="item" /></datalist>
        </label>
        <label><span>{{ t('tools.iddbCountry') }}</span><input v-model="country" :placeholder="t('tools.iddbCountryPh')" /></label>
        <label><span>{{ t('tools.iddbQuery') }}</span><input v-model="query" :placeholder="t('tools.iddbQueryPh')" /></label>
      </div>
      <div class="tool-checks">
        <label><input v-model="upper" type="checkbox" /> {{ t('tools.iddbUpper') }}</label>
        <label><input v-model="callsOnly" type="checkbox" /> {{ t('tools.iddbCallsOnly') }}</label>
        <span class="small muted">{{ t('tools.iddbFormatHint') }}</span>
      </div>
      <div class="tool-actions">
        <button type="button" class="button button-small button-primary" :disabled="!sourceText" @click="build">{{ t('tools.iddbBuild') }}</button>
        <button type="button" class="button button-small" :disabled="!result" @click="exportBin">{{ t('tools.iddbExportBin') }}</button>
        <button type="button" class="button button-small" :disabled="!result" @click="exportCsv">{{ t('tools.iddbExportCsv') }}</button>
      </div>
    </div>

    <p v-if="error" class="tool-message tool-error" role="alert">{{ error }}</p>
    <p v-else-if="!result" class="tool-message">{{ t('tools.iddbEmpty') }}</p>
    <template v-else>
      <dl class="tool-stats">
        <div><dt>{{ t('tools.iddbSource') }}</dt><dd>{{ t(`tools.iddbSource${result.source === 'radioid' ? 'Radioid' : 'Records'}`) }}</dd></div>
        <div><dt>{{ t('tools.iddbTotal') }}</dt><dd>{{ formatNumber(result.total, locale) }}</dd></div>
        <div><dt>{{ t('tools.iddbKept') }}</dt><dd>{{ formatNumber(result.count, locale) }}</dd></div>
        <div><dt>{{ t('tools.iddbDropped') }}</dt><dd>{{ formatNumber(result.dropped, locale) }}</dd></div>
        <div><dt>{{ t('tools.iddbCapacity') }}</dt><dd>{{ formatNumber(result.capacity, locale) }}</dd></div>
        <div><dt>{{ t('tools.iddbBytes') }}</dt><dd>{{ formatByteSize(result.bytesUsed, locale) }}</dd></div>
      </dl>
      <h3 class="tool-subtitle">{{ t('tools.iddbPreview', { count: formatNumber(Math.min(result.records.length, 8), locale) }) }}</h3>
      <div class="table-scroll">
        <table class="tools-table">
          <thead><tr><th>DMR ID</th><th>{{ t('tools.iddbTemplate') }}</th></tr></thead>
          <tbody>
            <tr v-for="record in result.records.slice(0, 8)" :key="record.id"><td>{{ record.id }}</td><td>{{ record.text }}</td></tr>
          </tbody>
        </table>
      </div>
    </template>
    <p class="small muted">{{ t('tools.iddbReadonlyNote') }}</p>
  </article>
</template>