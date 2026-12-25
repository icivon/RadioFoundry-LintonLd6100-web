<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
import { computed } from 'vue'
import { assetUrl } from '../lib/assets'
import { LD6100_FRAME, boxPercent, circlePercent } from '../data/radio-ld6100'

const props = withDefaults(defineProps<{
  label?: string
  percent?: number
  led?: 'off' | 'red' | 'green' | 'amber'
  highlightKeys?: readonly string[]
}>(), { label: '', percent: 0, led: 'off', highlightKeys: () => [] })

const screenStyle = computed(() => boxPercent(LD6100_FRAME.screen))
const ledStyle = computed(() => circlePercent(LD6100_FRAME.led))
const held = computed(() => new Set(props.highlightKeys))
const keyStyles = computed(() => Object.fromEntries(
  Object.entries(LD6100_FRAME.keys).filter(([name]) => held.value.has(name)).map(([name, box]) => [name, boxPercent(box)]),
) as Record<string, Record<string, string>>)
</script>

<template>
  <figure class="flasher-radio" :aria-label="label">
    <div class="flasher-radio-stage">
      <img class="flasher-radio-body" :src="assetUrl('ld6100.svg')" alt="Linton LD-6100" />
      <div class="flasher-radio-screen" :style="screenStyle">
        <span class="flasher-radio-line">{{ label }}</span>
        <i v-if="percent > 0" class="flasher-radio-bar"><b :style="{ width: `${Math.min(100, percent)}%` }"></b></i>
        <span v-if="percent > 0" class="flasher-radio-pct">{{ percent }}%</span>
      </div>
      <span class="flasher-radio-led" :class="`led-${led}`" :style="ledStyle" aria-hidden="true"></span>
      <template v-for="(style, key) in keyStyles" :key="key">
        <span class="flasher-radio-key" :style="style" aria-hidden="true"></span>
      </template>
    </div>
  </figure>
</template>

<style scoped>
.flasher-radio { margin: 0; }
.flasher-radio-stage { position: relative; width: 150px; margin: 0 auto; }
.flasher-radio-body { display: block; width: 100%; height: auto; }
.flasher-radio-screen {
  position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  overflow: hidden; background: #0b0f14; color: #d7f5e6; font: 600 8px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
  text-align: center; padding: 2px;
}
.flasher-radio-line { max-width: 100%; overflow-wrap: anywhere; }
.flasher-radio-pct { font-size: 7px; color: #93e6c4; }
.flasher-radio-bar { display: block; width: 72%; height: 4px; border: 1px solid #3f6b5e; background: #14211d; }
.flasher-radio-bar b { display: block; height: 100%; background: #56d8a6; }
.flasher-radio-led {
  position: absolute; border-radius: 50%; box-shadow: 0 0 0 2px rgba(0, 0, 0, .35);
}
.flasher-radio-led.led-off { background: #38201e; }
.flasher-radio-led.led-red { background: #ff4b3e; box-shadow: 0 0 8px #ff4b3e; }
.flasher-radio-led.led-green { background: #4ade80; box-shadow: 0 0 8px #4ade80; }
.flasher-radio-led.led-amber { background: #fbbf24; box-shadow: 0 0 8px #fbbf24; animation: led-blink 1s steps(2, start) infinite; }
.flasher-radio-key { position: absolute; border: 2px solid #ffd166; border-radius: 6px; box-shadow: 0 0 6px rgba(255, 209, 102, .8); }
@keyframes led-blink { to { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .flasher-radio-led.led-amber { animation: none; } }
</style>