<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
defineProps<{ eyebrow: string; title: string; lead: string; badge?: string }>()
</script>

<template>
  <div class="page-heading">
    <div><p class="eyebrow">{{ eyebrow }}</p><h1>{{ title }}</h1><p class="lead">{{ lead }}</p></div>
    <span v-if="badge" class="badge badge-warn"><span class="status-dot"></span>{{ badge }}</span>
  </div>
</template>
