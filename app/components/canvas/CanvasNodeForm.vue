<script setup lang="ts">
import type { Box } from '~/lib/editor/stacks'
import { FORM_GAP, FORM_MARGIN } from '~/constants/nodes'
import type { DetailsEdit, DetailsState } from '~/lib/details'

// The form of a node, floating beside it. It doesn't zoom with the canvas. Give it a `key` per node.
const props = defineProps<{
  state: DetailsState
  // Where the node is, inside the canvas element.
  node: Box
  side: 'left' | 'right'
  bounds: { width: number, height: number }
}>()
const emit = defineEmits<{ edit: [edit: DetailsEdit], detach: [], close: [] }>()

const MIN = { width: 240, height: 140 }

const root = useTemplateRef<HTMLElement>('root')
const form = useTemplateRef<HTMLElement>('form')
const panel = useTemplateRef('panel')
useReleaseFocus(root)
onMounted(() => panel.value?.focusFirstField())

// The width is kept for every node. The height fits the fields until it's changed, since each node has
// its own number of them.
const savedWidth = useFormWidth()
const chosenHeight = ref<number | null>(null)
const { height: shownHeight } = useElementSize(root, undefined, { box: 'border-box' })
const { height: formHeight } = useElementSize(form, undefined, { box: 'border-box' })

// What formulas can use in the function around this node. The form stays level with the node, and these are above it.
const parameters = computed(() => props.state.readable.filter(({ isParameter }) => isParameter))

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

const width = computed(() => Math.min(savedWidth.value, props.bounds.width - 2 * FORM_MARGIN))

// While resizing the corner that isn't dragged stays put, and from then on so far from the node.
const placed = shallowRef<{ x: number, y: number } | null>(null)

const position = computed(() => {
  const { x, y, width: nodeWidth } = props.node
  const beside = props.side === 'left' ? x - FORM_GAP - width.value : x + nodeWidth + FORM_GAP
  return {
    x: clamp(placed.value ? x + placed.value.x : beside, FORM_MARGIN, Math.max(FORM_MARGIN, props.bounds.width - width.value - FORM_MARGIN)),
    y: clamp(placed.value ? y + placed.value.y : y - (shownHeight.value - formHeight.value), FORM_MARGIN, Math.max(FORM_MARGIN, props.bounds.height - shownHeight.value - FORM_MARGIN))
  }
})

let resizing: { x: number, y: number, width: number, height: number } | null = null

function onResizeStart(event: PointerEvent) {
  (event.currentTarget as Element).setPointerCapture(event.pointerId)
  placed.value = { x: position.value.x - props.node.x, y: position.value.y - props.node.y }
  resizing = { x: event.clientX, y: event.clientY, width: width.value, height: form.value!.offsetHeight }
}

function onResize(event: PointerEvent) {
  if (!resizing) return
  const { x, y } = position.value
  savedWidth.value = clamp(resizing.width + event.clientX - resizing.x, MIN.width, props.bounds.width - x - FORM_MARGIN)
  chosenHeight.value = clamp(resizing.height + event.clientY - resizing.y, MIN.height, props.bounds.height - y - (shownHeight.value - formHeight.value) - FORM_MARGIN)
}

// The canvas has shortcuts such as Delete, which must not run from a button in here. Esc also has to
// reach the open menu it closes.
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (event.defaultPrevented || document.querySelector('[role=dialog], [role=menu], [role=listbox]')) return
    event.stopPropagation()
    emit('close')
  } else if (!event.metaKey && !event.ctrlKey) {
    event.stopPropagation()
  }
}
</script>

<template>
  <div
    ref="root"
    class="absolute top-0 left-0 z-20 flex flex-col gap-2"
    :style="{
      width: `${width}px`,
      maxHeight: `${bounds.height - 2 * FORM_MARGIN}px`,
      transform: `translate(${position.x}px, ${position.y}px)`
    }"
    @keydown="onKeydown"
  >
    <section
      v-if="parameters.length"
      class="max-h-40 shrink-0 space-y-2 overflow-y-auto rounded-lg bg-muted p-3 shadow-xl ring shadow-black/60 ring-accented"
      aria-label="Parameters"
      data-parameters
    >
      <h3 class="text-[13px]/4.5 font-medium text-default">
        Parameters
      </h3>
      <DetailsParameterList :parameters="parameters" />
    </section>
    <section
      ref="form"
      class="relative flex min-h-0 flex-col overflow-hidden rounded-lg bg-muted shadow-xl ring shadow-black/60 ring-accented"
      :style="{ height: chosenHeight ? `${chosenHeight}px` : undefined }"
      aria-label="Edit node"
    >
      <header class="flex items-center gap-0.5 px-1.5 pt-1.5">
        <UButton
          v-if="state.node?.parentId"
          icon="i-lucide-unlink"
          size="xs"
          color="neutral"
          variant="ghost"
          :aria-label="`Remove from ${state.parentKind ?? 'group'}`"
          :title="`Remove from ${state.parentKind ?? 'group'}`"
          @click="emit('edit', { type: 'leaveGroup', ids: [state.node.id] })"
        />
        <UButton
          class="ms-auto"
          icon="i-lucide-picture-in-picture-2"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Open in its own window"
          title="Open in its own window"
          @click="emit('detach')"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Close"
          title="Close"
          @click="emit('close')"
        />
      </header>

      <DetailsPanel
        ref="panel"
        :state="state"
        class="min-h-0 flex-1 overflow-y-auto pt-1.5"
        @edit="emit('edit', $event)"
      />

      <div
        class="absolute end-0 bottom-0 size-4 cursor-nwse-resize touch-none p-1"
        data-resize
        @pointerdown.prevent="onResizeStart"
        @pointermove="onResize"
        @pointerup="resizing = null"
        @pointercancel="resizing = null"
      >
        <div class="size-full border-e-2 border-b-2 border-accented" />
      </div>
    </section>
  </div>
</template>
