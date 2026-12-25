<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import StatusBadge from '../components/StatusBadge.vue'
const { t } = useI18n()
const tools = [{ id: 'iddb', icon: 'ID', tag: 'CSV · JSON' }, { id: 'tle', icon: 'SAT', tag: '.TLE' }, { id: 'checksum', icon: 'SHA', tag: 'SHA-256' }, { id: 'diagnose', icon: 'USB', tag: 'WEB SERIAL' }]
</script>

<template>
  <div class="container page-container"><PageHeader :eyebrow="t('tools.eyebrow')" :title="t('tools.title')" :lead="t('tools.lead')" />
    <div class="tools-banner"><div class="local-icon">⌂</div><div><b>{{ t('tools.local') }}</b><p>{{ t('common.local') }}</p></div><StatusBadge tone="ok">LOCAL FIRST</StatusBadge></div>
    <div class="tools-grid"><article v-for="(tool, index) in tools" :key="tool.id" class="surface-card tool-card"><div class="tool-heading"><span class="tool-icon">{{ tool.icon }}</span><span class="tool-index">0{{ index + 1 }}</span></div><div><h2>{{ t(`tools.${tool.id}`) }}</h2><p>{{ t(`tools.${tool.id}Text`) }}</p></div><div class="tool-tags"><span>{{ tool.tag }}</span><StatusBadge tone="info">{{ t('tools.pending') }}</StatusBadge></div><button class="button tool-button" disabled>{{ t('common.coming') }} <span>→</span></button></article></div>
  </div>
</template>
