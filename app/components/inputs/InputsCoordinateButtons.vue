<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { PickSource } from '~/composables/use-screen-picker'
import type { Screenshot } from '~/lib/nodes/detection'
import type { Picked, PickGoal } from '~/lib/picker/messages'

// Picks a point or an area on the screen. Goes at the end of a field's group.
const props = defineProps<{
  kind: 'position' | 'region'
  // The area to start from.
  current?: PickGoal['current']
  // Saves the picture of the window that it's picked on.
  keepsPicture?: boolean
}>()
const emit = defineEmits<{ pick: [picked: Picked, screenshot?: Screenshot] }>()

const { windows, problem, refreshWindows, pick } = useScreenPicker()
const what = computed(() => props.kind === 'position' ? 'a point' : 'an area')

async function start(source?: PickSource) {
  const picked = await pick({ kind: props.kind, current: props.current }, source, props.keepsPicture)
  if (picked) emit('pick', picked, picked.screenshot)
}

const items = computed<DropdownMenuItem[]>(() => [
  { label: 'Wait for the capture key', icon: 'i-lucide-keyboard', kbds: ['ctrl', 'alt', 'F11'], onSelect: () => start({ source: 'key' }) },
  {
    label: 'On a screenshot of an app',
    icon: 'i-lucide-app-window',
    children: windows.value.length
      ? windows.value.map(({ id, app, title }) => ({
          label: title && title !== app ? `${app}: ${title}` : app,
          onSelect: () => start({ source: 'window', windowId: id })
        }))
      : [{ label: problem.value || 'Looking for open windows', disabled: true }]
  }
])
</script>

<template>
  <UTooltip :text="`Pick ${what} on the screen`">
    <UButton
      :icon="kind === 'position' ? 'i-lucide-crosshair' : 'i-lucide-scan'"
      size="sm"
      color="neutral"
      variant="outline"
      :aria-label="`Pick ${what} on the screen`"
      @click="start()"
    />
  </UTooltip>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end' }"
    :ui="{ content: 'max-w-72' }"
    @update:open="$event && refreshWindows()"
  >
    <UButton
      icon="i-lucide-chevron-down"
      size="sm"
      color="neutral"
      variant="outline"
      aria-label="Other ways to pick"
    />
  </UDropdownMenu>
</template>
