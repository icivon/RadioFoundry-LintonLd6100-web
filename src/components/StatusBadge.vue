<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'ok' | 'warn' | 'info' | 'soft' }>(), { tone: 'soft' })
</script>

<template><span class="badge" :class="`badge-${tone}`"><span v-if="tone !== 'soft'" class="status-dot"></span>
        <slot />
    </span></template>
