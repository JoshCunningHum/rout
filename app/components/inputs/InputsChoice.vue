<script setup lang="ts">
import type { ChoiceOption } from '~/lib/nodes/registry'

// A few choices side by side, so changing one takes a single click.
defineProps<{
  value: string | string[]
  options: ChoiceOption[]
  // Any number of them can be on.
  multiple?: boolean
}>()
const emit = defineEmits<{ edit: [value: string | string[]] }>()

function onUpdate(value: unknown) {
  // Clicking the one that is on turns it off, which only makes sense for several.
  if (value) emit('edit', value as string | string[])
}
</script>

<template>
  <UToggleGroup
    :type="multiple ? 'multiple' : 'single'"
    :model-value="value"
    :items="options.map(({ value, label }) => ({ value, label }))"
    attached
    variant="outline"
    active-variant="subtle"
    size="sm"
    class="flex w-full"
    :ui="{ item: 'min-w-0 flex-1 justify-center p-0 text-sm/4' }"
    @update:model-value="onUpdate"
  >
    <template #default="{ index }">
      <UTooltip
        :text="options[index]!.label"
        :disabled="!options[index]!.icon && !options[index]!.short"
      >
        <span class="flex h-7 w-full items-center justify-center px-1">
          <template v-if="options[index]!.icon || options[index]!.short">
            <UIcon
              v-if="options[index]!.icon"
              :name="options[index]!.icon!"
              class="size-4"
            />
            <span
              v-else
              aria-hidden="true"
            >{{ options[index]!.short }}</span>
            <span class="sr-only">{{ options[index]!.label }}</span>
          </template>
          <span
            v-else
            class="truncate"
          >{{ options[index]!.label }}</span>
        </span>
      </UTooltip>
    </template>
  </UToggleGroup>
</template>
