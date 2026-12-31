<script setup lang="ts">
// The windows that cover the screens while picking, and the small ones that wait for the capture key or show
// that something is recorded. See src-tauri/src/capture.rs and recording.rs.
definePageMeta({ layout: false })

const { screen, wait, record } = useRoute().query
</script>

<template>
  <PickerWait v-if="wait" />
  <PickerRecord v-else-if="record" />
  <PickerScreen
    v-else
    :screen="Number(screen ?? 0)"
  />
</template>
