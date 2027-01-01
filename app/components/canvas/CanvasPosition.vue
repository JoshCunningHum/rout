<script setup lang="ts">
import type { Screenshot } from '~/lib/nodes/detection'
import { measuredFrom, type Place } from '~/lib/nodes/places'
import { clamp } from '~/lib/picker/geometry'

// Where a position is: a dashed line down and one across, which cross there. On the app it was picked on, if there is a
// picture of that, and otherwise on a box with the shape of this screen.
const props = defineProps<{ place: Place, screenshot?: Screenshot }>()

// It can be measured from something else by now, which isn't known on the picture.
const screenshot = computed(() => (props.screenshot?.shot.corner?.from ?? '') === props.place.from ? props.screenshot : undefined)
const corner = computed(() => screenshot.value?.shot.corner ?? { x: 0, y: 0 })

const SMALL = { width: 320, height: 220 }
const LARGE = { width: 640, height: 420 }

const { picture, failure } = useScreenshotPicture(() => screenshot.value?.id)
const url = useObjectUrl(picture)

const { width: windowWidth, height: windowHeight } = useWindowSize()
// In real pixels, like positions. The size of a window isn't known without a picture, so it counts as filling the screen.
const size = computed(() => screenshot.value?.shot ?? {
  width: Math.round(window.screen.width * window.devicePixelRatio),
  height: Math.round(window.screen.height * window.devicePixelRatio)
})
const view = computed(() => {
  const { width, height } = size.value
  const most = screenshot.value ? LARGE : SMALL
  const scale = Math.min(1, Math.min(most.width, windowWidth.value - 80) / width, Math.min(most.height, windowHeight.value - 160) / height)
  // The middle of the pixel.
  return { width: width * scale, height: height * scale, x: (props.place.x - corner.value.x + 0.5) * scale, y: (props.place.y - corner.value.y + 0.5) * scale }
})
const isOutside = computed(() => view.value.x < 0 || view.value.y < 0 || view.value.x > view.value.width || view.value.y > view.value.height)
// Without a picture, something outside is at the edge it's closest to.
const lines = computed(() => ({
  ...view.value,
  x: clamp(view.value.x, 0, view.value.width),
  y: clamp(view.value.y, 0, view.value.height)
}))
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
        v-if="!screenshot || !isOutside"
        v-bind="lines"
        :place="place"
      />
    </div>
    <p class="text-muted">
      {{ isOutside ? `${place.x}, ${place.y} is outside of this ${screenshot ? 'picture' : 'screen'}, from` : 'From' }} the top left of {{ measuredFrom(place.from) }}
    </p>
    <p
      v-if="!screenshot"
      class="text-dimmed"
    >
      {{ place.from ? 'Drawn on the size of your screen' : 'Drawn as if the window fills your screen' }}, {{ size.width }} × {{ size.height }}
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
