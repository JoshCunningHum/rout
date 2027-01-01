<script setup lang="ts">
import { Handle, Position, useVueFlow } from '@xyflow/vue'
import { pointsOf, pointTops } from '~/lib/editor/functions'
import type { FunctionNode, FunctionPoint } from '~/types/space'

// The points on the border of a function: a dot for the wires outside, one for the wires inside, and the
// name above them, out of the way of the wires. Dragging the name moves the point.
const props = defineProps<{ id: string, node: FunctionNode, height: number }>()
const canvas = useCanvas()
const { viewport, updateNodeInternals } = useVueFlow()

// The middle of the inner dot is this far from the border.
const INNER = 14
const DOT = 10

const tops = computed(() => pointTops(props.node, props.height))
const points = computed(() => (['in', 'out'] as const).flatMap(direction => pointsOf(props.node, direction).map((point) => {
  const isInput = direction === 'in'
  const top = `${tops.value.get(point.id)}px`
  const inset = `${INNER - DOT / 2 - DOT / 2}px`
  return {
    point,
    top,
    isInput,
    outer: { type: isInput ? 'target' : 'source', position: isInput ? Position.Left : Position.Right, style: { top } },
    inner: {
      type: isInput ? 'source' : 'target',
      position: isInput ? Position.Right : Position.Left,
      style: isInput ? { top, left: inset, right: 'auto' } : { top, right: inset, left: 'auto' }
    }
  } as const
})))

// Vue Flow remembers where the points are, and only looks again when the box changes size.
watch(() => points.value.map(({ point, top }) => point.id + top).join(), () => updateNodeInternals([props.id]), { flush: 'post' })

// Moving

let moving: { id: string, y: number, top: number, moved: boolean } | null = null

function onPress(event: PointerEvent, point: FunctionPoint) {
  if (event.button !== 0 || editing.value) return;
  (event.currentTarget as Element).setPointerCapture(event.pointerId)
  moving = { id: point.id, y: event.clientY, top: tops.value.get(point.id)!, moved: false }
}

function onMove(event: PointerEvent) {
  if (!moving) return
  const by = event.clientY - moving.y
  // A click often moves the mouse a little.
  if (!moving.moved && Math.abs(by) < 3) return
  moving.moved = true
  const top = canvas.levelPoint(props.node.id, moving.id, moving.top + by / viewport.value.zoom)
  // Fine enough to end up on the same pixel as the point it's level with.
  const offset = Math.round(Math.max(0, Math.min(100, top / props.height * 100)) * 1000) / 1000
  canvas.editPoint(props.node.id, moving.id, { offset }, true)
}

function onRelease() {
  if (moving?.moved) canvas.seal()
  moving = null
}

// Renaming

const editing = shallowRef<string | null>(null)

function finish(point: FunctionPoint, text: string | null) {
  editing.value = null
  const label = text?.trim()
  if (label && label !== point.label) canvas.editPoint(props.node.id, point.id, { label })
}
</script>

<template>
  <template
    v-for="{ point, top, isInput, outer, inner } in points"
    :key="point.id"
  >
    <Handle
      :id="point.id"
      :type="outer.type"
      :position="outer.position"
      :style="outer.style"
    />
    <Handle
      :id="point.id"
      :type="inner.type"
      :position="inner.position"
      :style="inner.style"
    />
    <div
      class="nodrag absolute -mt-1 flex h-5 w-18 -translate-y-full items-center text-xs/5 text-muted"
      :class="isInput ? 'left-2' : 'right-2 justify-end'"
      :style="{ top, cursor: editing === point.id ? 'text' : 'ns-resize' }"
      :data-point="point.label"
      :title="point.label"
      @pointerdown="onPress($event, point)"
      @pointermove="onMove"
      @pointerup="onRelease"
      @pointercancel="onRelease"
      @dblclick.stop="editing = point.id"
    >
      <InlineEdit
        v-if="editing === point.id"
        :value="point.label"
        class="text-xs/5 text-highlighted"
        @done="finish(point, $event)"
      />
      <CanvasMatchedText
        v-else
        class="truncate"
        :text="point.label"
        :ranges="canvas.foundIn(node.id, `point.${point.id}`)"
      />
    </div>
  </template>
</template>
