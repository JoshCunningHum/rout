<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual'
import type { LogDetails } from '~/lib/log-details'
import { callsAround, describe, resultOf, searchRows, timeOf, tookOf, visibleRows, type LogLine, type LogRow } from '~/lib/run-log'

// What the space did, at the right of the canvas. Only the rows in view are on the page, so its length doesn't matter.
const props = defineProps<{
  lines: LogLine[]
  // Of a node, or nothing when it was deleted.
  nodeOf: (id: string) => { title: string, icon: string, color: string } | undefined
  // What is behind a line, for when it's hovered.
  detailsOf: (number: number) => Promise<LogDetails | null>
  isAvailable: boolean
  hasNews: boolean
}>()
const emit = defineEmits<{ pick: [nodeId: string], clear: [] }>()
const isOpen = defineModel<boolean>('open', { required: true })

// The line that is shown next to the log, and whether the log followed what is new before that.
const hovered = shallowRef<{ number: number, top: number, wasAtEnd: boolean } | null>(null)

// Every row has the same height, so none has to be measured.
const ROW = 24

// Calls of functions. Closing all of them also counts for the ones that come later.
const closesAll = ref(false)
const others = shallowRef<ReadonlySet<number>>(new Set())
// Read once, since there can be thousands of calls.
const isClosed = computed(() => {
  const [all, except] = [closesAll.value, others.value]
  return (number: number) => all !== except.has(number)
})

const search = ref('')
const isSearching = computed(() => !!search.value.trim())
const visible = computed(() => {
  if (isSearching.value) return searchRows(props.lines, search.value, id => titleOf(id))
  return visibleRows(props.lines, isClosed.value)
})

const titleOf = (id: string) => props.nodeOf(id)?.title ?? 'Deleted node'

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
    // The line that is being looked at stays where it is.
    followOnAppend: !hovered.value,
    scrollEndThreshold: ROW
  }
}))

const rows = computed(() => virtualizer.value.getVirtualItems().flatMap(({ index, key, start }) => {
  const row = visible.value[index]
  if (!row) return []
  return [{ ...lookOf(row), line: row.line, took: tookOf(row), key, start, isOpen: row.isOpen }]
}))

function lookOf({ line, isOpen, inside }: LogRow) {
  const node = line.node ? props.nodeOf(line.node) : undefined
  return {
    node,
    title: line.node && !node ? 'Deleted node' : node?.title,
    color: COLORS[isOpen === false ? inside ?? line.level : line.level],
    icon: iconOf(line, node?.icon),
    iconColor: iconColorOf(line, node?.color)
  }
}

// More would leave no room for the text.
const MAX_LEVELS = 12

function iconOf({ kind, level }: LogLine, icon?: string) {
  if (level === 'error') return 'i-lucide-circle-x'
  if (level === 'warning') return 'i-lucide-triangle-alert'
  if (kind === 'start') return 'i-lucide-play'
  if (kind === 'end') return 'i-lucide-check'
  return icon ?? (kind === 'space' ? 'i-lucide-power' : 'i-lucide-circle-dashed')
}

// Only the icon has the color of its node. Without one, it has the color of the text.
function iconColorOf({ kind, level }: LogLine, color?: string) {
  if (level !== 'info') return
  return kind === 'start' || kind === 'end' ? 'var(--ui-success)' : color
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
watch(isOpen, () => {
  isAtEnd.value = true
  search.value = ''
  hide()
})

// Hovering. The lines don't move while one is shown, and follow again after that.

// Before it goes away, so the mouse can reach it.
const HIDE_DELAY = 250
const hoveredRow = computed(() => {
  const { number } = hovered.value ?? {}
  if (number === undefined) return
  // They are in order.
  const rows = visible.value
  let [from, to] = [0, rows.length]
  while (from < to) {
    const middle = (from + to) >> 1
    if (rows[middle]!.line.number < number) from = middle + 1
    else to = middle
  }
  return rows[from]?.line.number === number ? rows[from] : undefined
})
watch(hoveredRow, (row) => {
  if (!row) hide()
})

let timer: ReturnType<typeof setTimeout> | undefined
let pointer = { x: 0, y: 0 }
function wait(ms: number, then: () => void) {
  clearTimeout(timer)
  timer = setTimeout(then, ms)
}
onScopeDispose(() => clearTimeout(timer))

function showAtPointer() {
  const { top } = list.value!.getBoundingClientRect()
  const index = Math.floor((pointer.y - top + list.value!.scrollTop) / ROW)
  const row = visible.value[index]
  if (!row) return hide()
  // It can still be on its way to the end, which would go on for a moment.
  if (!hovered.value) virtualizer.value.scrollToOffset(list.value!.scrollTop)
  hovered.value = { number: row.line.number, top: top + index * ROW - list.value!.scrollTop, wasAtEnd: hovered.value?.wasAtEnd ?? isAtEnd.value }
}
function hide() {
  clearTimeout(timer)
  if (!hovered.value) return
  const { wasAtEnd } = hovered.value
  hovered.value = null
  if (wasAtEnd && isOpen.value) void nextTick(jumpToEnd)
}
function onHover({ clientX: x, clientY: y, buttons, pointerType }: PointerEvent) {
  // New lines that move under the mouse also send this, and the scrollbar isn't a line.
  if ((x === pointer.x && y === pointer.y) || buttons || pointerType === 'touch') return
  pointer = { x, y }
  if (x - list.value!.getBoundingClientRect().left > list.value!.clientWidth) return leave()
  clearTimeout(timer)
  showAtPointer()
}
// Without going back to the end, since something else scrolls it.
function drop() {
  clearTimeout(timer)
  hovered.value = null
}
// Held still, it gets longer without being scrolled.
watch(lastNumber, () => {
  if (hovered.value) void nextTick(onScroll)
})
const stay = () => clearTimeout(timer)
const leave = () => wait(HIDE_DELAY, hide)

function goToLine(number: number) {
  const index = visible.value.findLastIndex(({ line }) => line.number <= number)
  drop()
  void nextTick(() => virtualizer.value.scrollToIndex(index, { align: 'center' }))
  marked.value = visible.value[index]?.line.number ?? 0
}
const marked = refAutoReset(0, 1500)

// Searching. Picking a result goes to its place in the whole log.

// The first line in view before it, or nothing at the end, to go back there when nothing was picked.
let before: number | undefined
watch(isSearching, (isSearching) => {
  if (isSearching) before = isAtEnd.value ? undefined : visibleRows(props.lines, isClosed.value)[Math.round(list.value!.scrollTop / ROW)]?.line.number
}, { flush: 'sync' })
// What was found last is the newest.
watch(search, async () => {
  if (!isSearching.value) return
  drop()
  await nextTick()
  jumpToEnd()
  onScroll()
})

async function endSearch() {
  const wasSearching = isSearching.value
  search.value = ''
  if (!wasSearching) return
  drop()
  await nextTick()
  const index = before === undefined ? -1 : visible.value.findIndex(({ line }) => line.number >= before!)
  if (index < 0) jumpToEnd()
  else virtualizer.value.scrollToIndex(index, { align: 'start' })
}

function goToResult(number: number) {
  // It can be inside of closed calls.
  const changed = new Set(others.value)
  for (const call of callsAround(props.lines, number)) {
    if (closesAll.value) changed.add(call)
    else changed.delete(call)
  }
  others.value = changed
  search.value = ''
  goToLine(number)
}

function onPick({ number, node }: LogLine) {
  if (isSearching.value) goToResult(number)
  else if (node && props.nodeOf(node)) emit('pick', node)
}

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

const viewed = shallowRef<LogDetails['picture'] | null>(null)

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
        :disabled="!lines.length || isSearching"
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
    <div class="border-b border-default p-1.5">
      <UInput
        v-model="search"
        icon="i-lucide-search"
        size="sm"
        placeholder="Search the log"
        aria-label="Search the log"
        class="w-full"
        @keydown.esc.stop.prevent="endSearch"
      >
        <template
          v-if="search"
          #trailing
        >
          <UButton
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="link"
            class="p-0"
            aria-label="Stop searching"
            @click="endSearch"
          />
        </template>
      </UInput>
    </div>

    <p
      v-if="!lines.length || !visible.length"
      class="absolute inset-x-0 top-1/2 px-4 text-center text-sm text-dimmed"
    >
      {{ lines.length ? 'Nothing found' : isAvailable ? 'Nothing has run yet' : 'Spaces only run on Windows' }}
    </p>

    <div
      ref="list"
      class="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
      data-log
      @scroll.passive="onScroll"
      @wheel.passive="drop"
      @pointermove="onHover"
      @pointerdown="drop"
      @pointerleave="leave"
    >
      <div
        class="relative w-full"
        :style="{ height: `${virtualizer.getTotalSize()}px` }"
      >
        <div
          v-for="{ line, took, key, start, node, title, isOpen: isCallOpen, color, icon, iconColor } in rows"
          :key="String(key)"
          class="absolute inset-x-0 top-0 flex items-center gap-1.5 px-2 text-xs"
          :class="[color, { 'cursor-pointer hover:bg-elevated': node || isSearching, 'border-b border-default': line.kind === 'end', 'bg-elevated': hovered?.number === line.number, 'bg-accented': marked === line.number }]"
          :style="{ height: `${ROW}px`, transform: `translateY(${start}px)` }"
          @click="onPick(line)"
        >
          <span class="shrink-0 font-mono text-[11px] text-dimmed">{{ timeOf(line.at) }}</span>
          <span
            class="w-[6ch] shrink-0 font-mono text-[11px] whitespace-pre text-muted"
            data-took
          >{{ took }}</span>
          <!-- A line down from the arrow of each call around it. -->
          <span
            v-if="line.depth && !isSearching"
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
            :style="{ color: iconColor }"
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
      :label="newCount && !isSearching ? `Jump to latest (${newCount.toLocaleString('en')} new)` : 'Jump to latest'"
      icon="i-lucide-arrow-down"
      size="xs"
      class="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-lg"
      @click="drop(), jumpToEnd()"
    />
    <CanvasLogDetails
      v-if="hovered && hoveredRow"
      :row="hoveredRow"
      :top="hovered.top"
      :end="width"
      v-bind="lookOf(hoveredRow)"
      :lines="lines"
      :title-of="titleOf"
      :details-of="detailsOf"
      @pointerenter="stay"
      @pointerleave="leave"
      @go-to="isSearching ? goToResult($event) : goToLine($event)"
      @view="viewed = $event"
    />
    <UModal
      :open="!!viewed"
      title="What was on the screen"
      :ui="{ content: 'max-w-[calc(100vw-4rem)] w-fit', body: 'overflow-auto' }"
      @update:open="viewed = null"
    >
      <template #body>
        <CanvasLogPicture
          v-if="viewed"
          :picture="viewed"
        />
      </template>
    </UModal>
  </aside>
</template>
