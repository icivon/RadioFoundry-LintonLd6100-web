<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import { assetUrl } from '../lib/assets'
const { t } = useI18n()
const sections = ['intro', 'keys', 'channels', 'prepare', 'faq']
</script>

<template>
  <div class="container page-container"><PageHeader :eyebrow="t('manual.eyebrow')" :title="t('manual.title')" :lead="t('manual.lead')" />
    <div class="manual-layout"><aside class="surface-card toc-card"><span class="tiny-label">{{ t('manual.toc') }}</span><a v-for="section in sections" :key="section" :href="`#${section}`">{{ t(`manual.${section}`) }}<span>↘</span></a></aside>
      <article class="surface-card manual-article"><section v-for="(section, index) in sections" :id="section" :key="section" class="manual-section"><div class="manual-number">0{{ index + 1 }}</div><div><h2>{{ t(`manual.${section}`) }}</h2><p>{{ t(`manual.${section}Text`) }}</p><div v-if="section === 'prepare'" class="inline-warning"><b>⚠</b><span>{{ t('flash.restoreText') }}</span></div></div></section></article>
      <aside class="surface-card manual-side"><h3>{{ t('manual.sidebar') }}</h3><div><span>{{ t('manual.screen') }}</span><b>160×128 TFT</b></div><div><span>{{ t('manual.band') }}</span><b>136–174 / 400–480 MHz</b></div><div><span>{{ t('manual.cable') }}</span><b>K-head · CH340</b></div><div><span>{{ t('manual.fw') }}</span><b>RadioFoundry</b></div><img :src="assetUrl('diagnostics.png')" alt="LD-6100 diagnostics screen example" /></aside>
    </div>
  </div>
</template>
