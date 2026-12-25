<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageHeader from '../components/PageHeader.vue'
import StatusBadge from '../components/StatusBadge.vue'
const { t } = useI18n()
const steps = ['step1', 'step2', 'step3', 'step4']
</script>

<template>
  <div class="container page-container"><PageHeader :eyebrow="t('flash.eyebrow')" :title="t('flash.title')" :lead="t('flash.lead')" :badge="t('flash.pending')" />
    <div class="flash-layout"><div><div class="surface-card stepper"><template v-for="(step, index) in steps" :key="step"><div class="step-item" :class="{ current: index === 0 }"><span>{{ index + 1 }}</span>{{ t(`flash.${step}`) }}</div><i v-if="index < steps.length - 1" class="step-line"></i></template></div>
        <section class="surface-card connect-card"><div class="device-avatar">RF</div><div class="connect-copy"><b>{{ t('flash.connect') }}</b><span>{{ t('flash.disconnected') }} · 115200 baud</span><p>{{ t('flash.connectHint') }}</p></div><StatusBadge tone="warn">{{ t('common.coming') }}</StatusBadge></section>
        <section class="surface-card panel-card"><div class="panel-heading"><div><span class="tiny-label">01 / BACKUP</span><h2>{{ t('flash.backup') }}</h2></div><StatusBadge tone="info">{{ t('common.local') }}</StatusBadge></div><label class="backup-option"><input type="checkbox" checked disabled /><span><b>{{ t('flash.program') }}</b><small>Program memory · 0x03000000</small></span><i>Required</i></label><label class="backup-option"><input type="checkbox" checked disabled /><span><b>{{ t('flash.calibration') }}</b><small>Read-only calibration data</small></span><i>Read only</i></label><label class="backup-option"><input type="checkbox" disabled /><span><b>{{ t('flash.data') }}</b><small>Optional archive · never restored by this workflow</small></span><i>Optional</i></label><div class="code-note"><span>i</span><p><b>{{ t('flash.restore') }}</b>{{ t('flash.restoreText') }}</p></div><button class="button button-primary" disabled>{{ t('flash.choose') }} <span>↗</span></button></section>
        <section class="surface-card panel-card safety-panel"><div class="panel-heading"><div><span class="tiny-label">02 / SAFETY</span><h2>{{ t('flash.safety') }}</h2></div><span class="shield-icon">✓</span></div><p>{{ t('flash.safetyText') }}</p><div class="migration-notice">{{ t('flash.pending') }}</div></section>
      </div>
      <aside class="flash-aside"><section class="surface-card aside-card"><div class="aside-graphic">◉</div><StatusBadge tone="warn">{{ t('common.chrome') }}</StatusBadge><h3>{{ t('flash.connect') }}</h3><p>{{ t('flash.connectHint') }}</p><div class="aside-rule"></div><span class="tiny-label">{{ t('flash.local') }}</span><div class="browser-pills"><span>HTTPS</span><span>localhost</span></div></section><section class="warning-card"><div class="warning-symbol">!</div><div><b>{{ t('flash.restore') }}</b><p>{{ t('flash.restoreText') }}</p></div></section></aside>
    </div>
  </div>
</template>
