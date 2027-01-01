<script setup lang="ts">
// An arrow at the edge of the canvas, to something outside of it. See lib/editor/offscreen.ts.
defineProps<{ x: number, y: number, angle: number, title: string }>()
</script>

<template>
  <button
    type="button"
    class="absolute z-10 grid size-9 -translate-1/2 cursor-pointer place-items-center rounded-full bg-elevated text-(--node-flow) shadow-lg ring-2 shadow-black/50 ring-(--node-flow) hover:z-11 hover:bg-accented"
    :style="{ left: `${x}px`, top: `${y}px` }"
    :title="`Go to ${title}`"
    :aria-label="`Go to ${title}`"
    data-pointer
  >
    <UIcon
      name="i-lucide-arrow-right"
      class="size-5"
      :style="{ rotate: `${angle}deg` }"
    />
  </button>
</template>
