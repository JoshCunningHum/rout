<script setup lang="ts">
import type { LogDetails } from '~/lib/log-details'

// A part of the screen, with what was found or where the mouse was. In its real size, or so that it fits in `most`.
const props = defineProps<{ picture: NonNullable<LogDetails['picture']>, most?: { width: number, height: number } }>()

const MAX_SCALE = 3

const marks = computed(() => props.picture.marks)
const scale = computed(() => props.most
  ? Math.min(props.most.width / marks.value.width, props.most.height / marks.value.height, MAX_SCALE)
  : 1)
const color = computed(() => marks.value.closest === undefined ? 'var(--ui-success)' : 'var(--ui-warning)')
</script>

<template>
  <div
    class="relative shrink-0 overflow-hidden"
    :style="{ width: `${marks.width * scale}px`, height: `${marks.height * scale}px` }"
    data-log-picture
  >
    <img
      :src="picture.url"
      alt=""
      draggable="false"
      class="size-full max-w-none"
      :class="{ '[image-rendering:pixelated]': scale > 2 }"
    >
    <svg
      class="absolute inset-0 size-full"
      :viewBox="`0 0 ${marks.width * scale} ${marks.height * scale}`"
      fill="none"
      aria-hidden="true"
    >
      <!-- A dark line below each, so they show on everything. -->
      <g
        v-for="isBelow in [true, false]"
        :key="String(isBelow)"
        :stroke="isBelow ? 'rgb(0 0 0 / 0.7)' : color"
        :stroke-width="isBelow ? 4 : 2"
      >
        <rect
          v-if="marks.found"
          :x="marks.found[0] * scale"
          :y="marks.found[1] * scale"
          :width="marks.found[2] * scale"
          :height="marks.found[3] * scale"
          :stroke-dasharray="marks.closest === undefined ? undefined : '5 4'"
          data-mark="found"
        />
        <template v-if="marks.at">
          <line
            v-if="marks.from"
            :x1="marks.from[0] * scale"
            :y1="marks.from[1] * scale"
            :x2="marks.at[0] * scale"
            :y2="marks.at[1] * scale"
            stroke-dasharray="5 4"
            data-mark="from"
          />
          <circle
            :cx="marks.at[0] * scale"
            :cy="marks.at[1] * scale"
            r="9"
            data-mark="at"
          />
          <circle
            :cx="marks.at[0] * scale"
            :cy="marks.at[1] * scale"
            r="1"
          />
        </template>
      </g>
    </svg>
  </div>
</template>
