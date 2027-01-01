<script setup lang="ts">
// A number next to a space. Hovering it shows what it counts.
defineProps<{ icon: string, count: number, label: string }>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <UPopover
    mode="hover"
    :open-delay="0"
    :close-delay="100"
    :content="{ side: 'bottom', align: 'start', sideOffset: 4 }"
    @update:open="$event && emit('open')"
  >
    <span
      class="flex h-5 shrink-0 items-center gap-1 text-xs text-dimmed tabular-nums hover:text-default data-[state=open]:text-default"
      :aria-label="`${label}: ${count}`"
      data-badge
    >
      <UIcon
        :name="icon"
        class="size-3"
      />
      {{ count }}
    </span>
    <template #content>
      <div
        class="max-h-80 max-w-80 min-w-40 space-y-1.5 overflow-y-auto p-2.5 text-sm/5"
        data-badge-list
      >
        <p class="text-xs text-dimmed">
          {{ label }}
        </p>
        <slot />
      </div>
    </template>
  </UPopover>
</template>
