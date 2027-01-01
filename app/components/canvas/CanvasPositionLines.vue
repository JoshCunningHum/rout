<script setup lang="ts">
import type { Place } from '~/lib/nodes/places'

// The lines at `x` and `y` of a box of this size, with the numbers of the place at their ends.
const props = defineProps<{ width: number, height: number, x: number, y: number, place: Place }>()

// The numbers go to the other side of a line that is too close to the edge.
const ROOM = 64
const isRight = computed(() => props.x > props.width - ROOM)
const isLow = computed(() => props.y > props.height - 24)
</script>

<template>
  <svg
    class="absolute inset-0 size-full"
    :viewBox="`0 0 ${width} ${height}`"
    fill="none"
    aria-hidden="true"
  >
    <!-- A dark line below each, so they show on everything. -->
    <g
      v-for="isBelow in [true, false]"
      :key="String(isBelow)"
      :stroke="isBelow ? 'rgb(0 0 0 / 0.7)' : 'var(--node-trigger)'"
      :stroke-width="isBelow ? 3.5 : 1.5"
    >
      <path
        :d="`M${x} 0V${height}M0 ${y}H${width}`"
        stroke-dasharray="5 4"
      />
      <circle
        :cx="x"
        :cy="y"
        r="4"
        :fill="isBelow ? undefined : 'var(--node-trigger)'"
      />
    </g>
  </svg>
  <span
    class="absolute top-1 whitespace-nowrap rounded-sm bg-default/85 px-1 font-mono text-[11px] text-default"
    :class="{ '-translate-x-full': isRight }"
    :style="{ left: `${x + (isRight ? -6 : 6)}px` }"
  >x {{ place.x }}</span>
  <span
    class="absolute left-1 whitespace-nowrap rounded-sm bg-default/85 px-1 font-mono text-[11px] text-default"
    :class="{ '-translate-y-full': isLow }"
    :style="{ top: `${y + (isLow ? -5 : 5)}px` }"
  >y {{ place.y }}</span>
</template>
