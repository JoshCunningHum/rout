<script setup lang="ts">
import type { ChoiceOption } from '~/lib/nodes/registry'

// One of a few colors. The first one is the default, and is saved as nothing.
const props = defineProps<{ value?: string, options: ChoiceOption[] }>()
const emit = defineEmits<{ edit: [value: string | undefined] }>()

const current = computed(() => props.value ?? props.options[0]!.value)
</script>

<template>
  <div class="flex flex-wrap gap-2">
    <button
      v-for="(option, index) in options"
      :key="option.value"
      type="button"
      class="size-6 cursor-pointer rounded-full outline-offset-2 outline-(--ui-text-highlighted) focus-visible:outline-2"
      :class="{ 'outline-2': option.value === current }"
      :style="{ background: `var(--group-${option.value})` }"
      :aria-label="option.label"
      :aria-pressed="option.value === current"
      :title="option.label"
      @click="emit('edit', index ? option.value : undefined)"
    />
  </div>
</template>
