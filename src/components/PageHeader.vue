<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
withDefaults(defineProps<{ eyebrow: string; title: string; lead: string; badge?: string; badgeTone?: 'ok' | 'warn' | 'info' | 'soft' }>(), { badgeTone: 'warn' })
</script>

<template>
  <div class="page-heading">
    <div><p class="eyebrow">{{ eyebrow }}</p><h1>{{ title }}</h1><p class="lead">{{ lead }}</p></div>
    <span v-if="badge" class="badge" :class="`badge-${badgeTone}`"><span class="status-dot"></span>{{ badge }}</span>
  </div>
</template>
