<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import StatusBadge from '../components/StatusBadge.vue'
const { t } = useI18n()
const items = [
  { id: 'fm', icon: 'FM', status: 'ok' }, { id: 'dmr', icon: 'DMR', status: 'warn' },
  { id: 'scan', icon: 'DW', status: 'ok' }, { id: 'screen', icon: 'UI', status: 'ok' },
  { id: 'sat', icon: 'SAT', status: 'ok' }, { id: 'serial', icon: 'USB', status: 'info' },
  { id: 'cps', icon: 'CPS', status: 'info' },
]
</script>

<template>
  <div class="container page-container"><PageHeader :eyebrow="t('features.eyebrow')" :title="t('features.title')" :lead="t('features.lead')" :badge="t('common.bringup')" />
    <div class="feature-grid"><article v-for="item in items" :key="item.id" class="surface-card feature-card"><div class="feature-top"><span class="feature-icon">{{ item.icon }}</span><StatusBadge :tone="item.status as 'ok' | 'warn' | 'info'">{{ t(`common.${item.status === 'ok' ? 'implemented' : item.status === 'warn' ? 'ready' : 'coming'}`) }}</StatusBadge></div><h3>{{ t(`features.${item.id}`) }}</h3><p>{{ t(`features.${item.id}d`) }}</p></article></div>
    <div class="feature-details"><article class="surface-card details-card"><h2>{{ t('features.spec') }}</h2><dl class="spec-list"><div><dt>{{ t('features.band') }}</dt><dd>136–174 / 400–480 MHz</dd></div><div><dt>{{ t('features.display') }}</dt><dd>160×128 · Color TFT</dd></div><div><dt>{{ t('features.flash') }}</dt><dd>25Q16 · 2 MiB</dd></div><div><dt>{{ t('features.data') }}</dt><dd>25Q128 · 16 MiB</dd></div><div><dt>{{ t('features.interface') }}</dt><dd>K-head CH340 · UART0 · 115200</dd></div></dl></article><aside class="safety-card"><span class="callout-icon">i</span><h3>{{ t('common.status') }}</h3><p>{{ t('features.warning') }}</p><div class="status-legend"><StatusBadge tone="ok">{{ t('common.implemented') }}</StatusBadge><StatusBadge tone="warn">{{ t('common.ready') }}</StatusBadge><StatusBadge tone="info">{{ t('common.coming') }}</StatusBadge></div></aside></div>
  </div>
</template>
