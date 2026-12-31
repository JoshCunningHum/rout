<script setup lang="ts">
// What to do with the nodes that were just picked by dragging a box. At a point inside the canvas element.
const props = defineProps<{ x: number, y: number, bounds: { width: number, height: number }, canBeFunction: boolean }>()
const emit = defineEmits<{ group: [], function: [], close: [] }>()

const MARGIN = 8

const items = computed(() => [
  { label: 'Create group', icon: 'i-lucide-group', onSelect: () => emit('group') },
  ...(props.canBeFunction ? [{ label: 'Create function', icon: 'i-lucide-square-function', onSelect: () => emit('function') }] : [])
])

const root = useTemplateRef<HTMLElement>('root')
const { width, height } = useElementSize(root, undefined, { box: 'border-box' })
const style = computed(() => ({
  left: `${Math.max(MARGIN, Math.min(props.x, props.bounds.width - width.value - MARGIN))}px`,
  top: `${Math.max(MARGIN, Math.min(props.y, props.bounds.height - height.value - MARGIN))}px`
}))

useEventListener(window, 'pointerdown', (event) => {
  if (!event.composedPath().includes(root.value!)) emit('close')
}, { capture: true })

// It never takes the focus, so shortcuts such as Delete still work on the selection. Esc only closes it.
useEventListener(window, 'keydown', (event) => {
  emit('close')
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation()
}, { capture: true })
</script>

<template>
  <div
    ref="root"
    class="absolute z-20 overflow-hidden rounded-lg bg-default shadow-xl ring shadow-black/60 ring-accented"
    :style="style"
    data-selection-menu
  >
    <button
      v-for="item in items"
      :key="item.label"
      type="button"
      class="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-sm text-default hover:bg-elevated hover:text-highlighted"
      @click="item.onSelect"
    >
      <UIcon
        :name="item.icon"
        class="size-4"
      />
      {{ item.label }}
    </button>
  </div>
</template>
