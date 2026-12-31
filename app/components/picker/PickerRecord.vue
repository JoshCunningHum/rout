<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'

// Shows for as long as something is recorded. See src-tauri/src/recording.rs.
const start = Date.now()
const now = ref(start)
useIntervalFn(() => now.value = Date.now(), 250)

const time = computed(() => {
  const seconds = Math.max(0, Math.floor((now.value - start) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
})

// On the press, not the release: pressing also brings rout forward, and a window manager can move this bar
// away before the button is let go. The click is for what presses buttons without a pointer.
let isFinished = false
function finish(result: 'stop' | null) {
  if (isFinished) return
  isFinished = true
  void invoke('finish_pick', { result })
}
</script>

<template>
  <div class="flex h-dvh items-center gap-2 bg-elevated ps-4 pe-1.5 text-sm">
    <span
      class="size-2 animate-pulse rounded-full bg-error"
      aria-hidden="true"
    />
    <span class="flex-1 tabular-nums">{{ time }}</span>
    <UButton
      size="sm"
      color="neutral"
      variant="ghost"
      @pointerdown="finish('stop')"
      @click="finish('stop')"
    >
      Stop
      <UKbd value="F9" />
    </UButton>
    <UButton
      icon="i-lucide-x"
      size="sm"
      color="neutral"
      variant="ghost"
      aria-label="Discard"
      title="Discard"
      @pointerdown="finish(null)"
      @click="finish(null)"
    />
  </div>
</template>
