<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import { assetUrl } from '../lib/assets'
const { t } = useI18n()
const shots = ['home_dmr', 'home_fm', 'channels', 'contacts', 'satellite', 'settings', 'zone_offer', 'diagnostics', 'about', 'crash_log']
const selected = ref('home_dmr')
const image = (name: string) => assetUrl(`${name}.png`)
const title = (name: string) => t(`screens.${name === 'home_dmr' ? 'homeDmr' : name === 'home_fm' ? 'homeFm' : name === 'zone_offer' ? 'zones' : name === 'crash_log' ? 'diagnostics' : name}`)
const activeImage = computed(() => image(selected.value))
</script>

<template>
  <div class="container page-container"><PageHeader :eyebrow="t('screens.eyebrow')" :title="t('screens.title')" :lead="t('screens.lead')" />
    <div class="screens-layout"><section class="screen-viewer"><div class="screen-frame"><img :src="activeImage" :alt="title(selected)" /></div><div class="viewer-caption"><span>DISPLAY / 160×128</span><b>{{ title(selected) }}</b><small>RadioFoundry · Linton LD-6100</small></div><div class="viewer-grid"></div></section><section class="surface-card gallery-panel"><div class="gallery-heading"><div><span class="tiny-label">FIRMWARE UI / GALLERY</span><h2>{{ t('screens.title') }}</h2></div><span class="gallery-count">{{ shots.length.toString().padStart(2, '0') }} SCREENS</span></div><div class="shot-grid"><button v-for="shot in shots" :key="shot" class="shot-card" :class="{ selected: shot === selected }" @click="selected = shot"><img :src="image(shot)" :alt="title(shot)" /><span>{{ title(shot) }}</span></button></div><p class="gallery-note">{{ t('screens.lead') }}</p></section></div>
  </div>
</template>
