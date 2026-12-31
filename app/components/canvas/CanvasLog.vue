<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual'
import { describe, resultOf, timeOf, type LogLine } from '~/lib/run-log'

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

const list = useTemplateRef<HTMLElement>('list')
const virtualizer = useVirtualizer(computed(() => {
  const { lines } = props
  return {
    count: lines.length,
    getScrollElement: () => list.value,
    estimateSize: () => ROW,
    getItemKey: (index: number) => lines[index]?.number ?? index,
    overscan: 10,
    anchorTo: 'end' as const,
    followOnAppend: true,
    scrollEndThreshold: ROW
  }
}))

const rows = computed(() => virtualizer.value.getVirtualItems().flatMap(({ index, key, start }) => {
  const line = props.lines[index]
  if (!line) return []
  const node = line.node ? props.nodeOf(line.node) : undefined
  const title = line.node && !node ? 'Deleted node' : node?.title
  return [{ line, key, start, node, title, icon: iconOf(line, node?.icon) }]
}))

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

const { copy, copied } = useClipboard({ legacy: true })
const copyAll = () => copy(props.lines.map(line => describe(line, line.node ? props.nodeOf(line.node)?.title : undefined)).join('\n'))
</script>

<template>
  <button
    v-if="!isOpen"
    type="button"
    class="relative flex w-7 shrink-0 cursor-pointer items-center justify-center border-s border-default bg-default text-xs font-medium tracking-wider text-muted hover:bg-elevated hover:text-default"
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
    class="relative flex w-80 shrink-0 flex-col border-s border-default bg-default"
    aria-label="Log"
  >
    <header class="flex items-center gap-0.5 border-b border-default py-1 ps-3 pe-1">
      <h2 class="flex-1 text-sm font-medium">
        Log
      </h2>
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
        title="Close"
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
          v-for="{ line, key, start, node, title, icon } in rows"
          :key="String(key)"
          class="absolute inset-x-0 top-0 flex items-center gap-1.5 px-2 text-xs"
          :class="[COLORS[line.level], { 'cursor-pointer hover:bg-elevated': node, 'border-b border-default': line.kind === 'end' }]"
          :style="{ height: `${ROW}px`, transform: `translateY(${start}px)` }"
          :title="describe(line, title)"
          @click="node && emit('pick', line.node!)"
        >
          <span class="shrink-0 text-dimmed tabular-nums">{{ timeOf(line.at) }}</span>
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
