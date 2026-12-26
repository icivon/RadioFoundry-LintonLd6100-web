<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import CpsWorkspace from '../components/CpsWorkspace.vue'
type ConnectionState = { state: 'disconnected' } | { state: 'connecting' } | { state: 'connected'; board: string }
const { t } = useI18n()
const connection = ref<ConnectionState>({ state: 'disconnected' })
const badgeTone = computed(() => connection.value.state === 'connected' ? 'ok' : connection.value.state === 'connecting' ? 'info' : 'warn')
const badgeText = computed(() => {
  if (connection.value.state === 'connected') return t('cps.connectedDevice', { board: connection.value.board })
  if (connection.value.state === 'connecting') return t('cps.connecting')
  return t('cps.offlineEditor')
})
</script>

<template>
  <div class="container page-container">
    <PageHeader :eyebrow="t('cps.eyebrow')" :title="t('cps.title')" :lead="t('cps.lead')" :badge="badgeText" :badge-tone="badgeTone" />
    <CpsWorkspace @connection="connection = $event" />
  </div>
</template>
