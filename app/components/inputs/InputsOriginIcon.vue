<script setup lang="ts">
import { measuredFrom } from '~/lib/nodes/places'

// What a position or region is measured from, as an icon that says it when hovered.
const props = defineProps<{
  // Empty for the focused window, `desktop`, or the name of a screen.
  from: string
}>()

const text = computed(() => `Measured from ${measuredFrom(props.from)}`)
const icon = computed(() => !props.from ? 'i-lucide-app-window' : props.from === 'desktop' ? 'i-lucide-wallpaper' : 'i-lucide-monitor')
</script>

<template>
  <UTooltip
    :text="text"
    :delay-duration="0"
  >
    <span
      class="flex shrink-0"
      role="img"
      :aria-label="text"
    >
      <UIcon
        :name="icon"
        class="size-4 text-muted"
      />
    </span>
  </UTooltip>
</template>
