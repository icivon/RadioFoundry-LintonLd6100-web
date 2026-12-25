<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import StatusBadge from '../components/StatusBadge.vue'
import { assetUrl } from '../lib/assets'
import { localePath } from '../lib/locale'
import { usePreferencesStore } from '../stores/preferences'
const { t } = useI18n()
const preferences = usePreferencesStore()
const lp = (path: string): string => localePath(preferences.locale, path)
const entries = [
  { id: 'q1', icon: '01', route: '/features' }, { id: 'q2', icon: '02', route: '/manual' },
  { id: 'q3', icon: '03', route: '/flash' }, { id: 'q4', icon: '04', route: '/cps' },
  { id: 'q5', icon: '05', route: '/tools' }, { id: 'q6', icon: '06', route: '/screens' },
]
</script>

<template>
  <div class="container">
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow">{{ t('home.eyebrow') }}</p>
        <h1>{{ t('home.titleA') }} <span>{{ t('home.titleB') }}</span><br />{{ t('home.headline') }}<br />{{ t('home.headline2') }}</h1>
        <p class="hero-lead">{{ t('home.lead') }}</p>
        <div class="hero-actions"><RouterLink class="button button-primary" :to="lp('/flash')">{{ t('home.flash') }} <span aria-hidden="true">→</span></RouterLink><RouterLink class="button" :to="lp('/manual')">{{ t('home.manual') }}</RouterLink><StatusBadge tone="warn">{{ t('home.ready') }}</StatusBadge></div>
        <div class="hero-meta"><StatusBadge>Vue 3 + Vite</StatusBadge><StatusBadge>{{ t('common.chrome') }}</StatusBadge><StatusBadge>{{ t('common.local') }}</StatusBadge></div>
      </div>
      <div class="hero-art">
        <div class="hero-grid"></div><div class="hero-glow"></div>
        <div class="floating-tag tag-one"><b>HR_C7000</b>SoC · CK803S</div><div class="floating-tag tag-two"><b>16 MiB</b>Data Flash · backup only</div><div class="floating-tag tag-three"><b>2 MiB + codec</b>Program Flash</div>
        <div class="radio-wrap"><img class="radio-body" :src="assetUrl('ld6100.svg')" alt="Linton LD-6100 radio" /><img class="radio-screen" :src="assetUrl('home_dmr.png')" alt="LD-6100 DMR home screen" /></div>
      </div>
    </section>
    <section class="stats-grid" aria-label="LD-6100 highlights"><article class="stat-card"><b>160×128</b><span>{{ t('home.statScreen') }}</span></article><article class="stat-card"><b>136–174 / 400–480 MHz</b><span>{{ t('home.statBands') }}</span></article><article class="stat-card"><b>6×3 + 3</b><span>{{ t('home.statKeys') }}</span></article><article class="stat-card"><b>LOCAL</b><span>{{ t('home.statLocal') }}</span></article></section>
    <section class="quick-section"><div class="section-title"><div><p class="eyebrow">RADIOFOUNDRY / LD-6100</p><h2>{{ t('home.quick') }}</h2></div><span class="section-mark">08 PAGES</span></div><div class="quick-grid"><RouterLink v-for="entry in entries" :key="entry.id" class="quick-card" :to="lp(entry.route)"><span class="quick-icon">{{ entry.icon }}</span><b>{{ t(`home.${entry.id}`) }}</b><span>{{ t(`home.${entry.id}d`) }}</span><i aria-hidden="true">↗</i></RouterLink></div></section>
    <aside class="safety-callout"><div class="callout-icon">!</div><div><b>{{ t('home.note') }}</b><p>{{ t('home.noteText') }}</p></div><RouterLink :to="lp('/flash')" aria-label="Safety information">→</RouterLink></aside>
  </div>
</template>
