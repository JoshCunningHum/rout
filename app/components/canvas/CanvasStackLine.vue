<script setup lang="ts">
// Inside a stacked node with several points on one side: a dashed line between the point that is used and the edge of the
// node, where the other node is. `top` is how far down that point is, in px. Its end can be dragged to another point.
const props = defineProps<{ end: 'source' | 'target', edgeId: string, label?: string, top: number }>()
const canvas = useCanvas()

const isMoving = computed(() => canvas.movingLine.value === props.edgeId)
</script>

<template>
  <div
    class="group/line pointer-events-none absolute flex gap-1.5 text-xs/5 text-(--xy-edge-stroke) has-[i:hover]:text-muted [&:is(.success,.failure)]:text-(--tone) [&:is(.success,.failure)]:has-[i:hover]:text-(--tone-hover)"
    :class="[canvas.toneOf(edgeId), end === 'source' ? 'right-3 left-1/2 bottom-0' : 'right-1/2 left-3 top-0 flex-row-reverse', { 'opacity-30': isMoving }]"
    :style="end === 'source' ? { top: `${top}px` } : { height: `${top}px` }"
    :data-stack-line="end"
  >
    <div
      class="relative min-w-2 flex-1 border-dashed border-current"
      :class="end === 'source' ? 'rounded-tl-lg border-t-[1.5px] border-l-[1.5px]' : 'rounded-br-lg border-r-[1.5px] border-b-[1.5px]'"
    >
      <!-- Wider than the line, for the mouse. -->
      <i
        v-for="place in end === 'source' ? ['-top-2 -left-2 right-0 h-4', '-left-2 top-0 bottom-0 w-4'] : ['-bottom-2 -right-2 left-0 h-4', '-right-2 top-0 bottom-0 w-4']"
        :key="place"
        class="nodrag pointer-events-auto absolute"
        style="cursor: pointer"
        :class="place"
        @pointerdown.stop="canvas.moveLine($event, edgeId, end)"
      />
    </div>
    <!-- Takes the room of the label, so the line ends next to it. -->
    <span class="invisible h-0 shrink truncate">{{ label }}</span>
  </div>
</template>
