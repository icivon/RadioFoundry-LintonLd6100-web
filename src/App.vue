<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { usePreferencesStore, type LocaleCode } from './stores/preferences'
import { assetUrl } from './lib/assets'
import { loadSiteInfo } from './lib/flasher/releases'
import { browserSuggestedLocale, dismissLangHint, langHintDismissed, storedLocale } from './lib/locale'

const { t, locale } = useI18n()
const preferences = usePreferencesStore()
const route = useRoute()
const links = ['home', 'features', 'manual', 'flash', 'cps', 'tools', 'screens', 'about'] as const
const localeCodes: LocaleCode[] = ['zh-CN', 'en', 'ru']
const localeLabels: Record<LocaleCode, string> = { 'zh-CN': '中', en: 'EN', ru: 'RU' }
const localeNames: Record<LocaleCode, string> = { 'zh-CN': '简体中文', en: 'English', ru: 'Русский' }
const repoUrl = 'https://github.com/RadioFoundry/RadioFoundry'
const webRepoUrl = 'https://github.com/icivon/radioFoundry-LintonLd6100-web'
const discordUrl = 'https://discord.gg/V5qZWtJwXk'
const communityUrl = 'https://www.facebook.com/groups/radiofoundry/'
const issuesUrl = `${repoUrl}/issues/new/choose`
const buildCommit = __BUILD_COMMIT__
const buildIso = __BUILD_TIME__
const commitUrl = buildCommit && buildCommit !== 'dev' ? `${webRepoUrl}/commit/${buildCommit}` : ''
const buildTime = computed(() => {
  const date = new Date(buildIso)
  return Number.isNaN(date.getTime()) ? buildIso : date.toLocaleString(locale.value)
})
const activeRoute = computed(() => String(route.name ?? 'home'))
const langHint = ref<LocaleCode | null>(null)
const firmwareRelease = ref('')
const changelogUrl = computed(() => firmwareRelease.value ? `${repoUrl}/releases` : `${repoUrl}/commits/main`)
const releaseTagUrl = computed(() => firmwareRelease.value ? `${repoUrl}/releases/tag/${encodeURIComponent(firmwareRelease.value)}` : '')
let themeMedia: MediaQueryList | null = null

watch(() => preferences.locale, (value) => { locale.value = value }, { immediate: true })
function setLocale(value: LocaleCode) { preferences.setLocale(value); locale.value = value; langHint.value = null }
function acceptLangHint() { if (langHint.value) setLocale(langHint.value) }
function dismissLangHintBar() { dismissLangHint(); langHint.value = null }
function toggleTheme() { preferences.toggleTheme() }
function onSystemThemeChange() {
  try { if (!localStorage.getItem('rf-ld6100-theme')) preferences.refreshTheme() } catch { preferences.refreshTheme() }
}

onMounted(() => {
  preferences.refreshTheme()
  void loadSiteInfo({ base: import.meta.env.BASE_URL }).then((site) => { firmwareRelease.value = site.release })
  themeMedia = window.matchMedia('(prefers-color-scheme: dark)')
  themeMedia.addEventListener('change', onSystemThemeChange)
  const suggested = browserSuggestedLocale()
  if (!storedLocale() && !langHintDismissed() && suggested !== 'zh-CN') langHint.value = suggested
})
onBeforeUnmount(() => { themeMedia?.removeEventListener('change', onSystemThemeChange) })
</script>

<template>
  <div class="app-shell">
    <a class="skip-link" href="#main">{{ t('common.skip') }}</a>
    <div v-if="langHint" class="lang-hint" role="region" :aria-label="t('common.language')">
      <span>{{ t('langHint.text', { language: localeNames[langHint] }) }}</span>
      <button class="button button-small" type="button" @click="acceptLangHint">{{ t('langHint.switch', { language: localeNames[langHint] }) }}</button>
      <button class="button button-small" type="button" @click="dismissLangHintBar">{{ t('langHint.dismiss') }}</button>
    </div>
    <header class="site-header">
      <div class="topbar">
        <RouterLink class="brand" to="/" aria-label="RadioFoundry Linton LD-6100">
          <img :src="assetUrl('icon.svg')" alt="" />
          <span>Radio<b>Foundry</b></span><i class="brand-divider"></i>
          <span class="model-chip">Linton <b>LD-6100</b></span>
        </RouterLink>
        <nav class="main-nav" :aria-label="t('common.menu')">
          <RouterLink
            v-for="item in links"
            :key="item"
            :to="item === 'home' ? '/' : `/${item}`"
            :class="{ active: activeRoute === item }"
            :aria-current="activeRoute === item ? 'page' : undefined"
          >
            {{ t(`nav.${item}`) }}
          </RouterLink>
        </nav>
        <div class="header-actions">
          <button
            class="icon-button"
            type="button"
            :aria-label="t('common.theme')"
            :title="t('common.theme')"
            :aria-pressed="preferences.theme === 'dark'"
            @click="toggleTheme"
          >{{ preferences.theme === 'dark' ? '☀' : '☾' }}</button>
          <div class="language-switch" role="group" :aria-label="t('common.language')">
            <button
              v-for="code in localeCodes"
              :key="code"
              type="button"
              :class="{ active: preferences.locale === code }"
              :aria-pressed="preferences.locale === code"
              :aria-label="localeNames[code]"
              :lang="code"
              @click="setLocale(code)"
            >{{ localeLabels[code] }}</button>
          </div>
        </div>
      </div>
    </header>
    <main id="main" class="page-main" tabindex="-1"><RouterView /></main>
    <footer class="site-footer">
      <div class="footer-help">
        <a class="help-card" :href="discordUrl" target="_blank" rel="noopener">
          <span class="help-card-icon" aria-hidden="true">D</span>
          <span><strong>{{ t('footer.helpDiscordTitle') }}</strong><span class="help-card-text">{{ t('footer.helpDiscordText') }}</span></span>
        </a>
        <a class="help-card" :href="communityUrl" target="_blank" rel="noopener">
          <span class="help-card-icon" aria-hidden="true">f</span>
          <span><strong>{{ t('footer.helpCommunityTitle') }}</strong><span class="help-card-text">{{ t('footer.helpCommunityText') }}</span></span>
        </a>
        <a class="help-card" :href="issuesUrl" target="_blank" rel="noopener">
          <span class="help-card-icon" aria-hidden="true">!</span>
          <span><strong>{{ t('footer.helpIssuesTitle') }}</strong><span class="help-card-text">{{ t('footer.helpIssuesText') }}</span></span>
        </a>
      </div>
      <div class="footer-inner">
        <div class="footer-brand"><img :src="assetUrl('icon.svg')" alt="" /><span>{{ t('footer.project') }}</span></div>
        <span>{{ t('footer.contributor') }}</span>
        <span>{{ t('footer.license') }} · <a :href="repoUrl" target="_blank" rel="noopener">{{ t('footer.source') }}</a></span>
        <span class="footer-release">
          <template v-if="firmwareRelease"><a :href="releaseTagUrl" target="_blank" rel="noopener">{{ t('footer.firmware', { version: firmwareRelease }) }}</a> · </template>
          <a :href="changelogUrl" target="_blank" rel="noopener">{{ t('footer.changelog') }}</a>
        </span>
        <span class="build-stamp">
          {{ t('footer.build') }}
          <a v-if="commitUrl" :href="commitUrl" target="_blank" rel="noopener">{{ buildCommit }}</a><template v-else>{{ buildCommit }}</template>
          · <time :datetime="buildIso">{{ buildTime }}</time>
        </span>
      </div>
    </footer>
  </div>
</template>