<script setup lang="ts">
import type { OutlineWay } from '~/lib/analyzer/outline'

// Where a line of the program goes on.
defineProps<{ ways: OutlineWay[] }>()
</script>

<template>
  <span
    v-if="ways.length"
    class="block text-sm text-muted"
  >
    <span
      v-for="(way, index) in ways"
      :key="index"
      class="flex items-baseline gap-2"
    >
      <DetailsFormulaText
        v-if="way.isFormula"
        :text="way.label"
        class="min-w-0 wrap-anywhere"
      />
      <span
        v-else-if="way.label"
        class="min-w-0 font-mono wrap-anywhere"
      >{{ way.label }}</span>
      <!-- Ending isn't a jump. -->
      <span
        class="shrink-0 tabular-nums"
        :class="way.to === 'end' ? 'text-dimmed' : 'text-warning'"
      >→ {{ way.to }}</span>
    </span>
  </span>
</template>
