<script setup lang="ts">
import { isTauri } from '@tauri-apps/api/core'

const toast = useToast()
const { error: dbError } = useDb()

// Used here so it outlives the space page: the windows stay open while switching spaces.
useDetailsWindows()
// The same for what runs.
useRunning()

// In a browser there is never a database, so only the app says something.
onMounted(() => {
  if (isTauri() && dbError.value) {
    toast.add({
      title: 'The database didn\'t open',
      description: `Spaces are kept in browser storage for now. ${dbError.value}`,
      color: 'error',
      duration: 0
    })
  }
})
</script>

<template>
  <UDashboardGroup
    storage="local"
    storage-key="rout"
    unit="px"
  >
    <Sidebar />
    <slot />
  </UDashboardGroup>
</template>
