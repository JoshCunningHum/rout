<script setup lang="ts">
import { useVueFlow } from '@xyflow/vue'

// The right-click menu of a node as icons, attached to its bottom edge. Shown on hover, and for as long
// as the node is the selected one.
const props = defineProps<{ id: string, side: 'left' | 'right' }>()
const canvas = useCanvas()

const actions = computed(() => canvas.actionsOf(props.id))

// Zoomed out, they shrink less than the nodes.
const { viewport } = useVueFlow()
const scale = computed(() => Math.min(2, Math.max(1, 1 / viewport.value.zoom)))

// Wider than the node, the corner that sticks out is round too.
const root = useTemplateRef<HTMLElement>('root')
const { width } = useElementSize(root, undefined, { box: 'border-box' })
const { width: nodeWidth } = useElementSize(useParentElement(root), undefined, { box: 'border-box' })
const sticksOut = computed(() => width.value * scale.value > nodeWidth.value + 1)
</script>

<template>
  <!-- Behind the node, 1 px lower, so that its outline continues the node's instead of covering it. The
       strip on top fills that pixel, or the hover would end there. -->
  <div
    ref="root"
    class="nodrag absolute top-[calc(100%+1px)] -z-10 flex gap-0.5 rounded-b-lg bg-elevated p-0.5 shadow-lg ring shadow-black/50 ring-accented before:absolute before:inset-x-0 before:-top-px before:h-px"
    :class="[
      side === 'left' ? 'left-0 origin-top-left' : 'right-0 origin-top-right',
      sticksOut && (side === 'left' ? 'rounded-tr-lg' : 'rounded-tl-lg')
    ]"
    :style="{ transform: `scale(${scale})` }"
    data-actions
    @click.stop
    @dblclick.stop
  >
    <UButton
      v-for="action in actions"
      :key="action.label"
      :icon="action.icon"
      size="xs"
      color="neutral"
      variant="ghost"
      :aria-label="action.label"
      :title="action.label"
      @click="action.onSelect"
    />
  </div>
</template>
