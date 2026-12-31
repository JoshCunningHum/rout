<script setup lang="ts">
import type { PathView } from '~/lib/recording/view'

// Where the mouse goes, over the whole app. The original screen is scaled to fit in it.
const props = defineProps<{ view: PathView }>()
const emit = defineEmits<{ close: [] }>()

const { width, height } = useWindowSize()
const CROSS = 7

const scale = computed(() => Math.min(width.value / props.view.frame.width, height.value / props.view.frame.height))
const screen = computed(() => {
  const { frame } = props.view
  const size = { width: frame.width * scale.value, height: frame.height * scale.value }
  return { ...size, x: (width.value - size.width) / 2, y: (height.value - size.height) / 2 }
})

const placed = ({ x, y }: { x: number, y: number }) => ({
  x: screen.value.x + (x - props.view.frame.left) * scale.value,
  y: screen.value.y + (y - props.view.frame.top) * scale.value
})
const line = computed(() => props.view.line.map(placed))
const crosses = computed(() => props.view.clicks.map(placed).map(({ x, y }) =>
  `M${x - CROSS} ${y - CROSS}L${x + CROSS} ${y + CROSS}M${x + CROSS} ${y - CROSS}L${x - CROSS} ${y + CROSS}`))

// Before the canvas sees it, which would also clear the selection.
useEventListener(window, 'keydown', (event) => {
  event.preventDefault()
  event.stopImmediatePropagation()
  if (event.key === 'Escape') emit('close')
}, { capture: true })
</script>

<template>
  <Teleport to="body">
    <div
      data-path-overlay
      class="fixed inset-0 z-50 cursor-pointer bg-default/70"
      @click="emit('close')"
    >
      <svg
        class="size-full"
        role="img"
        aria-label="Where the mouse goes"
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect
          v-bind="screen"
          stroke="var(--ui-border-accented)"
        />
        <polyline
          v-if="line.length > 1"
          :points="line.map(({ x, y }) => `${x},${y}`).join(' ')"
          stroke="red"
          stroke-width="2"
        />
        <circle
          v-else-if="!crosses.length"
          :cx="line[0]!.x"
          :cy="line[0]!.y"
          r="5"
          fill="white"
          stroke="red"
          stroke-width="2"
        />
        <template
          v-for="(cross, index) in crosses"
          :key="index"
        >
          <path
            :d="cross"
            stroke="red"
            stroke-width="7"
          />
          <path
            :d="cross"
            stroke="white"
            stroke-width="3"
          />
        </template>
      </svg>
      <p class="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-lg bg-elevated px-3 py-1.5 text-sm shadow-lg ring ring-default">
        <template v-if="view.note">
          {{ view.note }}.
        </template>
        Click or press Esc to close
      </p>
    </div>
  </Teleport>
</template>
