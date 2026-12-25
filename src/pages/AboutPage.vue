<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import StatusBadge from '../components/StatusBadge.vue'
import { assetUrl } from '../lib/assets'
const { t } = useI18n()
</script>

<template>
  <div class="container page-container"><PageHeader :eyebrow="t('about.eyebrow')" :title="t('about.title')" :lead="t('about.lead')" />
    <div class="about-layout"><section class="surface-card about-main"><div class="about-brand"><img :src="assetUrl('icon.svg')" alt="RadioFoundry" /><div><span class="tiny-label">RADIOFOUNDRY / OPEN SOURCE</span><h2>{{ t('about.brand') }}</h2></div></div><p>{{ t('about.desc') }}</p><div class="tech-section"><h3>{{ t('about.tech') }}</h3><div class="tech-pills"><span>Vue 3</span><span>TypeScript</span><span>Vite</span><span>Vue Router</span><span>Pinia</span><span>vue-i18n</span></div></div><div class="about-photo"><img :src="assetUrl('ld6100.svg')" alt="Linton LD-6100 radio" /><div><span>MODEL / 01</span><b>Linton LD-6100</b><small>136–174 / 400–480 MHz · FM / DMR</small></div></div></section>
      <div class="about-side"><section class="contributor-panel"><div class="contributor-orbit"></div><div class="avatar">BG</div><span class="tiny-label">{{ t('about.contributor') }}</span><h2>BG2LNY</h2><p>{{ t('about.role') }}</p><div class="contributor-tags"><span>LD-6100</span><span>RADIOFOUNDRY</span></div></section><div class="surface-card language-card"><h3>{{ t('about.langs') }}</h3><div><span>{{ t('about.zh') }}</span><StatusBadge tone="ok">DEFAULT</StatusBadge></div><div><span>{{ t('about.en') }}</span><StatusBadge tone="soft">EN</StatusBadge></div><div><span>{{ t('about.ru') }}</span><StatusBadge tone="soft">RU</StatusBadge></div></div><div class="disclaimer-panel"><span>!</span><p>{{ t('about.disclaimer') }}</p></div></div></div>
  </div>
</template>
