<script setup lang="ts">
import { measuredFrom, type Place } from '~/lib/nodes/places'

// Where a position is: a dashed line down and one across, which cross there.
defineProps<{ place: Place }>()

const SIZE = { width: 240, height: 160 }
</script>

<template>
  <div
    class="space-y-2 text-xs"
    data-position
  >
    <div
      class="relative overflow-hidden rounded-sm bg-muted"
      :style="{ width: `${SIZE.width}px`, height: `${SIZE.height}px` }"
    >
      <!-- In the middle, since the size of what it's on isn't known. -->
      <CanvasPositionLines
        v-bind="SIZE"
        :x="SIZE.width / 2"
        :y="SIZE.height / 2"
        :place="place"
      />
    </div>
    <p class="text-muted">
      From the top left of {{ measuredFrom(place.from) }}
    </p>
    <p
      v-if="place.usesVariables"
      class="text-dimmed"
    >
      With starting values. It can be somewhere else while the space runs.
    </p>
  </div>
</template>
