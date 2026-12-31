<script setup lang="ts">
// Goes to the last used space, or creates the first one.
const { library, refresh, change } = useLibrary()
const lastSpace = useLocalStorage('rout:last-space', '')
const failure = ref<string | null>(null)

async function openSpace() {
  try {
    await refresh()
    const { spaces } = library.value
    const space = spaces.find(({ id }) => id === lastSpace.value)
      ?? spaces[0]
      ?? await change(store => store.createSpace('My first space', null))
    if (space) await navigateTo(`/spaces/${space.id}`, { replace: true })
  } catch (error) {
    failure.value = error instanceof Error ? error.message : String(error)
  }
}

onMounted(openSpace)
</script>

<template>
  <div class="min-w-0 flex-1">
    <UEmpty
      v-if="failure"
      icon="i-lucide-triangle-alert"
      title="Your spaces didn't open"
      :description="failure"
      class="h-full"
    />
  </div>
</template>
