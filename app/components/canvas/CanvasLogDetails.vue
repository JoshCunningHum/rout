<script setup lang="ts">
import { factsOf, summaryOf, type LogDetails } from '~/lib/log-details'
import { durationOf, resultOf, timeOf, tookOf, type LogLine, type LogRow } from '~/lib/run-log'

// Everything about the line of the log that is hovered, at its left. Not a dialog, or it would keep the shortcuts of the
// canvas from working.
const props = defineProps<{
  row: LogRow
  // Of the row, and how far the log is from the right of the window.
  top: number
  end: number
  title?: string
  color: string
  icon: string
  iconColor?: string
  lines: LogLine[]
  titleOf: (nodeId: string) => string
  detailsOf: (number: number) => Promise<LogDetails | null>
}>()
const emit = defineEmits<{ goTo: [number: number], view: [picture: NonNullable<LogDetails['picture']>] }>()

// The panel isn't the root, because of the Teleport.
defineOptions({ inheritAttrs: false })

const WIDTH = 400
const PICTURE = { width: WIDTH - 26, height: 260 }
const GAP = 8

const line = computed(() => props.row.line)
const details = shallowRef<LogDetails | null>(null)
watch(() => line.value.number, async (number) => {
  details.value = null
  const found = await props.detailsOf(number)
  if (number === line.value.number) details.value = found
}, { immediate: true })

const facts = computed(() => details.value && factsOf(details.value))
// It often says the same as the only formula.
const summaryText = computed(() => {
  const text = details.value?.summary
  return facts.value?.fields.some(({ written }) => written === text) ? undefined : text
})
const summary = computed(() => summaryOf(props.lines, line.value))
const took = computed(() => tookOf(props.row).trim())

// Inside of the window, also when it gets higher.
const panel = useTemplateRef<HTMLElement>('panel')
const { height } = useElementSize(panel, undefined, { box: 'border-box' })
const { height: windowHeight } = useWindowSize()
const place = computed(() => Math.max(GAP, Math.min(props.top, windowHeight.value - height.value - GAP)))

// Kept out of the rows, which have no room for more than one line.
const result = computed(() => resultOf(line.value))
</script>

<template>
  <Teleport to="body">
    <div
      ref="panel"
      v-bind="$attrs"
      class="fixed z-40 max-h-[calc(100dvh-1rem)] space-y-3 overflow-y-auto rounded-md bg-default p-3 text-xs shadow-lg ring ring-default"
      :style="{ top: `${place}px`, right: `${end + GAP}px`, width: `min(${WIDTH}px, calc(100vw - ${end + 2 * GAP}px))` }"
      role="group"
      aria-label="About this line"
      data-log-details
    >
      <header class="space-y-1">
        <div
          class="flex items-start gap-1.5"
          :class="color"
        >
          <UIcon
            :name="icon"
            class="mt-px size-4 shrink-0"
            :style="{ color: iconColor }"
          />
          <p class="min-w-0 flex-1 text-sm/4.5 wrap-anywhere whitespace-pre-wrap">
            <span
              v-if="title"
              class="me-1.5 font-medium text-highlighted"
            >{{ title }}</span>{{ result }}
          </p>
        </div>
        <p class="font-mono text-[11px] text-dimmed">
          {{ timeOf(line.at, true) }}<template v-if="took">
            · {{ took }}
          </template><template v-if="line.flow">
            · flow {{ line.flow }}
          </template>
        </p>
      </header>

      <button
        v-if="details?.picture"
        type="button"
        class="flex w-full cursor-zoom-in justify-center overflow-hidden rounded-sm bg-muted"
        aria-label="Show the picture in its real size"
        @click="emit('view', details.picture)"
      >
        <CanvasLogPicture
          :picture="details.picture"
          :most="PICTURE"
        />
      </button>
      <p
        v-else-if="details?.isPictureGone"
        class="text-dimmed"
      >
        The picture is gone, since newer ones took its place.
      </p>
      <p
        v-for="note in facts?.notes"
        :key="note"
        class="text-muted"
      >
        {{ note }}
      </p>

      <ul
        v-if="facts?.checks.length"
        class="space-y-1.5"
        data-checks
      >
        <li
          v-for="(check, index) in facts.checks"
          :key="index"
          class="flex items-start gap-1.5"
        >
          <UIcon
            :name="check.holds ? 'i-lucide-check' : 'i-lucide-x'"
            class="mt-px size-3.5 shrink-0"
            :class="check.holds ? 'text-success' : 'text-dimmed'"
            :aria-label="check.holds ? 'Yes' : 'No'"
          />
          <div class="min-w-0 wrap-anywhere">
            <DetailsFormulaText :text="check.written" />
            <DetailsFormulaText
              v-if="check.worked"
              :text="check.worked"
              class="block opacity-70"
            />
          </div>
        </li>
      </ul>

      <dl
        v-if="facts && (facts.fields.length || facts.variables.length || details?.found.match || details?.found.text)"
        class="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5"
      >
        <template
          v-for="(field, index) in facts.fields"
          :key="index"
        >
          <dt class="text-muted">
            {{ field.name }}
          </dt>
          <dd class="max-h-32 overflow-y-auto font-mono whitespace-pre-wrap text-default wrap-anywhere">
            {{ field.value }}
            <DetailsFormulaText
              v-if="field.written"
              :text="field.written"
              class="block opacity-70"
            />
          </dd>
        </template>
        <template v-if="details?.found.match">
          <dt class="text-muted">
            Found text
          </dt>
          <dd class="font-mono whitespace-pre-wrap text-success wrap-anywhere">
            {{ details.found.match }}
          </dd>
        </template>
        <template v-if="details?.found.text">
          <dt class="text-muted">
            All it read
          </dt>
          <dd class="max-h-32 overflow-y-auto font-mono whitespace-pre-wrap text-default wrap-anywhere">
            {{ details.found.text }}
          </dd>
        </template>
        <template
          v-for="variable in facts.variables"
          :key="variable.name"
        >
          <dt class="truncate font-mono text-muted">
            {{ variable.name }}
          </dt>
          <dd class="max-h-32 overflow-y-auto font-mono whitespace-pre-wrap text-default wrap-anywhere">
            <template v-if="variable.before !== undefined">
              <span class="text-muted">{{ variable.before || 'empty' }}</span> →
            </template>{{ variable.value || 'empty' }}
          </dd>
        </template>
      </dl>

      <div
        v-if="summary"
        class="space-y-1.5"
        data-summary
      >
        <p class="text-muted">
          {{ summary.steps.toLocaleString('en') }} {{ summary.steps === 1 ? 'step' : 'steps' }}{{ line.kind === 'call' ? ' inside' : '' }}
        </p>
        <template
          v-for="{ name, found } in [{ name: 'Slowest', found: summary.slowest }, { name: 'Went wrong', found: summary.troubles }]"
          :key="name"
        >
          <div v-if="found.length">
            <p class="text-dimmed">
              {{ name }}
            </p>
            <button
              v-for="other in found"
              :key="other.number"
              type="button"
              class="-mx-1 flex w-[calc(100%+0.5rem)] cursor-pointer gap-2 rounded-sm px-1 py-0.5 text-start hover:bg-elevated"
              :class="{ 'text-warning': other.level === 'warning', 'text-error': other.level === 'error' }"
              @click="emit('goTo', other.number)"
            >
              <span class="shrink-0 font-mono whitespace-pre text-muted">{{ durationOf(other.ms) }}</span>
              <span class="min-w-0 truncate">{{ other.node ? titleOf(other.node) : '' }} <span class="text-muted">{{ other.text }}</span></span>
            </button>
          </div>
        </template>
      </div>

      <footer
        v-if="summaryText || details?.window?.app || details?.window?.title"
        class="space-y-1 border-t border-default pt-2 text-muted"
      >
        <p
          v-if="summaryText"
          class="max-h-20 overflow-hidden wrap-anywhere whitespace-pre-wrap"
        >
          {{ summaryText }}
        </p>
        <p
          v-if="details?.window?.app || details?.window?.title"
          class="flex items-start gap-1.5"
          title="The active window when the line was written"
        >
          <UIcon
            name="i-lucide-app-window"
            class="mt-px size-3.5 shrink-0"
          />
          <span class="min-w-0 wrap-anywhere">{{ [details.window.app, details.window.title].filter(Boolean).join(': ') }}</span>
        </p>
      </footer>
    </div>
  </Teleport>
</template>
