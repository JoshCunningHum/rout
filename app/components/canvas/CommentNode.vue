<script setup lang="ts">
import { NodeResizer, type NodeProps } from '@xyflow/vue'
import type { FlowNode } from '~/composables/use-canvas'

// A note on the canvas. It has no points and never reaches the script.
const props = defineProps<NodeProps<FlowNode>>()
const canvas = useCanvas()

const node = computed(() => props.data.node)
const text = computed(() => node.value.kind === 'comment' ? node.value.text : '')
const side = computed(() => props.dragging ? null : canvas.actionsSide(node.value.id))
const editing = computed(() => canvas.editingId.value === node.value.id)
</script>

<template>
  <div
    class="size-full overflow-hidden rounded-lg border border-dashed bg-muted/80 p-3 text-sm text-muted"
    :class="[
      selected ? 'border-primary' : 'border-accented',
      { 'glowing': canvas.glows(node.id), 'opacity-35': !canvas.isOn(node.id), 'rounded-br-none': side === 'right', 'rounded-bl-none': side === 'left' }
    ]"
  >
    <InlineEdit
      v-if="editing"
      :value="text"
      placeholder="Write a note"
      multiline
      class="size-full"
      @done="canvas.finishEdit(node.id, $event)"
    />
    <p
      v-else
      class="whitespace-pre-wrap wrap-break-word"
      :class="{ 'text-dimmed': !text }"
    >
      <CanvasMatchedText
        :text="text || 'Double-click to write a note'"
        :ranges="canvas.foundIn(node.id, 'summary')"
      />
    </p>
  </div>
  <CanvasNodeActions
    v-if="side"
    :id="id"
    :side="side"
  />
  <NodeResizer
    :is-visible="selected && !editing"
    :min-width="100"
    :min-height="40"
    @resize-end="canvas.resizeComment(node.id, $event.params)"
  />
</template>
