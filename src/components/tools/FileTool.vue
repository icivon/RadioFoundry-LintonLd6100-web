<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from '../StatusBadge.vue'
import { extractArchiveEntry, inspectLocalFile, type InspectResult } from '../../lib/tools/inspect.ts'
import { downloadBytes, formatByteSize } from '../../lib/tools/file.ts'
import { formatDate, formatNumber } from '../../lib/format.ts'

const { t, locale } = useI18n()
const fileInput = ref<HTMLInputElement | null>(null)
const fileName = ref('')
const fileBytes = ref<Uint8Array | null>(null)
const result = ref<InspectResult | null>(null)
const error = ref('')
const busy = ref(false)

async function picked(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  error.value = ''
  result.value = null
  busy.value = true
  fileName.value = file.name
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    fileBytes.value = bytes
    result.value = await inspectLocalFile(file.name, bytes)
  } catch (cause) {
    error.value = t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
  } finally {
    busy.value = false
  }
}

async function unpack(name: string): Promise<void> {
  if (!fileBytes.value) return
  try {
    const data = await extractArchiveEntry(fileBytes.value, name)
    if (!data) throw new Error(name)
    downloadBytes(name.split('/').pop() || 'file.bin', data)
  } catch (cause) {
    error.value = t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
  }
}

const yesNo = (value: boolean): string => value ? t('tools.fileYes') : t('tools.fileNo')
</script>

<template>
  <article class="surface-card tool-card tool-panel" id="tool-files">
    <div class="tool-heading"><span class="tool-icon">SHA</span><span class="tool-index">03</span></div>
    <div><h2>{{ t('tools.checksum') }}</h2><p>{{ t('tools.checksumText') }}</p></div>
    <div class="tool-tags"><span>SHA-256 · ZIP · BACKUP</span><StatusBadge tone="ok">{{ t('tools.ready') }}</StatusBadge></div>

    <div class="tool-form">
      <input ref="fileInput" hidden type="file" aria-hidden="true" tabindex="-1" accept=".bin,.zip,.tle,application/zip" @change="picked" />
      <div class="tool-actions">
        <button type="button" class="button button-small" @click="fileInput?.click()">⇧ {{ t('tools.filePick') }}</button>
        <span class="small muted">{{ fileName || t('tools.noFile') }}</span>
      </div>
    </div>

    <p v-if="busy" class="tool-message">{{ t('tools.ready') }}…</p>
    <p v-else-if="error" class="tool-message tool-error" role="alert">{{ error }}</p>
    <p v-else-if="!result" class="tool-message">{{ t('tools.fileEmpty') }}</p>
    <template v-else>
      <dl class="tool-stats">
        <div><dt>{{ t('tools.fileSize') }}</dt><dd>{{ formatByteSize(result.size, locale) }}</dd></div>
        <div class="tool-stat-wide"><dt>{{ t('tools.fileSha') }}</dt><dd><code class="sha-code">{{ result.sha256 }}</code></dd></div>
      </dl>

      <template v-if="result.bundle">
        <h3 class="tool-subtitle">{{ t('tools.fileBundle') }}</h3>
        <dl class="tool-stats">
          <div><dt>{{ t('tools.fileBundleRadio') }}</dt><dd>{{ result.bundle.radio || '—' }}</dd></div>
          <div><dt>{{ t('tools.fileKind') }}</dt><dd>{{ result.bundle.format }}</dd></div>
          <div><dt>{{ t('tools.fileBundleCreated') }}</dt><dd>{{ result.bundle.created ? formatDate(result.bundle.created, locale) : '—' }}</dd></div>
          <div><dt>{{ t('tools.fileBundleFirmwareNow') }}</dt><dd>{{ result.bundle.firmwareNow }}</dd></div>
          <div v-if="result.bundle.firmwareBefore"><dt>{{ t('tools.fileBundleFirmwareBefore') }}</dt><dd>{{ result.bundle.firmwareBefore }}</dd></div>
        </dl>
        <h3 class="tool-subtitle">{{ t('tools.fileBundleParts') }}</h3>
        <div class="table-scroll">
          <table class="tools-table">
            <thead><tr><th>{{ t('tools.fileBundlePart') }}</th><th>{{ t('tools.fileBundleWhat') }}</th><th>{{ t('tools.fileBundleAddr') }}</th><th>{{ t('tools.fileSize') }}</th><th>{{ t('tools.fileBundleVerified') }}</th></tr></thead>
            <tbody>
              <tr v-for="part in result.bundle.parts" :key="part.file">
                <td>{{ part.file }}</td><td>{{ part.what }}</td><td>{{ part.addr }}</td>
                <td>{{ formatNumber(part.size, locale) }}</td>
                <td>
                  <span class="tool-ok">{{ t('tools.fileBundleOk') }}</span>
                  <small v-if="!part.complete"> · {{ t('tools.fileBundleIncomplete') }}</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <p v-else-if="result.archive && result.bundleError" class="tool-message">{{ t('tools.fileBundleInvalid', { error: result.bundleError }) }}</p>

      <template v-if="result.archive">
        <h3 class="tool-subtitle">{{ t('tools.fileArchiveEntries') }}</h3>
        <p class="small muted">{{ t('tools.fileArchiveUnpack') }}</p>
        <div class="table-scroll">
          <table class="tools-table">
            <thead><tr><th>{{ t('tools.fileBundlePart') }}</th><th>{{ t('tools.fileSize') }}</th><th /></tr></thead>
            <tbody>
              <tr v-for="entry in result.entries" :key="entry.name">
                <td>{{ entry.name }}</td><td>{{ formatNumber(entry.size, locale) }}</td>
                <td><button type="button" class="button button-small" @click="unpack(entry.name)">{{ t('tools.fileDownload') }}</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-else-if="result.program">
        <h3 class="tool-subtitle">{{ t('tools.fileProgram') }}</h3>
        <dl class="tool-stats">
          <div><dt>{{ t('tools.fileProgramKind') }}</dt><dd>{{ result.program.kind }}</dd></div>
          <div><dt>{{ t('tools.fileFlag') }}</dt><dd>{{ result.program.flagPresent ? t('tools.fileFlagPresent', { entry: result.program.flagEntry || '' }) : t('tools.fileFlagAbsent') }}</dd></div>
          <div><dt>{{ t('tools.fileAppBlank') }}</dt><dd>{{ yesNo(result.program.appBlank) }}</dd></div>
          <div><dt>{{ t('tools.fileSlotValid') }}</dt><dd>{{ result.program.slotValid ? t('tools.fileYes') : t('tools.fileSlotReason', { reason: result.program.slotReason || '' }) }}</dd></div>
        </dl>
      </template>

      <template v-else-if="result.firmware">
        <h3 class="tool-subtitle">{{ t('tools.fileFirmware') }}</h3>
        <p v-if="result.firmware.ok" class="tool-message tool-ok">{{ t('tools.fileFirmwareOk') }}</p>
        <p v-else class="tool-message tool-error" role="alert">{{ t('tools.fileFirmwareFail', { error: result.firmware.error || '' }) }}</p>
        <template v-if="result.firmware.ok">
          <dl class="tool-stats">
            <div><dt>{{ t('tools.fileMode') }}</dt><dd>{{ result.firmware.mode === 'full' ? t('tools.fileModeFull') : t('tools.fileModeApp') }}</dd></div>
            <div><dt>{{ t('tools.fileHasSlot') }}</dt><dd>{{ yesNo(result.firmware.hasSlot) }}</dd></div>
            <div><dt>{{ t('tools.fileModelFound') }}</dt><dd>{{ yesNo(result.firmware.modelFound) }}</dd></div>
            <div><dt>{{ t('tools.fileRfoundry') }}</dt><dd>{{ yesNo(result.firmware.rfoundryMark) }}</dd></div>
          </dl>
          <div v-if="result.firmware.warnings.length" class="tool-message">
            <b>{{ t('tools.fileWarnings') }}</b>
            <ul><li v-for="warning in result.firmware.warnings" :key="warning">{{ warning }}</li></ul>
          </div>
        </template>
      </template>

      <p v-else-if="result.codeplug" class="tool-message tool-ok">{{ t('tools.fileCodeplug') }}</p>
    </template>
  </article>
</template>