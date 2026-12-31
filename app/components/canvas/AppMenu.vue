<script setup lang="ts">
// Which open app to record in. Opens in place of the add menu.
defineProps<{
  x: number
  y: number
  bounds: { width: number, height: number }
}>()
const emit = defineEmits<{ pick: [app: string], close: [] }>()

const { apps, loading, problem, refresh } = useRunningApps()
void refresh()

const groups = computed(() => {
  const found = apps.value.filter(({ name }) => name.toLowerCase() !== 'rout')
  // Without a title, as on macOS, the name says which one.
  const byText = new Map(found.map(app => [app.title || app.name, app]))
  return [{
    id: 'apps',
    items: [...byText].map(([text, { name }]) => ({
      label: text,
      suffix: text === name ? undefined : name,
      icon: 'i-lucide-app-window',
      onSelect: () => emit('pick', text)
    }))
  }]
})
</script>

<template>
  <CanvasMenu
    :x="x"
    :y="y"
    :bounds="bounds"
    :groups="groups"
    placeholder="Switch to and record"
    :empty="loading ? 'Looking for open apps' : problem || 'No open apps found'"
    @close="emit('close')"
  />
</template>
