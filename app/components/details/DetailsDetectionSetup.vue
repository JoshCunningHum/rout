<script setup lang="ts">
import type { SelectItem } from '@nuxt/ui'
import type { ScreenshotSource } from '~/composables/use-detection'
import type { Values } from '~/lib/formula/evaluate'
import { readRegion } from '~/lib/nodes/coordinates'
import { escapePattern, isInside, isReady, placeText, placeVariables, regionFrom, regionOf, regionOn, testOf, toleranceFor, usedValues, type DetectionAnswer, type DetectionNode } from '~/lib/nodes/detection'
import { definitionOf, nodeTitle } from '~/lib/nodes/registry'
import { draft, formulaText, screenText } from '~/lib/nodes/values'
import type { PickBox } from '~/lib/picker/geometry'

// Where to look and what to find, drawn on a screenshot. See docs/design/detection.md, Setting one up.
const props = defineProps<{ node: DetectionNode }>()
const details = useDetails()
const open = ref(false)

const { screens, refreshScreens } = useScreens()
const { busy, take, test, read } = useDetection()
const { windows, refreshWindows } = useScreenPicker()

const screenshot = computed(() => details.state.screenshot)
const known = computed(() => readRegion(formulaText(props.node.region)))
// What the variables had at the last test. Until then, it's what they start with.
const current = shallowRef<Values | null>(null)
const region = computed(() => {
  if (!screenshot.value) return null
  if (known.value) return regionOn(screenshot.value.shot, known.value)
  try {
    return regionOn(screenshot.value.shot, regionOf(props.node, details.state.readable, current.value ?? {}))
  } catch {
    // Testing says what is wrong with it.
    return null
  }
})
const target = computed(() => screenshot.value ? props.node.target ?? null : null)
const active = ref<'region' | 'target'>('region')
const isOutside = computed(() => known.value && region.value && target.value && !isInside(target.value, region.value))

// Also in the form behind this dialog.
const fields = computed(() => definitionOf(props.node.kind).fields.filter(({ path }) => ['tolerance', 'text', 'matchCase'].includes(path)))

// Taking one

const sourceId = ref('screen:main')
const sources = computed<SelectItem[]>(() => [
  ...screens.value.map(name => ({ value: `screen:${name}`, label: screenText(name), icon: 'i-lucide-monitor' })),
  ...windows.value.map(({ id, app, title }) => ({ value: `window:${id}`, label: title && title !== app ? `${app}: ${title}` : app, icon: 'i-lucide-app-window' }))
])

watch(open, async (isOpen) => {
  if (!isOpen) return
  current.value = null
  active.value = region.value ? 'target' : 'region'
  await Promise.all([refreshScreens(), refreshWindows()])
  // What the last one was taken from, if it's still there.
  const last = screenshot.value?.source
  const window = windows.value.find(({ app }) => app === last)
  if (last && screens.value.includes(last)) sourceId.value = `screen:${last}`
  else if (window) sourceId.value = `window:${window.id}`
})

async function takeOne(onKey = false) {
  const [kind, id] = [sourceId.value.slice(0, 6), sourceId.value.slice(7)]
  const window = windows.value.find(window => String(window.id) === id)
  const source: ScreenshotSource = kind === 'window'
    ? { source: 'window', windowId: Number(id), app: window?.app ?? '' }
    : { source: onKey ? 'key' : 'screens', screen: id }
  const taken = await take(source)
  if (taken) details.edit({ type: 'addScreenshot', id: props.node.id, screenshot: taken })
}

// Drawing

function edit(values: { path: string, value: unknown }[]) {
  details.edit({ type: 'fields', id: props.node.id, values })
}

function setRegion(box: PickBox) {
  edit([{ path: 'region', value: draft(regionFrom(screenshot.value!.shot, box, formulaText(props.node.region))) }])
  if (!target.value) active.value = 'target'
}

// Shown while its text is being read.
const reading = shallowRef<PickBox | null>(null)
let lastRead = ''

async function setTarget(box: PickBox, isNew: boolean) {
  if (props.node.kind === 'detectImage') return edit([{ path: 'target', value: box }])
  reading.value = box
  const text = await read(screenshot.value!.id, box)
  reading.value = null
  // Moving the box a bit doesn't undo corrections to the text.
  const before = formulaText(props.node.text)
  const pattern = text && escapePattern(text)
  const fills = pattern && (isNew || !before || before === lastRead)
  if (fills) lastRead = pattern
  edit([
    { path: 'target', value: box },
    ...(fills ? [{ path: 'text', value: { kind: 'literal', type: 'text', value: pattern } }] : [])
  ])
}

// Variables on the screenshot

const ticked = useLocalStorage<Record<string, string[]>>('rout:shown-variables', {})
const tickedHere = computed({
  get: () => ticked.value[details.state.spaceId ?? ''] ?? [],
  set: ids => ticked.value = { ...ticked.value, [details.state.spaceId ?? '']: ids }
})
const running = useRunningValues(() => open.value && details.state.isRunning ? details.state.spaceId : undefined)
const placed = computed(() => screenshot.value ? placeVariables(screenshot.value.shot, details.state.readable, running.value ?? {}) : [])
const shownPlaces = computed(() => !running.value ? [] : placed.value.flatMap(({ id, place }) => place && tickedHere.value.includes(id) ? [place] : []))

// Testing

const answer = shallowRef<DetectionAnswer | null>(null)
// Why it can't be tested with these values.
const mistake = ref('')
// What it was tested with.
const notes = ref<string[]>([])
function forget() {
  answer.value = null
  mistake.value = ''
  notes.value = []
}
watch(() => props.node, forget)

async function testNow() {
  forget()
  const { node } = props
  const { readable: variables, spaceId } = details.state
  const found = await test(spaceId, (values) => {
    current.value = values
    notes.value = usedValues(node, variables, values)
    const plan = testOf(node, variables, values ?? {})
    if (plan.region && !known.value) notes.value.unshift(`Looked ${placeText(plan.region)}`)
    return plan
  }, error => mistake.value = error)
  // It can have changed in the meantime.
  if (node === props.node) answer.value = found
}

const result = computed(() => {
  if (!answer.value) return
  const { found, values: { x, y, score, ms, text } } = answer.value
  const place = x && y ? `(${x}, ${y})` : ''
  return {
    found,
    title: found ? `Found at ${place}` : 'Not found',
    lines: [
      score && (found ? `Score ${score}` : `The closest scores ${score}, at ${place}. A tolerance of ${toleranceFor(Number(score))} would find it.`),
      ms && `Took ${ms} ms`
    ].filter(Boolean),
    text
  }
})
</script>

<template>
  <div class="space-y-2">
    <DetailsTargetPicture
      v-if="node.kind === 'detectImage' && screenshot && target"
      :screenshot="screenshot"
      :target="target"
      @open="open = true"
    />
    <UButton
      label="Set up from a screenshot"
      icon="i-lucide-scan-search"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="outline"
      block
      @click="open = true"
    />
  </div>
  <UModal
    v-model:open="open"
    :title="nodeTitle(node)"
    description="Draw where to look, and what to find in it."
    :ui="{ content: 'h-[calc(100dvh-4rem)] max-w-[calc(100vw-4rem)]', body: 'min-h-0 flex-1' }"
  >
    <template #body>
      <div class="flex h-full flex-col gap-4 sm:flex-row">
        <DetailsScreenshot
          v-if="screenshot"
          :screenshot="screenshot"
          :region="region"
          :is-calculated="!known"
          :target="reading ?? target"
          :active="active"
          :places="shownPlaces"
          class="min-w-0 flex-1"
          @region="setRegion"
          @target="setTarget"
        />
        <UEmpty
          v-else
          icon="i-lucide-camera"
          title="No screenshot yet"
          class="min-w-0 flex-1"
        />

        <div class="shrink-0 space-y-4 overflow-y-auto p-px sm:w-60">
          <UFormField
            label="Taken from"
            size="sm"
          >
            <USelect
              v-model="sourceId"
              :items="sources"
              size="sm"
              class="w-full"
            />
          </UFormField>
          <UFieldGroup class="w-full">
            <UButton
              :label="screenshot ? 'Take again' : 'Take screenshot'"
              icon="i-lucide-camera"
              size="sm"
              color="neutral"
              variant="outline"
              block
              :loading="busy === 'take'"
              :disabled="!!busy"
              @click="takeOne()"
            />
            <UDropdownMenu
              v-if="sourceId.startsWith('screen:')"
              :items="[{ label: 'Wait for the capture key', icon: 'i-lucide-keyboard', kbds: ['ctrl', 'alt', 'F11'], onSelect: () => takeOne(true) }]"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-lucide-chevron-down"
                size="sm"
                color="neutral"
                variant="outline"
                aria-label="Other ways to take it"
                :disabled="!!busy"
              />
            </UDropdownMenu>
          </UFieldGroup>

          <template v-if="screenshot">
            <UTabs
              v-model="active"
              :items="[{ value: 'region', label: 'Where to look' }, { value: 'target', label: 'What to find' }]"
              :content="false"
              size="xs"
              color="neutral"
              aria-label="What to draw"
            />
            <p
              v-if="isOutside"
              class="text-xs text-error"
            >
              What to find is outside where to look.
            </p>
          </template>

          <DetailsField
            v-for="field in fields"
            :key="field.path"
            :node="node"
            :field="field"
          />

          <UButton
            label="Test now"
            icon="i-lucide-play"
            size="sm"
            color="neutral"
            variant="outline"
            block
            :loading="busy === 'test'"
            :disabled="!!busy || !isReady(node)"
            @click="testNow"
          />
          <p
            v-if="!isReady(node)"
            class="text-xs text-muted"
          >
            Draw what to find first
          </p>
          <p
            v-if="mistake"
            class="text-xs text-error"
            role="status"
          >
            {{ mistake }}
          </p>
          <div
            v-if="result"
            class="space-y-1 text-xs text-muted"
            data-result
          >
            <p
              class="text-sm font-medium"
              :class="result.found ? 'text-success' : 'text-error'"
            >
              {{ result.title }}
            </p>
            <p
              v-for="line in result.lines"
              :key="line"
            >
              {{ line }}
            </p>
            <pre
              v-if="result.text"
              class="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono whitespace-pre-wrap text-default"
            >{{ result.text }}</pre>
          </div>
          <p
            v-for="note in notes"
            :key="note"
            class="text-xs wrap-anywhere text-muted"
          >
            {{ note }}
          </p>

          <DetailsShownVariables
            v-if="placed.length"
            v-model="tickedHere"
            :variables="placed"
            :is-running="!!details.state.isRunning"
            :has-values="!!running"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
