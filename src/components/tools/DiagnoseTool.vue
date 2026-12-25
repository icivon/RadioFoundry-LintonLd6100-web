<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import StatusBadge from '../StatusBadge.vue'
import { Ld6100CpsSession, type RadioProbe } from '../../lib/cps/serial.ts'
import { probeReportLines, summarizeProbe } from '../../lib/tools/diagnose.ts'

const { t } = useI18n()
const radio = ref<RadioProbe | null>(null)
const error = ref('')
const busy = ref(false)
const copied = ref(false)
let session: Ld6100CpsSession | null = null

const summary = computed(() => radio.value ? summarizeProbe(radio.value) : null)
const webSerial = typeof navigator !== 'undefined' && 'serial' in navigator
const secure = typeof window !== 'undefined' && window.isSecureContext
const yesNo = (value: boolean): string => value ? t('tools.diagYes') : t('tools.diagNo')

async function connect(): Promise<void> {
  error.value = ''
  copied.value = false
  busy.value = true
  try {
    const connected = await Ld6100CpsSession.connect()
    session = connected.session
    radio.value = connected.radio
  } catch (cause) {
    error.value = t('tools.diagFailed', { error: cause instanceof Error ? cause.message : String(cause) })
  } finally {
    busy.value = false
  }
}

async function disconnect(): Promise<void> {
  await session?.close()
  session = null
  radio.value = null
}

async function copyReport(): Promise<void> {
  if (!radio.value) return
  const text = probeReportLines(radio.value).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    window.setTimeout(() => { copied.value = false }, 2500)
  } catch (cause) {
    error.value = t('tools.error', { error: cause instanceof Error ? cause.message : String(cause) })
  }
}

onBeforeUnmount(() => { void disconnect() })
</script>

<template>
  <article class="surface-card tool-card tool-panel" id="tool-diagnose">
    <div class="tool-heading"><span class="tool-icon">USB</span><span class="tool-index">04</span></div>
    <div><h2>{{ t('tools.diagnose') }}</h2><p>{{ t('tools.diagnoseText') }}</p></div>
    <div class="tool-tags"><span>WEB SERIAL · 115200</span><StatusBadge tone="info">DEBUG-LINK</StatusBadge></div>

    <div class="tool-form">
      <dl class="tool-stats">
        <div><dt>{{ t('tools.diagWebSerial') }}</dt><dd>{{ yesNo(webSerial) }}</dd></div>
        <div><dt>{{ t('tools.diagSecure') }}</dt><dd>{{ yesNo(secure) }}</dd></div>
      </dl>
      <div class="tool-actions">
        <button type="button" class="button button-small button-primary" :disabled="busy || !!radio || !webSerial || !secure" @click="connect">
          {{ busy ? t('tools.diagConnecting') : t('tools.diagConnect') }}
        </button>
        <button type="button" class="button button-small" :disabled="!radio" @click="disconnect">{{ t('tools.diagDisconnect') }}</button>
        <button type="button" class="button button-small" :disabled="!radio" @click="copyReport">
          {{ copied ? t('tools.diagCopy') + ' ✓' : t('tools.diagCopy') }}
        </button>
      </div>
    </div>

    <p v-if="error" class="tool-message tool-error" role="alert">{{ error }}</p>
    <p v-else-if="!summary" class="tool-message">{{ t('tools.diagEmpty') }}</p>
    <template v-else>
      <p class="tool-message tool-ok" role="status">{{ t('tools.diagOk') }}</p>
      <dl class="tool-stats">
        <div><dt>{{ t('tools.diagBoard') }}</dt><dd>{{ summary.board }}</dd></div>
        <div><dt>{{ t('tools.diagFirmware') }}</dt><dd>{{ summary.firmware || '—' }}</dd></div>
        <div><dt>{{ t('tools.diagUid') }}</dt><dd><code class="sha-code">{{ summary.uid }}</code></dd></div>
        <div><dt>DEBUGLINK</dt><dd>{{ yesNo(summary.debuglink) }}</dd></div>
        <div><dt>SATELLITE</dt><dd>{{ yesNo(summary.satellite) }}</dd></div>
        <div><dt>SATELLITE_TLE</dt><dd>{{ yesNo(summary.tle) }}</dd></div>
      </dl>
      <h3 class="tool-subtitle">{{ t('tools.diagFeatures') }}</h3>
      <div class="feature-pills">
        <span v-for="feature in summary.features" :key="feature">{{ feature }}</span>
      </div>
    </template>
    <p class="small muted">{{ t('tools.diagNote') }}</p>
  </article>
</template>