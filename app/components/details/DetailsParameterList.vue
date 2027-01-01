<script setup lang="ts">
import { literalText, typeLabel } from '~/lib/nodes/variables'
import type { Variable } from '~/types/space'

// What a function accepts, to read.
defineProps<{ parameters: readonly Variable[] }>()
</script>

<template>
  <ul class="grid grid-cols-[auto_auto_1fr] gap-x-3 gap-y-1 text-[13px]/4.5">
    <li
      v-for="{ id, name, type, initial, values } in parameters"
      :key="id"
      class="col-span-full grid grid-cols-subgrid items-baseline"
    >
      <span
        class="font-mono"
        :style="{ color: `var(--type-${type})` }"
      >${{ name }}</span>
      <span class="text-muted">{{ typeLabel({ type, values }) }}</span>
      <span
        class="min-w-0 truncate text-end font-mono text-dimmed"
        :title="`Starts as ${literalText(initial, type)}`"
      >{{ literalText(initial, type) }}</span>
    </li>
  </ul>
</template>
