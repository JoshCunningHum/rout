<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
</script>

<template>
  <div class="flex h-dvh items-center justify-between gap-3 bg-elevated ps-4 pe-2 text-sm">
    <span class="flex items-center gap-1.5">
      Press
      <UKbd value="Ctrl" />
      <UKbd value="Alt" />
      <UKbd value="F11" />
      to capture
    </span>
    <UButton
      label="Cancel"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="invoke('finish_pick', { result: null })"
    />
  </div>
</template>
