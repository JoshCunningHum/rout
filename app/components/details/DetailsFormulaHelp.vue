<script setup lang="ts">
import { highlight } from '~/lib/formula/highlight'
import type { FormulaHelp } from '~/lib/formula/suggest'

// What a function or operator does, with an example.
const props = defineProps<{ help: FormulaHelp }>()

// Every other part is between backticks, which makes it code.
const parts = computed(() => props.help.description.split('`'))
</script>

<template>
  <div class="space-y-1.5 text-sm">
    <p class="font-mono text-[13px]/5 wrap-break-word text-highlighted">
      {{ help.title }} <span class="text-dimmed">→ {{ help.type }}</span>
    </p>
    <p class="text-muted">
      <span
        v-for="(part, index) in parts"
        :key="index"
        :class="{ 'font-mono text-[13px] text-default': index % 2 }"
      >{{ part }}</span>
    </p>
    <p class="font-mono text-[13px]/5 wrap-break-word whitespace-pre-wrap">
      <span
        v-for="piece in highlight(help.example)"
        :key="piece.start"
        :style="{ color: `var(--code-${piece.color})` }"
      >{{ piece.text }}</span>
    </p>
  </div>
</template>
