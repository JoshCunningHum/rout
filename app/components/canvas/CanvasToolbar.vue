<script setup lang="ts">
import { useVueFlow } from '@xyflow/vue'
import { SLOW_DELAY, type SlowMode } from '~/lib/slow-mode'

const props = defineProps<{
  canUndo: boolean
  canRedo: boolean
  // How many there are that matter.
  errors: number
  warnings: number
  // Spaces only run in the app on Windows.
  canRun: boolean
  isRunning: boolean
  isRunBusy: boolean
}>()
const emit = defineEmits<{ run: [], add: [], undo: [], redo: [], fit: [], triggers: [], problems: [], program: [], settings: [], help: [] }>()

const variablesOpen = defineModel<boolean>('variablesOpen', { default: false })
// Where to open them, in window pixels. Above the button when missing.
const variablesAt = defineModel<{ x: number, y: number } | null>('variablesAt', { default: null })
const variablesPlace = computed(() => {
  const at = variablesAt.value
  return at ? { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) } : undefined
})

// The corner of the popup that is dragged goes away from where it opens: the button, or the mouse.
const normalSize = { width: 560, height: 0.75 }
const minSize = { width: 360, height: 160 }
const variablesSize = useVariablesSize()
const variablesBox = useTemplateRef<HTMLElement>('variablesBox')
const { height: windowHeight } = useWindowSize()
const variablesWidth = computed(() => variablesSize.value.width ?? normalSize.width)
const variablesHeight = computed(() => Math.min(variablesSize.value.height ?? Infinity, variablesSize.value.height ? windowHeight.value - 16 : windowHeight.value * normalSize.height))

// While it's dragged, it's as high as the mouse says. Afterwards only as high as the variables need.
const draggedHeight = ref<number | null>(null)
let resizing: { x: number, y: number, box: DOMRect, side: string, isFull: boolean } | null = null

function onResizeStart(event: PointerEvent) {
  const box = variablesBox.value!.getBoundingClientRect()
  const side = variablesBox.value!.closest('[data-side]')?.getAttribute('data-side') ?? 'top'
  ;(event.currentTarget as Element).setPointerCapture(event.pointerId)
  resizing = { x: event.clientX, y: event.clientY, box, side, isFull: box.height >= variablesHeight.value - 1 }
}

function onResize(event: PointerEvent) {
  if (!resizing) return
  const { x, y, box, side, isFull } = resizing
  const [right, down] = [event.clientX - x, event.clientY - y]
  if (!right && !down) return
  // Above the button it's in the middle, so it grows to both sides.
  const middle = box.x + box.width / 2
  const [wider, widest] = side === 'left'
    ? [-right, box.right - 8]
    : side === 'right' ? [right, window.innerWidth - box.x - 8] : [2 * right, 2 * Math.min(middle, window.innerWidth - middle) - 16]
  const [higher, highest] = side === 'top' ? [-down, box.bottom - 8] : [down, window.innerHeight - box.y - 8]
  const between = (size: number, least: number, most: number) => Math.round(Math.max(least, Math.min(size, most)))
  draggedHeight.value = between(box.height + higher, minSize.height, highest)
  variablesSize.value = {
    width: between(box.width + wider, minSize.width, widest),
    // With room to spare, dragging says nothing about less.
    height: isFull ? draggedHeight.value : Math.max(draggedHeight.value, variablesHeight.value)
  }
}

function onResizeEnd() {
  resizing = null
  draggedHeight.value = null
}

// The same key closes them. The one that opened them was handled already, and in a field it's just a letter.
useEventListener(window, 'keydown', (event) => {
  if (!variablesOpen.value || event.defaultPrevented || event.key.toLowerCase() !== 'v' || event.metaKey || event.ctrlKey || event.altKey) return
  if ((event.target as Element).closest('input, textarea, [contenteditable], [role=combobox]')) return
  event.preventDefault()
  variablesOpen.value = false
})

const slowMode = defineModel<SlowMode>('slowMode', { required: true })

const problemsLabel = computed(() => {
  const count = props.errors + props.warnings
  return count ? `${count} ${count === 1 ? 'problem' : 'problems'}` : 'No problems'
})

const { viewport, zoomIn, zoomOut, zoomTo } = useVueFlow()
const animated = { duration: 150 }
</script>

<template>
  <!-- Clicking doesn't take the focus, so Space keeps panning instead of pressing the button again. -->
  <div
    class="flex items-center gap-0.5 rounded-lg bg-elevated p-1 shadow-lg ring shadow-black/40 ring-default"
    @mousedown.prevent
  >
    <UTooltip :text="!canRun ? 'Spaces only run on Windows' : isRunning ? 'Stop' : 'Run'">
      <!-- A button that is off gets no mouse, so the tooltip needs something around it. -->
      <span>
        <UButton
          :icon="isRunning ? 'i-lucide-square' : 'i-lucide-play'"
          size="sm"
          :color="isRunning ? 'error' : 'success'"
          variant="ghost"
          :aria-label="isRunning ? 'Stop' : 'Run'"
          :disabled="!canRun"
          :loading="isRunBusy"
          @click="emit('run')"
        />
      </span>
    </UTooltip>
    <!-- The delay can be set while it's off too. Clicking the button would close this, and leaving does that anyway. -->
    <UPopover
      mode="hover"
      :open-delay="100"
      :close-delay="200"
      :content="{ side: 'top', align: 'center', sideOffset: 12, onPointerDownOutside: event => event.preventDefault() }"
    >
      <UButton
        icon="i-lucide-snail"
        size="sm"
        :color="slowMode.isOn ? 'warning' : 'neutral'"
        :variant="slowMode.isOn ? 'soft' : 'ghost'"
        aria-label="Slow mode"
        :aria-pressed="slowMode.isOn"
        @click="slowMode = { ...slowMode, isOn: !slowMode.isOn }"
      />
      <template #content>
        <div class="w-60 space-y-3 p-3 text-sm">
          <div class="flex items-center justify-between gap-2">
            <span>Slow mode: {{ slowMode.isOn ? 'on' : 'off' }}</span>
            <span class="text-muted tabular-nums">{{ slowMode.delay }} ms</span>
          </div>
          <USlider
            :model-value="slowMode.delay"
            v-bind="SLOW_DELAY"
            size="sm"
            aria-label="Delay after each node, in ms"
            @update:model-value="slowMode = { ...slowMode, delay: Number($event) }"
          />
          <p class="text-xs text-muted">
            Waits this long after each node
          </p>
        </div>
      </template>
    </UPopover>
    <UTooltip
      text="Add a node"
      :kbds="['N']"
    >
      <UButton
        icon="i-lucide-plus"
        size="sm"
        aria-label="Add a node"
        @click="emit('add')"
      />
    </UTooltip>

    <USeparator
      orientation="vertical"
      class="mx-1 h-5"
    />

    <UTooltip
      text="Undo"
      :kbds="['meta', 'Z']"
    >
      <UButton
        icon="i-lucide-undo-2"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Undo"
        :disabled="!canUndo"
        @click="emit('undo')"
      />
    </UTooltip>
    <UTooltip
      text="Redo"
      :kbds="['meta', 'shift', 'Z']"
    >
      <UButton
        icon="i-lucide-redo-2"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Redo"
        :disabled="!canRedo"
        @click="emit('redo')"
      />
    </UTooltip>

    <USeparator
      orientation="vertical"
      class="mx-1 h-5"
    />

    <UButton
      icon="i-lucide-minus"
      size="sm"
      color="neutral"
      variant="ghost"
      aria-label="Zoom out"
      @click="zoomOut(animated)"
    />
    <UTooltip
      text="Zoom to 100%"
      :kbds="['meta', '0']"
    >
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        class="w-13 justify-center tabular-nums"
        @click="zoomTo(1, animated)"
      >
        {{ Math.round(viewport.zoom * 100) }}%
      </UButton>
    </UTooltip>
    <UButton
      icon="i-lucide-plus"
      size="sm"
      color="neutral"
      variant="ghost"
      aria-label="Zoom in"
      @click="zoomIn(animated)"
    />
    <UTooltip
      text="Fit everything"
      :kbds="['shift', '1']"
    >
      <UButton
        icon="i-lucide-maximize"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Fit everything"
        @click="emit('fit')"
      />
    </UTooltip>

    <USeparator
      orientation="vertical"
      class="mx-1 h-5"
    />

    <UTooltip
      text="Triggers"
      :kbds="['T']"
    >
      <UButton
        icon="i-lucide-zap"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Triggers"
        @click="emit('triggers')"
      />
    </UTooltip>
    <UTooltip
      :text="problemsLabel"
      :kbds="['P']"
    >
      <UButton
        :icon="errors ? 'i-lucide-circle-alert' : warnings ? 'i-lucide-triangle-alert' : 'i-lucide-circle-check'"
        size="sm"
        :color="errors ? 'error' : warnings ? 'warning' : 'neutral'"
        variant="ghost"
        class="tabular-nums"
        :label="errors + warnings ? String(errors + warnings) : undefined"
        :aria-label="problemsLabel"
        @click="emit('problems')"
      />
    </UTooltip>
    <UTooltip text="Program">
      <UButton
        icon="i-lucide-list-ordered"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Program"
        @click="emit('program')"
      />
    </UTooltip>
    <UPopover
      v-model:open="variablesOpen"
      :reference="variablesPlace"
      :content="{
        ...(variablesAt ? { side: 'right', align: 'start', sideOffset: 8 } : { side: 'top', sideOffset: 12 }),
        onCloseAutoFocus: event => event.preventDefault()
      }"
      :ui="{ content: 'group/variables' }"
      @update:open="open => { if (open) variablesAt = null }"
    >
      <UTooltip
        text="Variables"
        :kbds="['V']"
      >
        <UButton
          icon="i-lucide-variable"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="Variables"
        />
      </UTooltip>
      <template #content>
        <div
          ref="variablesBox"
          class="relative flex max-w-[calc(100vw-1rem)] flex-col"
          :style="{ width: `${variablesWidth}px`, maxHeight: `${draggedHeight ?? variablesHeight}px`, height: draggedHeight ? `${draggedHeight}px` : undefined }"
        >
          <slot />
          <div
            class="absolute end-0 bottom-0 z-10 size-4 cursor-nwse-resize touch-none p-1 group-data-[side=left]/variables:end-auto group-data-[side=left]/variables:start-0 group-data-[side=left]/variables:-scale-x-100 group-data-[side=left]/variables:cursor-nesw-resize group-data-[side=top]/variables:top-0 group-data-[side=top]/variables:bottom-auto group-data-[side=top]/variables:-scale-y-100 group-data-[side=top]/variables:cursor-nesw-resize"
            title="Drag to resize, double-click for the normal size"
            data-resize
            @pointerdown.prevent="onResizeStart"
            @pointermove="onResize"
            @pointerup="onResizeEnd"
            @pointercancel="onResizeEnd"
            @dblclick="variablesSize = {}"
          >
            <div class="size-full border-e-2 border-b-2 border-accented" />
          </div>
        </div>
      </template>
    </UPopover>
    <UTooltip
      text="Space settings"
      :kbds="['meta', ',']"
    >
      <UButton
        icon="i-lucide-settings"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Space settings"
        @click="emit('settings')"
      />
    </UTooltip>
    <UTooltip
      text="Shortcuts and functions"
      :kbds="['?']"
    >
      <UButton
        icon="i-lucide-circle-help"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Shortcuts and functions"
        @click="emit('help')"
      />
    </UTooltip>
  </div>
</template>
