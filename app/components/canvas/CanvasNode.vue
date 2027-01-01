<script setup lang="ts">
import { Handle, Position, useVueFlow, type NodeProps } from '@xyflow/vue'
import type { FlowNode } from '~/composables/use-canvas'
import { NODE_SIZE } from '~/constants/nodes'
import { namesPoints } from '~/lib/editor/stacks'
import { definitionOf, nodeColor, nodeInputs, nodeOutputs, nodeTitle } from '~/lib/nodes/registry'

// Draws every kind from the registry, except comments. Rows are 20 px high and the title is 40, so
// every point sits on the grid.
const props = defineProps<NodeProps<FlowNode>>()
const canvas = useCanvas()

const node = computed(() => props.data.node)
const definition = computed(() => definitionOf(node.value.kind))
const summary = computed(() => definition.value.summary(node.value, canvas.summaryContext))
const parts = computed(() => definition.value.parts?.(node.value))
const inputs = computed(() => nodeInputs(node.value, canvas.summaryContext))
const outputs = computed(() => nodeOutputs(node.value, canvas.summaryContext))
const rows = computed(() => {
  const [left, right] = [inputs.value, outputs.value].map(points => namesPoints(node.value, points.length) ? points : [])
  return Array.from({ length: Math.max(left!.length, right!.length) }, (_, index) => ({ input: left![index], output: right![index] }))
})
// A call has the color of its function, also in its title and border, and a little in its background.
const isCall = computed(() => node.value.kind === 'functionCall')
const color = computed(() => nodeColor(node.value, canvas.summaryContext))
// What is still empty isn't marked while the node is selected, since it's probably about to be filled in.
const problems = computed(() => canvas.problemsOf(node.value.id).filter(({ code }) => code !== 'empty' || !props.selected))
const hasError = computed(() => problems.value.some(({ severity }) => severity === 'error'))
const messages = computed(() => problems.value.map(({ message }) => message))
const on = computed(() => canvas.isOn(node.value.id))
const found = (place: string) => canvas.foundIn(node.value.id, place)
const edges = computed(() => canvas.stackEdges(node.value.id))
const side = computed(() => props.dragging ? null : canvas.actionsSide(node.value.id))
const editing = computed(() => canvas.editingId.value === node.value.id)

// Drawn in a stack when there is a choice: which output goes down, and which input it comes in at.
const ROWS_TOP = NODE_SIZE.title + NODE_SIZE.row / 2
const lines = computed(() => {
  const { above, below } = edges.value
  const lineOf = (end: 'source' | 'target', edgeId: string | undefined, points: typeof inputs.value, handle?: string) => {
    const index = points.findIndex(({ id }) => id === handle)
    if (!edgeId || points.length < 2 || index < 0) return []
    return [{ end, edgeId, label: points[index]!.label, top: ROWS_TOP + (index + (summary.value ? 1 : 0)) * NODE_SIZE.row }]
  }
  return [
    ...lineOf('target', above?.id, inputs.value, above?.targetHandle),
    ...lineOf('source', below?.id, outputs.value, below?.sourceHandle)
  ]
})

// Vue Flow remembers where the points are, and doesn't notice when one is hidden or comes back.
const { updateNodeInternals } = useVueFlow()
watch(() => [edges.value.hidden.input, edges.value.hidden.output, ...inputs.value.map(({ id }) => id), '', ...outputs.value.map(({ id }) => id)].join(), () => updateNodeInternals([props.id]), { flush: 'post' })

const breaks = computed(() => props.dragging
  ? []
  : [
      { edge: edges.value.above, label: 'Break above', class: '-top-2.5' },
      { edge: edges.value.below, label: 'Break below', class: '-bottom-2.5' }
    ].filter(({ edge }) => edge))
</script>

<template>
  <div
    class="relative w-50 rounded-lg ring transition-shadow"
    :class="[
      'bg-(--node-bg)',
      selected ? 'ring-primary shadow-lg shadow-black/50' : isCall ? 'ring-(--node-color)' : 'ring-default hover:ring-accented',
      { 'glowing': canvas.glows(node.id), 'rounded-t-none': edges.above, 'rounded-b-none': edges.below, 'rounded-br-none': side === 'right', 'rounded-bl-none': side === 'left' }
    ]"
    :style="{
      '--node-color': color,
      '--node-bg': hasError ? 'var(--node-error-bg)' : isCall ? 'color-mix(in oklab, var(--node-color) 12%, var(--ui-bg-elevated))' : 'var(--ui-bg-elevated)'
    }"
  >
    <CanvasStackLine
      v-for="line in lines"
      :key="line.end"
      v-bind="line"
      :class="{ 'opacity-35': !on }"
    />
    <div
      class="pointer-events-none relative *:pointer-events-auto"
      :class="{ 'opacity-35': !on }"
    >
      <div class="flex h-10 items-center gap-2 px-3">
        <UIcon
          :name="definition.icon"
          class="size-4 shrink-0 text-(--node-color)"
        />
        <InlineEdit
          v-if="editing"
          :value="node.label ?? ''"
          :placeholder="node.label ? definition.label : nodeTitle(node, canvas.summaryContext)"
          class="text-sm font-medium text-highlighted"
          @done="canvas.finishEdit(node.id, $event)"
        />
        <CanvasMatchedText
          v-else
          class="truncate bg-(--node-bg) text-sm font-medium"
          :class="isCall ? 'text-(--node-color)' : 'text-highlighted'"
          :text="nodeTitle(node, canvas.summaryContext)"
          :ranges="found('title')"
          data-title
        />
        <UIcon
          v-if="!node.enabled"
          name="i-lucide-power-off"
          class="ms-auto size-3.5 shrink-0"
        />
        <span
          v-if="problems.length"
          class="grid size-4 shrink-0 place-items-center rounded-full text-inverted"
          :class="[hasError ? 'bg-error' : 'bg-warning', { 'ms-auto': node.enabled }]"
          :title="messages.join('\n')"
          role="img"
          :aria-label="messages.join('. ')"
          :data-problems="hasError ? 'error' : 'warning'"
        >
          <UIcon
            name="i-lucide-exclamation-mark"
            class="size-3"
          />
        </span>
      </div>

      <p
        v-if="summary"
        class="h-5 truncate px-3 font-mono text-xs/5 text-muted"
        :title="parts ? undefined : summary"
      >
        <CanvasSummary
          v-if="parts"
          :node="node"
          :parts="parts"
        />
        <CanvasMatchedText
          v-else
          class="bg-(--node-bg)"
          :text="summary"
          :ranges="found('summary')"
        />
      </p>
    </div>

    <Handle
      v-for="input in inputs.length === 1 && !namesPoints(node, 1) && !edges.hidden.input ? inputs : []"
      :id="input.id"
      :key="input.id"
      type="target"
      :position="Position.Left"
      :style="{ top: '20px' }"
    />

    <div
      v-for="({ input, output }, index) in rows"
      :key="index"
      class="pointer-events-none relative flex h-5 justify-between gap-2 px-3 text-xs/5 *:pointer-events-auto"
      :class="isCall ? 'text-(--node-color)' : 'text-muted'"
    >
      <CanvasMatchedText
        class="truncate bg-(--node-bg)"
        :class="{ 'opacity-35': !on }"
        :text="input?.label ?? ''"
        :ranges="input && found(`in.${input.id}`)"
      />
      <CanvasMatchedText
        class="truncate bg-(--node-bg)"
        :class="{ 'opacity-35': !on }"
        :text="output?.label ?? ''"
        :ranges="output && found(`out.${output.id}`)"
      />
      <!-- A new one for each point, since it only reads its id once, and drags would start from the point that was here before. -->
      <Handle
        v-if="input && !edges.hidden.input"
        :id="input.id"
        :key="`in:${input.id}`"
        type="target"
        :position="Position.Left"
      />
      <Handle
        v-if="output && !edges.hidden.output"
        :id="output.id"
        :key="`out:${output.id}`"
        type="source"
        :position="Position.Right"
        :class="output.tone"
      />
    </div>
    <Handle
      v-for="output in outputs.length === 1 && !namesPoints(node, 1) && !edges.hidden.output ? outputs : []"
      :id="output.id"
      :key="output.id"
      type="source"
      :position="Position.Right"
      :style="{ top: '20px' }"
    />

    <div
      v-if="summary || rows.length"
      class="h-2.5"
    />

    <button
      v-for="{ edge, label, class: place } in breaks"
      :key="label"
      type="button"
      data-stack-break
      class="nodrag absolute z-20 hidden size-5 place-items-center rounded-md bg-error text-inverted shadow-md shadow-black/50 group-hover/node:grid hover:bg-error/80"
      :class="[place, side === 'left' ? '-right-2.5' : '-left-2.5']"
      :aria-label="label"
      :title="label"
      @click.stop="canvas.breakStack(edge!.id)"
      @dblclick.stop
    >
      <UIcon
        name="i-lucide-split"
        class="size-3.5"
      />
    </button>

    <CanvasNodeActions
      v-if="side"
      :id="id"
      :side="side"
    />
  </div>
</template>
