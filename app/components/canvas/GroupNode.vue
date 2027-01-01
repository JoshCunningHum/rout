<script setup lang="ts">
import { NodeResizer, type NodeProps } from '@xyflow/vue'
import type { FlowNode } from '~/composables/use-canvas'
import { isBox } from '~/lib/editor/groups'
import { definitionOf, nodeTitle } from '~/lib/nodes/registry'

// The box of a group or a function. Its nodes aren't part of it: they only lie on top. SpaceCanvas gives it its size.
const props = defineProps<NodeProps<FlowNode>>()
const canvas = useCanvas()

const node = computed(() => props.data.node)
const color = computed(() => isBox(node.value) && node.value.color ? `var(--group-${node.value.color})` : 'var(--group-gray)')
const isTarget = computed(() => canvas.joiningId.value === node.value.id)
const side = computed(() => props.dragging ? null : canvas.actionsSide(node.value.id))
const editing = computed(() => canvas.editingId.value === node.value.id)
const smallest = computed(() => canvas.smallestGroup(node.value.id))
</script>

<template>
  <div
    class="size-full rounded-xl border"
    :class="[
      isTarget
        ? 'border-(--group-color) bg-(--group-color)/16'
        : ['bg-(--group-color)/6', selected ? 'border-(--group-color)/90' : 'border-(--group-color)/45'],
      { 'rounded-br-none': side === 'right', 'rounded-bl-none': side === 'left' }
    ]"
    :style="{ '--group-color': color }"
    :data-joining="isTarget || undefined"
  >
    <div
      class="flex h-9 items-center gap-2 px-4 pt-1.5 text-sm font-medium text-(--group-color)"
      :class="{ 'opacity-35': !canvas.isOn(node.id) }"
    >
      <UIcon
        v-if="node.kind === 'function'"
        :name="definitionOf(node.kind).icon"
        class="size-4 shrink-0"
      />
      <InlineEdit
        v-if="editing"
        :value="node.label ?? ''"
        :placeholder="definitionOf(node.kind).label"
        @done="canvas.finishEdit(node.id, $event)"
      />
      <span
        v-else
        class="truncate"
        data-title
      >{{ nodeTitle(node) }}</span>
      <UIcon
        v-if="!node.enabled"
        name="i-lucide-power-off"
        class="ms-auto size-3.5 shrink-0"
      />
      <UTooltip
        v-if="node.kind === 'function' && node.parameters?.length"
        :delay-duration="0"
        :content="{ side: 'top' }"
        :ui="{ content: 'h-auto max-w-80 p-3' }"
      >
        <span
          class="grid size-6 shrink-0 place-items-center rounded-full bg-(--group-color) text-[13px]/none font-semibold text-inverted tabular-nums"
          :class="{ 'ms-auto': node.enabled }"
          :aria-label="`${node.parameters.length} ${node.parameters.length === 1 ? 'parameter' : 'parameters'}`"
          data-parameters
        >{{ node.parameters.length }}</span>
        <template #content>
          <div class="w-64 space-y-2">
            <h3 class="text-[13px]/4.5 font-medium text-default">
              Parameters
            </h3>
            <DetailsParameterList :parameters="node.parameters" />
          </div>
        </template>
      </UTooltip>
    </div>
  </div>
  <CanvasNodeActions
    v-if="side"
    :id="id"
    :side="side"
  />
  <NodeResizer
    :is-visible="selected && !editing"
    :min-width="smallest.width"
    :min-height="smallest.height"
    @resize-end="canvas.resizeGroup(node.id, $event.params)"
  />
  <CanvasFunctionPoints
    v-if="node.kind === 'function'"
    :id="id"
    :node="node"
    :height="height ?? 0"
  />
</template>
