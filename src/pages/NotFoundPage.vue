<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import { localePath } from '../lib/locale'
import { usePreferencesStore } from '../stores/preferences'
const { t } = useI18n()
const preferences = usePreferencesStore()
const home = computed(() => localePath(preferences.locale, '/'))
const flash = computed(() => localePath(preferences.locale, '/flash'))
const manual = computed(() => localePath(preferences.locale, '/manual'))
</script>

<template>
  <div class="container page-container">
    <PageHeader eyebrow="404" :title="t('notFound.title')" :lead="t('notFound.text')" />
    <section class="surface-card not-found-card">
      <p>{{ t('notFound.hint') }}</p>
      <div class="hero-actions">
        <RouterLink class="button button-primary" :to="home">{{ t('notFound.home') }}</RouterLink>
        <RouterLink class="button" :to="manual">{{ t('notFound.manual') }}</RouterLink>
        <RouterLink class="button" :to="flash">{{ t('notFound.flash') }}</RouterLink>
      </div>
    </section>
  </div>
</template>

<style scoped>
.not-found-card { padding: 24px; }
.not-found-card p { margin: 0 0 16px; color: var(--muted); }
.hero-actions { display: flex; flex-wrap: wrap; gap: 10px; }
</style>