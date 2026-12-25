<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import StatusBadge from '../components/StatusBadge.vue'
import IddbTool from '../components/tools/IddbTool.vue'
import TleTool from '../components/tools/TleTool.vue'
import FileTool from '../components/tools/FileTool.vue'
import DiagnoseTool from '../components/tools/DiagnoseTool.vue'
const { t } = useI18n()
</script>

<template>
  <div class="container page-container">
    <PageHeader :eyebrow="t('tools.eyebrow')" :title="t('tools.title')" :lead="t('tools.lead')" />
    <div class="tools-banner">
      <div class="local-icon">⌂</div>
      <div><b>{{ t('tools.local') }}</b><p>{{ t('common.local') }}</p></div>
      <StatusBadge tone="ok">LOCAL FIRST</StatusBadge>
    </div>
    <div class="tools-grid">
      <IddbTool />
      <TleTool />
      <FileTool />
      <DiagnoseTool />
    </div>
  </div>
</template>