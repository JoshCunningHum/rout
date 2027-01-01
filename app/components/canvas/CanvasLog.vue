<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual'
import { describe, resultOf, timeOf, tookOf, visibleRows, type LogLine } from '~/lib/run-log'

// What the space did, at the right of the canvas. Only the rows in view are on the page, so its length doesn't matter.
const props = defineProps<{
  lines: LogLine[]
  // Of a node, or nothing when it was deleted.
  nodeOf: (id: string) => { title: string, icon: string } | undefined
  isAvailable: boolean
  hasNews: boolean
}>()
const emit = defineEmits<{ pick: [nodeId: string], clear: [] }>()
const isOpen = defineModel<boolean>('open', { required: true })

// Every row has the same height, so none has to be measured.
const ROW = 24

// Calls of functions. Closing all of them also counts for the ones that come later.
const closesAll = ref(false)
const others = shallowRef<ReadonlySet<number>>(new Set())
const visible = computed(() => {
  // Read once, since there can be thousands of calls.
  const [all, except] = [closesAll.value, others.value]
  return visibleRows(props.lines, number => all !== except.has(number))
})

function toggleAll() {
  closesAll.value = !closesAll.value
  others.value = new Set()
}
// The call stays where it is, under the mouse.
async function toggle(number: number, start: number) {
  const { scrollTop } = list.value!
  const changed = new Set(others.value)
  if (!changed.delete(number)) changed.add(number)
  others.value = changed
  await nextTick()
  const index = visible.value.findIndex(({ line }) => line.number === number)
  list.value!.scrollTop = scrollTop + index * ROW - start
}

const list = useTemplateRef<HTMLElement>('list')
const virtualizer = useVirtualizer(computed(() => {
  const shown = visible.value
  return {
    count: shown.length,
    getScrollElement: () => list.value,
    estimateSize: () => ROW,
    getItemKey: (index: number) => shown[index]?.line.number ?? index,
    overscan: 10,
    anchorTo: 'end' as const,
    followOnAppend: true,
    scrollEndThreshold: ROW
  }
}))

const rows = computed(() => virtualizer.value.getVirtualItems().flatMap(({ index, key, start }) => {
  const row = visible.value[index]
  if (!row) return []
  const { line, isOpen, inside } = row
  const node = line.node ? props.nodeOf(line.node) : undefined
  const title = line.node && !node ? 'Deleted node' : node?.title
  return [{ line, took: tookOf(row), about: describe(row, title), key, start, node, title, isOpen, color: COLORS[isOpen === false ? inside ?? line.level : line.level], icon: iconOf(line, node?.icon) }]
}))

// More would leave no room for the text.
const MAX_LEVELS = 12

function iconOf({ kind, level }: LogLine, icon?: string) {
  if (level === 'error') return 'i-lucide-circle-x'
  if (level === 'warning') return 'i-lucide-triangle-alert'
  if (kind === 'start') return 'i-lucide-play'
  if (kind === 'end') return 'i-lucide-check'
  return icon ?? (kind === 'space' ? 'i-lucide-power' : 'i-lucide-circle-dashed')
}

const COLORS = { info: 'text-muted', warning: 'text-warning', error: 'text-error' }

// At the end it follows what is new. Anywhere else it stays, and counts what came in since.
const isAtEnd = ref(true)
const lastSeen = ref(0)
const lastNumber = () => props.lines.at(-1)?.number ?? 0
const newCount = computed(() => Math.max(0, lastNumber() - lastSeen.value))
function onScroll() {
  const { scrollTop, scrollHeight, clientHeight } = list.value!
  isAtEnd.value = scrollHeight - scrollTop - clientHeight <= ROW
}
watch([isAtEnd, () => virtualizer.value.options.count, lastNumber], () => {
  if (isAtEnd.value) lastSeen.value = lastNumber()
})
const jumpToEnd = () => virtualizer.value.scrollToEnd()

// A lower window would otherwise hide the last lines.
useResizeObserver(list, () => {
  if (isAtEnd.value) jumpToEnd()
})
watch(isOpen, () => isAtEnd.value = true)

// The width, which is changed at the left edge.
const WIDTH = { start: 320, min: 240, share: 0.6 }
const savedWidth = useLocalStorage('rout:log-width', WIDTH.start)
const { width: windowWidth } = useWindowSize()
const width = computed(() => Math.max(WIDTH.min, Math.min(savedWidth.value, windowWidth.value * WIDTH.share)))
let resizing: { x: number, width: number } | null = null
function onResizeStart(event: PointerEvent) {
  (event.currentTarget as Element).setPointerCapture(event.pointerId)
  resizing = { x: event.clientX, width: width.value }
}
function onResize(event: PointerEvent) {
  if (resizing) savedWidth.value = Math.round(Math.max(WIDTH.min, Math.min(resizing.width + resizing.x - event.clientX, windowWidth.value * WIDTH.share)))
}

const { copy, copied } = useClipboard({ legacy: true })
const copyAll = () => copy(visibleRows(props.lines, () => false)
  .map(row => describe(row, row.line.node ? props.nodeOf(row.line.node)?.title : undefined, true))
  .join('\n'))
</script>

<template>
  <button
    v-if="!isOpen"
    type="button"
    class="relative flex w-7 shrink-0 cursor-pointer items-center justify-center border-s border-default bg-default text-xs font-medium tracking-wider text-muted hover:bg-elevated hover:text-default"
    title="Open the log (L)"
    aria-label="Open the log"
    @click="isOpen = true"
  >
    <span class="rotate-180 [writing-mode:vertical-rl]">LOG</span>
    <span
      v-if="hasNews"
      class="absolute top-2 size-2 rounded-full bg-error"
      title="Something went wrong"
    />
  </button>

  <aside
    v-else
    class="relative flex shrink-0 flex-col border-s border-default bg-default"
    :style="{ width: `${width}px` }"
    aria-label="Log"
  >
    <div
      class="absolute inset-y-0 -left-1 z-10 w-2 cursor-ew-resize touch-none hover:bg-accented/60"
      title="Drag to resize. Double-click for the normal width"
      data-log-resize
      @pointerdown.prevent="onResizeStart"
      @pointermove="onResize"
      @pointerup="resizing = null"
      @pointercancel="resizing = null"
      @dblclick="savedWidth = WIDTH.start"
    />
    <header class="flex items-center gap-0.5 border-b border-default py-1 ps-3 pe-1">
      <h2 class="flex-1 text-sm font-medium">
        Log
      </h2>
      <UButton
        :icon="closesAll ? 'i-lucide-unfold-vertical' : 'i-lucide-fold-vertical'"
        size="xs"
        color="neutral"
        variant="ghost"
        :title="closesAll ? 'Open all function calls' : 'Close all function calls'"
        :aria-label="closesAll ? 'Open all function calls' : 'Close all function calls'"
        :disabled="!lines.length"
        @click="toggleAll"
      />
      <UButton
        :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
        size="xs"
        color="neutral"
        variant="ghost"
        title="Copy"
        aria-label="Copy"
        :disabled="!lines.length"
        @click="copyAll"
      />
      <UButton
        icon="i-lucide-trash-2"
        size="xs"
        color="neutral"
        variant="ghost"
        title="Clear"
        aria-label="Clear"
        :disabled="!lines.length"
        @click="emit('clear')"
      />
      <UButton
        icon="i-lucide-panel-right-close"
        size="xs"
        color="neutral"
        variant="ghost"
        title="Close (L)"
        aria-label="Close the log"
        @click="isOpen = false"
      />
    </header>

    <p
      v-if="!lines.length"
      class="absolute inset-x-0 top-1/2 px-4 text-center text-sm text-dimmed"
    >
      {{ isAvailable ? 'Nothing has run yet' : 'Spaces only run on Windows' }}
    </p>

    <div
      ref="list"
      class="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
      data-log
      @scroll.passive="onScroll"
    >
      <div
        class="relative w-full"
        :style="{ height: `${virtualizer.getTotalSize()}px` }"
      >
        <div
          v-for="{ line, took, about, key, start, node, title, isOpen: isCallOpen, color, icon } in rows"
          :key="String(key)"
          class="absolute inset-x-0 top-0 flex items-center gap-1.5 px-2 text-xs"
          :class="[color, { 'cursor-pointer hover:bg-elevated': node, 'border-b border-default': line.kind === 'end' }]"
          :style="{ height: `${ROW}px`, transform: `translateY(${start}px)` }"
          :title="about"
          @click="node && emit('pick', line.node!)"
        >
          <span class="shrink-0 font-mono text-[11px] text-dimmed">{{ timeOf(line.at) }}</span>
          <span
            class="w-[6ch] shrink-0 font-mono text-[11px] whitespace-pre text-muted"
            data-took
          >{{ took }}</span>
          <!-- A line down from the arrow of each call around it. -->
          <span
            v-if="line.depth"
            class="flex h-full shrink-0"
          >
            <span
              v-for="level in Math.min(line.depth, MAX_LEVELS)"
              :key="level"
              class="ms-1.5 w-2 border-s border-accented"
              data-level
            />
          </span>
          <button
            v-if="isCallOpen !== undefined"
            type="button"
            class="-me-1 size-3.5 shrink-0 cursor-pointer rounded-sm hover:bg-accented"
            :aria-label="isCallOpen ? 'Close the call' : 'Open the call'"
            :aria-expanded="isCallOpen"
            @click.stop="toggle(line.number, start)"
          >
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 transition-transform"
              :class="{ 'rotate-90': isCallOpen }"
            />
          </button>
          <UIcon
            :name="icon"
            class="size-3.5 shrink-0"
          />
          <span
            v-if="title"
            class="min-w-0 truncate"
            :class="{ 'text-default': line.level === 'info' }"
          >{{ title }}</span>
          <!-- The name gives way first, since the result is what you look for. -->
          <span
            class="truncate"
            :class="title ? 'max-w-3/5 shrink-0' : 'min-w-0'"
          >{{ resultOf(line) }}</span>
        </div>
      </div>
    </div>

    <UButton
      v-if="!isAtEnd && lines.length"
      :label="newCount ? `Jump to latest (${newCount.toLocaleString('en')} new)` : 'Jump to latest'"
      icon="i-lucide-arrow-down"
      size="xs"
      class="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-lg"
      @click="jumpToEnd"
    />
  </aside>
</template>
