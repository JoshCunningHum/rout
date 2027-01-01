<script setup lang="ts">
import { literalText, VALUE_TYPES } from '~/lib/nodes/variables'
import type { Variable } from '~/types/space'

// What a function accepts, to read.
defineProps<{ parameters: readonly Variable[] }>()

const typeLabel = (type: Variable['type']) => VALUE_TYPES.find(({ value }) => value === type)!.label
</script>

<template>
  <ul class="grid grid-cols-[auto_auto_1fr] gap-x-3 gap-y-1 text-[13px]/4.5">
    <li
      v-for="{ id, name, type, initial } in parameters"
      :key="id"
      class="col-span-full grid grid-cols-subgrid items-baseline"
    >
      <DetailsFormulaText
        :text="`$${name}`"
      />
      <span class="text-muted">{{ typeLabel(type) }}</span>
      <span
        class="min-w-0 truncate text-end font-mono text-dimmed"
        :title="`Starts as ${literalText(initial, type)}`"
      >{{ literalText(initial, type) }}</span>
    </li>
  </ul>
</template>
