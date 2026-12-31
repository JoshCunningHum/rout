<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'

// A searchable list at a point inside the canvas element. An item's `style` sets --node-color for its icon.
const props = defineProps<{
  x: number
  y: number
  // The size of the canvas, to stay inside it.
  bounds: { width: number, height: number }
  groups: CommandPaletteGroup<CommandPaletteItem & { style?: string }>[]
  placeholder: string
  // Shown when there is nothing to list.
  empty?: string
  // Opens where the list with the same name was scrolled to.
  scrollKey?: string
}>()
const emit = defineEmits<{ close: [] }>()
const search = defineModel<string>('search', { default: '' })

const WIDTH = 280
const HEIGHT = 380
const MARGIN = 8

const style = computed(() => ({
  width: `${WIDTH}px`,
  maxHeight: `${HEIGHT}px`,
  left: `${Math.max(MARGIN, Math.min(props.x, props.bounds.width - WIDTH - MARGIN))}px`,
  top: `${Math.max(MARGIN, Math.min(props.y, props.bounds.height - HEIGHT - MARGIN))}px`
}))

const root = useTemplateRef<HTMLElement>('root')

// Only a new press closes it. onClickOutside also counts clicks, and the browser sends one right after
// a wire is dropped, which would close the menu that the drop just opened.
useEventListener(window, 'pointerdown', (event) => {
  if (!event.composedPath().includes(root.value!)) emit('close')
}, { capture: true })

useReleaseFocus(root)

const viewport = () => root.value?.querySelector('[data-slot=viewport]')

// Where the lists were scrolled to, so adding similar nodes in a row doesn't start at the top each time.
const lastScroll = useState<Record<string, number>>('canvas-menu-scroll', () => ({}))
let restored = false

// The list scrolls to its first item when it opens, so this waits for that.
onMounted(() => requestAnimationFrame(() => requestAnimationFrame(() => {
  const list = viewport()
  if (list && props.scrollKey) list.scrollTop = lastScroll.value[props.scrollKey] ?? 0
  restored = true
})))

function onScroll() {
  if (restored && props.scrollKey && !search.value) lastScroll.value[props.scrollKey] = viewport()?.scrollTop ?? 0
}
</script>

<template>
  <div
    ref="root"
    class="absolute z-20 flex flex-col overflow-hidden rounded-lg bg-default shadow-xl ring shadow-black/60 ring-accented"
    :style="style"
    @keydown.esc.stop.prevent="emit('close')"
    @scroll.capture.passive="onScroll"
  >
    <UCommandPalette
      v-model:search-term="search"
      :groups="groups"
      :fuse="{ fuseOptions: { keys: ['label', 'keywords'], threshold: 0.2 }, resultLimit: 50 }"
      :placeholder="placeholder"
      size="md"
      class="min-h-0 flex-1"
    >
      <template #item-leading="{ item }">
        <span
          class="flex text-(--node-color)"
          :style="item.style"
        >
          <UIcon
            :name="item.icon!"
            class="size-5"
          />
        </span>
      </template>
      <template
        v-if="empty && !search"
        #empty
      >
        {{ empty }}
      </template>
    </UCommandPalette>
  </div>
</template>
