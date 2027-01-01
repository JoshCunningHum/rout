<script setup lang="ts">
import type { Screenshot } from '~/lib/nodes/detection'
import { measuredFrom, type Place } from '~/lib/nodes/places'

// Where a position is: a dashed line down and one across, which cross there. On the app it was picked on, if there is a
// picture of that.
const props = defineProps<{ place: Place, screenshot?: Screenshot }>()

const SMALL = { width: 240, height: 160 }
const LARGE = { width: 640, height: 420 }

const { picture, failure } = useScreenshotPicture(() => props.screenshot?.id)
const url = useObjectUrl(picture)

const { width: windowWidth, height: windowHeight } = useWindowSize()
const view = computed(() => {
  // In the middle, since the size of what it's on isn't known.
  if (!props.screenshot) return { ...SMALL, x: SMALL.width / 2, y: SMALL.height / 2 }
  const { width, height } = props.screenshot.shot
  const scale = Math.min(1, Math.min(LARGE.width, windowWidth.value - 80) / width, Math.min(LARGE.height, windowHeight.value - 160) / height)
  // The middle of the pixel.
  return { width: width * scale, height: height * scale, x: (props.place.x + 0.5) * scale, y: (props.place.y + 0.5) * scale }
})
const isOutside = computed(() => view.value.x < 0 || view.value.y < 0 || view.value.x > view.value.width || view.value.y > view.value.height)
</script>

<template>
  <div
    class="w-min space-y-2 text-xs"
    data-position
  >
    <div
      class="relative overflow-hidden rounded-sm bg-muted"
      :style="{ width: `${view.width}px`, height: `${view.height}px` }"
    >
      <img
        v-if="url"
        :src="url"
        alt=""
        class="size-full"
      >
      <CanvasPositionLines
        v-if="!isOutside"
        v-bind="view"
        :place="place"
      />
    </div>
    <p class="text-muted">
      {{ isOutside ? `${place.x}, ${place.y} is outside of this picture, from` : 'From' }} the top left of {{ measuredFrom(place.from) }}
    </p>
    <p
      v-if="failure"
      class="text-warning"
    >
      The picture didn't load. {{ failure }}
    </p>
    <p
      v-if="place.usesVariables"
      class="text-dimmed"
    >
      With starting values. It can be somewhere else while the space runs.
    </p>
  </div>
</template>
