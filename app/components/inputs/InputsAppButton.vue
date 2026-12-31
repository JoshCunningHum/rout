<script setup lang="ts">
import type { RunningApp } from '~/composables/use-running-apps'

// Picks one of the apps that are open right now.
const emit = defineEmits<{ pick: [app: RunningApp] }>()

const open = ref(false)
const { apps, loading, problem, refresh } = useRunningApps()

watch(open, (isOpen) => {
  if (isOpen) void refresh()
})

const groups = computed(() => [{
  id: 'apps',
  items: apps.value.filter(app => app.path).map(app => ({
    label: app.name,
    suffix: app.title,
    onSelect: () => {
      open.value = false
      emit('pick', app)
    }
  }))
}])
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'end' }"
  >
    <UButton
      icon="i-lucide-app-window"
      size="sm"
      color="neutral"
      variant="outline"
      aria-label="Pick an open app"
      title="Pick an open app"
    />
    <template #content>
      <UCommandPalette
        :groups="groups"
        :loading="loading"
        :fuse="{ resultLimit: 100 }"
        placeholder="Open apps"
        size="sm"
        class="max-h-72 w-72"
      >
        <template #empty>
          {{ loading ? 'Looking for open apps' : problem || 'No open app matches' }}
        </template>
      </UCommandPalette>
    </template>
  </UPopover>
</template>
