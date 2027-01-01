<script setup lang="ts">
// The settings for every space.
const open = defineModel<boolean>('open', { required: true })
const settings = useAppSettings()

const sections = [
  { id: 'canvas', label: 'Canvas', icon: 'i-lucide-magnet', keywords: 'snapping snap grid line up align nodes drag move' }
]
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    title="Settings"
    :sections="sections"
  >
    <template #canvas>
      <SettingsRow
        label="Snap to the grid"
        note="Dragged nodes move in steps of 10 px."
      >
        <USwitch
          v-model="settings.snapToGrid"
          aria-label="Snap to the grid"
        />
      </SettingsRow>
      <SettingsRow
        label="Line up with other nodes"
        note="Dragged nodes snap to the edges and centers of others. This comes before the grid."
      >
        <USwitch
          v-model="settings.lineUp"
          aria-label="Line up with other nodes"
        />
      </SettingsRow>
    </template>
  </SettingsDialog>
</template>
