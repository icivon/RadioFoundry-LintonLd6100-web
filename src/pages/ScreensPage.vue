<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import { assetUrl } from '../lib/assets'
import { SCREEN_GROUPS, SCREENS, SCREEN_SCALES, screenSrc, type ScreenEntry, type ScreenGroupId } from '../data/screens'
const { t } = useI18n()
const selected = ref('home_dmr')
const showOtherThemes = ref(false)
const hasOtherThemes = computed(() => SCREENS.some((screen) => !!screen.otherTheme))
const visibleScreens = computed(() => SCREENS.filter((screen) => !screen.otherTheme || showOtherThemes.value))
const screenById = (id: string) => SCREENS.find((screen) => screen.id === id) ?? SCREENS[0]
const activeScreen = computed(() => screenById(selected.value))
const THEME_VARIANTS = new Set(['light', 'high_contrast', 'night'])
const title = (screen: ScreenEntry) => {
  const base = t(`screens.${screen.caption}`)
  if (!screen.otherTheme) return base
  if (THEME_VARIANTS.has(screen.otherTheme)) {
    return t('screens.inTheme', { screen: base, theme: t(`screens.theme_${screen.otherTheme}`) })
  }
  return t('screens.inColor', { screen: base, color: t(`screens.color_${screen.otherTheme}`) })
}
const image = (name: string, scale = 1) => assetUrl(screenSrc(name, scale))
const srcset = (name: string) => SCREEN_SCALES.map((scale) => `${image(name, scale)} ${scale}x`).join(', ')
const activeImage = computed(() => image(activeScreen.value.id, 4))
const activeSrcset = computed(() => srcset(activeScreen.value.id))
const groupScreens = (group: ScreenGroupId) => visibleScreens.value.filter((screen) => screen.group === group)
const groupCount = (group: ScreenGroupId) => groupScreens(group).length
</script>

<template>
  <div class="container page-container">
    <PageHeader :eyebrow="t('screens.eyebrow')" :title="t('screens.title')" :lead="t('screens.lead')" />
    <div class="screens-layout">
      <section class="screen-viewer">
        <div class="screen-frame">
          <img
            :src="activeImage" :srcset="activeSrcset" sizes="(max-width: 780px) 240px, (max-width: 500px) 160px, 320px"
            width="160" height="128" :alt="title(activeScreen)"
          />
        </div>
        <div class="viewer-caption">
          <span>DISPLAY / 160×128</span>
          <b>{{ title(activeScreen) }}</b>
          <small>RadioFoundry · Linton LD-6100</small>
        </div>
      </section>
      <section class="surface-card gallery-panel">
        <div class="gallery-heading">
          <div><span class="tiny-label">FIRMWARE UI / GALLERY</span><h2>{{ t('screens.title') }}</h2></div>
          <span class="gallery-count">{{ t('screens.galleryCount', { count: visibleScreens.length }) }}</span>
        </div>
        <label v-if="hasOtherThemes" class="theme-toggle">
          <input v-model="showOtherThemes" type="checkbox" /> {{ t('screens.otherThemes') }}
        </label>
        <section v-for="group in SCREEN_GROUPS" :key="group.id" class="screen-group" :data-group="group.id">
          <h3 class="screen-group-title"><span>{{ t(`screens.${group.labelKey}`) }}</span><small>{{ groupCount(group.id) }}</small></h3>
          <div class="shot-grid">
            <button
              v-for="screen in groupScreens(group.id)"
              :key="screen.id"
              type="button"
              class="shot-card"
              :class="{ selected: screen.id === activeScreen.id }"
              :aria-pressed="screen.id === activeScreen.id"
              @click="selected = screen.id"
            >
              <img
                :src="image(screen.id, 1)" :srcset="srcset(screen.id)"
                sizes="(max-width: 500px) 42vw, 150px" width="160" height="128" loading="lazy" :alt="title(screen)"
              />
              <span>{{ title(screen) }}</span>
            </button>
          </div>
        </section>
        <p class="gallery-note">{{ t('screens.lead') }}</p>
      </section>
    </div>
  </div>
</template>