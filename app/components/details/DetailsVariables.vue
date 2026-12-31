<script setup lang="ts">
import type { DetailsEdit, DetailsState } from '~/lib/details'

// The variables of the space.
const props = defineProps<{ state: DetailsState }>()
const emit = defineEmits<{ edit: [edit: DetailsEdit] }>()

provideDetails(() => props.state, edit => emit('edit', edit))
</script>

<template>
  <section class="space-y-2">
    <h3 class="text-[13px]/4.5 font-medium text-default">
      Variables
    </h3>
    <DetailsVariable
      v-for="variable in state.variables"
      :key="variable.id"
      :variable="variable"
    />
    <UButton
      label="Add a variable"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="emit('edit', { type: 'addVariable' })"
    />
  </section>
</template>
