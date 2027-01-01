<script setup lang="ts">
import { getPath } from '~/lib/editor/paths'
import { picturesOf } from '~/lib/nodes/pictures'
import { placeOf } from '~/lib/nodes/places'
import type { SummaryPart } from '~/lib/nodes/registry'
import { formulaText } from '~/lib/nodes/values'
import type { CanvasNode, PositionPictures, Value } from '~/types/space'

// The line under a title, with an icon for each position. Hovering that shows where it is. What is written as numbers
// only has the icon, and a formula keeps its text. The icon is yellow when there is a picture of the app.
const props = defineProps<{ node: CanvasNode, parts: SummaryPart[] }>()
const canvas = useCanvas()

const shown = computed(() => {
  const readable = canvas.readableIn(props.node.id)
  return props.parts.map(({ text, path }) => {
    const place = path && placeOf(formulaText(getPath(props.node, path) as Value | undefined), readable)
    // The picture is of one window, so other places aren't on it.
    const pictureId = place && !place.from ? picturesOf(props.node)[path as keyof PositionPictures] : undefined
    return { text: place && place.isFixed ? '' : text, isFormula: !!path, place: place || undefined, screenshot: canvas.screenshotOf(pictureId ?? '') }
  })
})
</script>

<template>
  <span class="flex min-w-0 items-center gap-[1ch]">
    <template
      v-for="({ text, isFormula, place, screenshot }, index) in shown"
      :key="index"
    >
      <span
        v-if="text"
        class="bg-(--node-bg)"
        :class="text.length > 4 ? 'min-w-[3ch] truncate' : 'shrink-0'"
        :title="isFormula ? text : undefined"
      >{{ text }}</span>
      <UTooltip
        v-if="place"
        :delay-duration="0"
        :content="{ side: 'top' }"
        :ui="{ content: 'h-auto max-w-none p-2.5' }"
      >
        <span
          class="grid size-5 shrink-0 place-items-center bg-(--node-bg)"
          :class="screenshot ? 'text-(--node-trigger)' : 'text-(--node-color)'"
          role="img"
          :aria-label="`${place.x}, ${place.y}`"
          data-place
        >
          <UIcon
            name="i-lucide-crosshair"
            class="size-3.5"
          />
        </span>
        <template #content>
          <CanvasPosition
            :place="place"
            :screenshot="screenshot"
          />
        </template>
      </UTooltip>
    </template>
  </span>
</template>
