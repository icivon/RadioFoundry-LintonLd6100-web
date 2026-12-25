<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import CpsWorkspace from '../components/CpsWorkspace.vue'
const { t } = useI18n()
</script>

<template>
  <div class="container page-container">
    <PageHeader :eyebrow="t('cps.eyebrow')" :title="t('cps.title')" :lead="t('cps.lead')" :badge="t('cps.offlineEditor')" />
    <CpsWorkspace />
  </div>
</template>
