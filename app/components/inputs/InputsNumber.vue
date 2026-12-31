<script setup lang="ts">
// A number with − and + at the sides.
defineProps<{
  // Undefined shows an empty field.
  value?: number
  min?: number
  max?: number
  step?: number
  placeholder?: string
}>()
const emit = defineEmits<{ edit: [value: number | undefined], done: [] }>()
</script>

<template>
  <UInputNumber
    :model-value="value ?? null"
    :min="min"
    :max="max"
    :step="step ?? 1"
    :step-snapping="false"
    :format-options="{ useGrouping: false, maximumFractionDigits: 6 }"
    :placeholder="placeholder"
    disable-wheel-change
    size="sm"
    class="w-full"
    @update:model-value="emit('edit', $event ?? undefined)"
    @blur="emit('done')"
  />
</template>
