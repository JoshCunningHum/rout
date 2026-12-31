<script setup lang="ts">
import { highlight } from '~/lib/formula/highlight'

// A formula in the colors of its field, only to read.
defineProps<{ text: string }>()
</script>

<template>
  <span class="font-mono whitespace-pre-wrap"><span
    v-for="piece in highlight(text)"
    :key="piece.start"
    :style="{ color: `var(--code-${piece.color})` }"
  >{{ piece.text }}</span></span>
</template>
