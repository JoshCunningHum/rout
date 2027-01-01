<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'

type Item = CommandPaletteItem & { style?: string }

// A searchable list at a point inside the canvas element. An item's `style` sets --node-color for its icon.
const props = withDefaults(defineProps<{
  x: number
  y: number
  // The size of the canvas, to stay inside it.
  bounds: { width: number, height: number }
  groups: CommandPaletteGroup<Item>[]
  placeholder: string
  // Shown when there is nothing to list.
  empty?: string
  // Opens where the list with the same name was scrolled to.
  scrollKey?: string
  width?: number
  height?: number
  // How many items show at most.
  limit?: number
  // Whether it stays open after this press outside of it.
  keepsOpen?: (press: PointerEvent) => boolean
}>(), { empty: undefined, scrollKey: undefined, width: 280, height: 380, limit: 50, keepsOpen: undefined })
const emit = defineEmits<{ close: [] }>()
defineSlots<{ 'item-label'?: (props: { item: Item }) => unknown, 'item-description'?: (props: { item: Item }) => unknown }>()
const search = defineModel<string>('search', { default: '' })

const MARGIN = 8

const style = computed(() => ({
  width: `${props.width}px`,
  maxHeight: `${props.height}px`,
  left: `${Math.max(MARGIN, Math.min(props.x, props.bounds.width - props.width - MARGIN))}px`,
  top: `${Math.max(MARGIN, Math.min(props.y, props.bounds.height - props.height - MARGIN))}px`
}))

// One object, since the list goes back to its first item with every new one.
const fuse = computed(() => ({ fuseOptions: { keys: ['label', 'keywords'], threshold: 0.2 }, resultLimit: props.limit }))

const root = useTemplateRef<HTMLElement>('root')

// Only a new press closes it. onClickOutside also counts clicks, and the browser sends one right after
// a wire is dropped, which would close the menu that the drop just opened.
useEventListener(window, 'pointerdown', (event) => {
  if (!event.composedPath().includes(root.value!) && !props.keepsOpen?.(event)) emit('close')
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
    class="absolute z-30 flex flex-col overflow-hidden rounded-lg bg-default shadow-xl ring shadow-black/60 ring-accented"
    :style="style"
    @keydown.esc.stop.prevent="emit('close')"
    @scroll.capture.passive="onScroll"
  >
    <UCommandPalette
      v-model:search-term="search"
      :groups="groups"
      :fuse="fuse"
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
        v-if="$slots['item-label']"
        #item-label="{ item }"
      >
        <slot
          name="item-label"
          :item="item"
        />
      </template>
      <template
        v-if="$slots['item-description']"
        #item-description="{ item }"
      >
        <slot
          name="item-description"
          :item="item"
        />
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
