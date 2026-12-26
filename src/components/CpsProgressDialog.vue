<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { useId } from 'vue'

withDefaults(defineProps<{
  title: string
  percent: number
  done?: number
  total?: number
  note?: string
  cancelLabel?: string
  cancelDisabled?: boolean
}>(), { done: 0, total: 0, note: '', cancelLabel: '', cancelDisabled: false })

const emit = defineEmits<{ cancel: [] }>()
const id = useId()
</script>

<template>
  <Teleport to="body">
    <div class="cps-progress-backdrop" role="presentation">
      <section class="surface-card cps-progress-dialog" role="dialog" aria-modal="true" :aria-labelledby="`${id}-title`" :aria-describedby="`${id}-status`">
        <h3 :id="`${id}-title`">{{ title }}</h3>
        <div class="cps-progress-track" :class="{ indeterminate: !total }" role="progressbar" :aria-label="title" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="percent">
          <i :style="{ width: `${total ? percent : 35}%` }"></i>
        </div>
        <p :id="`${id}-status`" class="cps-progress-status" aria-live="polite">
          <template v-if="total"><strong>{{ percent }}%</strong><span>{{ done.toLocaleString() }} / {{ total.toLocaleString() }}</span></template>
          <span v-else>{{ note }}</span>
        </p>
        <p v-if="total && note" class="cps-progress-note">{{ note }}</p>
        <div v-if="cancelLabel" class="cps-progress-actions">
          <button class="button" :disabled="cancelDisabled" @click="emit('cancel')">{{ cancelLabel }}</button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.cps-progress-backdrop { position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.55); }
.cps-progress-dialog { width: min(440px, 100%); max-height: 90vh; overflow: auto; display: flex; flex-direction: column; gap: 10px; padding: 20px; }
.cps-progress-dialog h3 { margin: 0; }
.cps-progress-track { height: 8px; border-radius: 999px; background: var(--surface-2, var(--border)); overflow: hidden; }
.cps-progress-track i { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .15s linear; }
.cps-progress-track.indeterminate i { animation: cps-progress-indeterminate 1.2s ease-in-out infinite; }
.cps-progress-status { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; margin: 0; font-size: 16px; line-height: 1.5; }
.cps-progress-status strong { font-size: 18px; color: var(--accent); }
.cps-progress-status span { color: var(--text); }
.cps-progress-note { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.5; }
.cps-progress-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
@keyframes cps-progress-indeterminate {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(300%); }
}
</style>