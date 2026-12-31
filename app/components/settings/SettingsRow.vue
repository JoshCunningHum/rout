<script setup lang="ts">
// One setting: what it's called on the left, and its control on the right. More goes below, full width.
defineProps<{ label: string, note?: string }>()
defineSlots<{ default: () => unknown, more?: () => unknown }>()
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-6">
      <div class="min-w-0">
        <p class="text-sm text-default">
          {{ label }}
        </p>
        <p
          v-if="note"
          class="text-[13px]/4.5 text-muted"
        >
          {{ note }}
        </p>
      </div>
      <div class="shrink-0">
        <slot />
      </div>
    </div>
    <slot name="more" />
  </div>
</template>
