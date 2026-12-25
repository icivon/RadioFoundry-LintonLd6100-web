<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { usePreferencesStore, type LocaleCode } from './stores/preferences'
import { assetUrl } from './lib/assets'

const { t, locale } = useI18n()
const preferences = usePreferencesStore()
const route = useRoute()
const links = ['home', 'features', 'manual', 'flash', 'cps', 'tools', 'screens', 'about'] as const
const localeCodes: LocaleCode[] = ['zh-CN', 'en', 'ru']
const localeLabels: Record<LocaleCode, string> = { 'zh-CN': '中', en: 'EN', ru: 'RU' }
const activeRoute = computed(() => String(route.name ?? 'home'))

watch(() => preferences.locale, (value) => { locale.value = value }, { immediate: true })
function setLocale(value: LocaleCode) { preferences.setLocale(value); locale.value = value }
function toggleTheme() { preferences.toggleTheme() }
</script>

<template>
  <div class="app-shell">
    <header class="site-header">
      <div class="topbar">
        <RouterLink class="brand" to="/" aria-label="RadioFoundry Linton LD-6100">
          <img :src="assetUrl('icon.svg')" alt="" />
          <span>Radio<b>Foundry</b></span><i class="brand-divider"></i>
          <span class="model-chip">Linton <b>LD-6100</b></span>
        </RouterLink>
        <nav class="main-nav" :aria-label="t('common.menu')">
          <RouterLink v-for="item in links" :key="item" :to="item === 'home' ? '/' : `/${item}`" :class="{ active: activeRoute === item }">
            {{ t(`nav.${item}`) }}
          </RouterLink>
        </nav>
        <div class="header-actions">
          <button class="icon-button" :aria-label="t('common.theme')" @click="toggleTheme">◐</button>
          <div class="language-switch" :aria-label="t('common.language')">
            <button v-for="code in localeCodes" :key="code" :class="{ active: preferences.locale === code }" @click="setLocale(code)">{{ localeLabels[code] }}</button>
          </div>
        </div>
      </div>
    </header>
    <main class="page-main"><RouterView /></main>
    <footer class="site-footer">
      <div class="footer-inner"><div class="footer-brand"><img :src="assetUrl('icon.svg')" alt="" /><span>{{ t('footer.project') }}</span></div><span>{{ t('footer.contributor') }}</span><span>{{ t('footer.license') }}</span></div>
    </footer>
  </div>
</template>
