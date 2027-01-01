<script setup lang="ts">
import type { PlaceVariable } from '~/lib/nodes/detection'

// Which position and region variables are shown on the screenshot.
const props = defineProps<{ variables: PlaceVariable[], isRunning: boolean, hasValues: boolean }>()
const ticked = defineModel<string[]>({ required: true })

function tick(id: string, isOn: boolean) {
  const others = ticked.value.filter(other => other !== id)
  ticked.value = isOn ? [...others, id] : others
}

function aboutOf({ value, place, isStarting }: PlaceVariable) {
  if (!props.isRunning || !props.hasValues) return ''
  if (value === undefined) return 'Restart the space to see it'
  return `${isStarting ? 'Starting value ' : ''}${value}${place ? '' : ', not on this screenshot'}`
}
</script>

<template>
  <fieldset
    class="space-y-2 border-t border-default pt-4"
    data-shown-variables
  >
    <legend class="sr-only">
      Variables on the screenshot
    </legend>
    <p
      class="text-sm font-medium"
      aria-hidden="true"
    >
      Variables
    </p>
    <p
      v-if="!isRunning"
      class="text-xs text-muted"
    >
      Run the space to see its variables
    </p>
    <UCheckbox
      v-for="variable in variables"
      :key="variable.id"
      :model-value="isRunning && ticked.includes(variable.id)"
      :disabled="!isRunning"
      size="sm"
      color="neutral"
      :description="aboutOf(variable)"
      :ui="{ label: 'flex items-center gap-1.5', description: 'text-xs wrap-anywhere' }"
      @update:model-value="tick(variable.id, $event === true)"
    >
      <template #label>
        <span
          class="size-2.5 shrink-0 rounded-full"
          :style="{ backgroundColor: variable.color }"
        />
        <span class="min-w-0 truncate">{{ variable.name }}</span>
      </template>
    </UCheckbox>
  </fieldset>
</template>
