<script setup lang="ts">
// The windows that cover the screens while picking, and the small one that waits for the capture key.
// See src-tauri/src/capture.rs.
definePageMeta({ layout: false })

const { screen, wait } = useRoute().query
</script>

<template>
  <PickerWait v-if="wait" />
  <PickerScreen
    v-else
    :screen="Number(screen ?? 0)"
  />
</template>
