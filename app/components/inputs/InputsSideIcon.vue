<script setup lang="ts">
// Which side of a region a number is for, or which way `x` and `y` go. Say what it is next to it, or in a tooltip.
const props = defineProps<{ side: string }>()

// In a square from 2 to 14.
const PATHS: Record<string, string> = {
  left: 'M2 2v12',
  top: 'M2 2h12',
  right: 'M14 2v12',
  bottom: 'M2 14h12',
  x: 'M4.5 8h7M6.5 6l-2 2 2 2M9.5 6l2 2-2 2',
  y: 'M8 4.5v7M6 6.5l2-2 2 2M6 9.5l2 2 2-2'
}
const isSide = computed(() => !['x', 'y'].includes(props.side))
</script>

<template>
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="size-4 shrink-0"
    aria-hidden="true"
  >
    <rect
      x="2"
      y="2"
      width="12"
      height="12"
      rx="1"
      stroke="var(--ui-border-accented)"
      stroke-width="1.5"
    />
    <path
      :d="PATHS[side]"
      stroke="var(--group-green)"
      :stroke-width="isSide ? 2.5 : 1.5"
    />
  </svg>
</template>
