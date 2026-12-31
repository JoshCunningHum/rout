<script setup lang="ts">
import { draft, formulaText } from '~/lib/nodes/values'
import type { FormulaRule } from '~/lib/nodes/validation'
import type { Value } from '~/types/space'

// A list of formulas, such as the arguments of a program.
const props = defineProps<{ label: string, help?: string, value: Value[], rule: FormulaRule, placeholder?: string }>()
const emit = defineEmits<{ edit: [value: Value[], typing: boolean] }>()

function moveUp(index: number) {
  const items = [...props.value]
  items.splice(index - 1, 0, ...items.splice(index, 1))
  emit('edit', items, false)
}
</script>

<template>
  <section class="space-y-2">
    <h3 class="text-[13px]/4.5 font-medium text-default">
      {{ label }}
    </h3>
    <div
      v-for="(item, index) in value"
      :key="index"
      class="flex items-start gap-0.5"
    >
      <DetailsFormula
        :value="formulaText(item)"
        :rule="rule"
        :placeholder="placeholder"
        :aria-label="`${label}, ${index + 1}`"
        @edit="emit('edit', value.with(index, draft($event)), true)"
      />
      <UButton
        icon="i-lucide-arrow-up"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Move up"
        :disabled="index === 0"
        @click="moveUp(index)"
      />
      <UButton
        icon="i-lucide-x"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Remove"
        @click="emit('edit', value.toSpliced(index, 1), false)"
      />
    </div>
    <UButton
      label="Add"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="emit('edit', [...value, draft()], false)"
    />
    <p
      v-if="help"
      class="text-[13px]/4.5 text-muted"
    >
      {{ help }}
    </p>
  </section>
</template>
