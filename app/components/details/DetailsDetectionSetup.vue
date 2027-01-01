<script setup lang="ts">
import type { SelectItem } from '@nuxt/ui'
import type { ScreenshotSource } from '~/composables/use-detection'
import type { Values } from '~/lib/formula/evaluate'
import { getPath } from '~/lib/editor/paths'
import { readRegion } from '~/lib/nodes/coordinates'
import { eachOf, escapePattern, isInside, missingIn, placeText, placeVariables, positionFrom, regionFrom, regionOf, regionOn, setupIndex, setupsOf, testOf, toleranceFor, usedValues, type DetectionAnswer } from '~/lib/nodes/detection'
import { definitionOf, nodeTitle, soughtNames } from '~/lib/nodes/registry'
import { findOf, isAtPoint, soughtIn, type DetectionNode } from '~/lib/nodes/sought'
import { draft, formulaText, screenText } from '~/lib/nodes/values'
import type { PickBox, Point } from '~/lib/picker/geometry'
import type { ScreenshotSetup, Value } from '~/types/space'

// Where to look and what to find, drawn on a screenshot. See docs/design/detection.md, Setting one up.
const props = defineProps<{ node: DetectionNode }>()
const details = useDetails()
const open = ref(false)

const { screens, refreshScreens } = useScreens()
const { busy, take, test, read } = useDetection()
const { windows, refreshWindows } = useScreenPicker()

// The images, texts or pixels. One of them is set up at a time.
const { rows, set, add, remove, move } = useBranchRows(() => props.node)
const sought = computed(() => soughtIn(props.node))
const WORDS = { image: { label: 'Image', add: 'Add an image' }, text: { label: 'Text', add: 'Add a text' }, pixel: { label: 'Pixel', add: 'Add a pixel' } }
const words = computed(() => WORDS[sought.value])
// A pixel at one place, so there is no area to draw.
const isPoint = computed(() => isAtPoint(props.node))
const names = computed(() => soughtNames(props.node))
const chosenId = ref('')
const chosen = computed(() => Math.max(0, rows.value.findIndex(({ id }) => id === chosenId.value)))
const itemFields = (index: number) => definitionOf(props.node.kind).itemFields!(props.node)[index]?.fields ?? []

const screenshotOf = ({ screenshotId }: ScreenshotSetup) => details.state.screenshots.find(({ id }) => id === screenshotId)
const setup = computed<ScreenshotSetup>(() => setupsOf(props.node)[setupIndex(props.node, chosen.value)]!)
const pictures = computed(() => {
  const find = findOf(props.node)
  return find.kind === 'detectImage' ? find.images.map(image => ({ screenshot: screenshotOf(image), target: image.target })) : []
})

function openFor(id: string) {
  chosenId.value = id
  open.value = true
}

function addOne() {
  chosenId.value = add()
  active.value = 'target'
}

const screenshot = computed(() => screenshotOf(setup.value))
const known = computed(() => isPoint.value ? undefined : readRegion(formulaText(props.node.region)))
// What the variables had at the last test. Until then, it's what they start with.
const current = shallowRef<Values | null>(null)
// A point is an area of one pixel.
const place = computed(() => {
  if (!screenshot.value) return null
  if (known.value) return regionOn(screenshot.value.shot, known.value)
  try {
    return regionOn(screenshot.value.shot, regionOf(props.node, details.state.readable, current.value ?? {}))
  } catch {
    // Testing says what is wrong with it.
    return null
  }
})
const region = computed(() => isPoint.value ? null : place.value)
const target = computed(() => screenshot.value && sought.value !== 'pixel' ? setup.value.target ?? null : null)
const active = ref<'region' | 'target'>('region')
const isOutside = computed(() => known.value && region.value && target.value && !isInside(target.value, region.value))

// Also in the form behind this dialog.
const fields = computed(() => [
  ...itemFields(chosen.value),
  ...definitionOf(props.node.kind).fields.filter(({ path, when }) => ['matchCase', 'where', 'at'].includes(path) && (when?.(props.node) ?? true))
])

// Taking one

const sourceId = ref('screen:main')
const sources = computed<SelectItem[]>(() => [
  ...screens.value.map(name => ({ value: `screen:${name}`, label: screenText(name), icon: 'i-lucide-monitor' })),
  ...windows.value.map(({ id, app, title }) => ({ value: `window:${id}`, label: title && title !== app ? `${app}: ${title}` : app, icon: 'i-lucide-app-window' }))
])

watch(open, async (isOpen) => {
  if (!isOpen) return
  current.value = null
  active.value = region.value || isPoint.value ? 'target' : 'region'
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
  if (taken) details.edit({ type: 'addScreenshot', id: props.node.id, screenshot: taken, index: setupIndex(props.node, chosen.value) })
}

// Drawing

function edit(values: { path: string, value: unknown }[]) {
  details.edit({ type: 'fields', id: props.node.id, values })
}

function setRegion(box: PickBox) {
  edit([{ path: 'region', value: draft(regionFrom(screenshot.value!.shot, box, formulaText(props.node.region))) }])
  if (sought.value === 'pixel' ? !colorOf(chosen.value) : !target.value) active.value = 'target'
}

const colorOf = (index: number) => formulaText(getPath(props.node, `pixels.${index}.color`) as Value | undefined).trim()
// Where the color of each pixel was taken from, while this is open.
const takenAt = ref<Record<string, Point>>({})
const pixel = computed(() => {
  if (sought.value !== 'pixel' || !screenshot.value) return null
  if (isPoint.value) return place.value && { x: place.value.left, y: place.value.top }
  return takenAt.value[rows.value[chosen.value]!.id] ?? null
})

function setPixel(at: Point, color: string) {
  takenAt.value[rows.value[chosen.value]!.id] = at
  const before = formulaText('at' in props.node ? props.node.at : undefined)
  const text = positionFrom(screenshot.value!.shot, at, before)
  edit([
    { path: `pixels.${chosen.value}.color`, value: draft(color) },
    // The picture belongs to the old place.
    ...(isPoint.value && text !== before ? [{ path: 'at', value: draft(text) }, { path: 'pictures', value: undefined }] : [])
  ])
}
watch(() => setup.value.screenshotId, () => takenAt.value = {})

// Shown while its text is being read.
const reading = shallowRef<PickBox | null>(null)
let lastRead = ''

async function setTarget(box: PickBox, isNew: boolean) {
  if (sought.value === 'image') return edit([{ path: `images.${chosen.value}.target`, value: box }])
  const { path } = itemFields(chosen.value)[0]!
  reading.value = box
  const text = await read(screenshot.value!.id, box)
  reading.value = null
  // Moving the box a bit doesn't undo corrections to the text.
  const before = formulaText(getPath(props.node, path) as Value | undefined)
  const pattern = text && escapePattern(text)
  const fills = pattern && (isNew || !before || before === lastRead)
  if (fills) lastRead = pattern
  edit([
    { path: 'target', value: box },
    ...(fills ? [{ path, value: { kind: 'literal', type: 'text', value: pattern } }] : [])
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
    const plan = testOf(node, variables, values ?? {}, details.state.capture)
    if (plan.region && !known.value && !isPoint.value) notes.value.unshift(`Looked ${placeText(plan.region)}`)
    return plan
  }, error => mistake.value = error)
  // It can have changed in the meantime.
  if (node === props.node) answer.value = found
}

const result = computed(() => {
  if (!answer.value) return
  const { found, values: { x, y, ms, text, which, capture, capturems, instead } } = answer.value
  const name = names.value.length > 1 && which ? names.value[Number(which)] : undefined
  const way = capture === 'duplication' ? 'Desktop Duplication' : 'the standard way'
  return {
    found,
    title: found ? `${name ? `${name} found` : 'Found'} at (${x}, ${y})` : 'Not found',
    // Every one of them, also those that come after the one that counts.
    items: eachOf(answer.value).map((item, index) => ({
      name: names.value[index] ?? '',
      found: item.found,
      // The first one in the list that is there.
      counts: found && Number(which ?? 0) === index,
      result: item.score === undefined ? item.found ? 'Found' : 'Not found' : `${item.score}%`,
      about: [
        item.at && `at (${item.at.join(', ')})`,
        !item.found && item.score !== undefined && `a tolerance of ${toleranceFor(item.score)} would find it`
      ].filter(Boolean).join(', '),
      text: names.value.length > 1 ? item.text : undefined
    })),
    lines: [
      ms && `Took ${ms} ms${capturems ? `, ${capturems} ms of it for the picture, by ${way}` : ''}`,
      instead && `Desktop Duplication can't be used: ${instead}`
    ].filter(Boolean),
    text
  }
})
</script>

<template>
  <div class="space-y-3">
    <div
      v-for="(row, index) in rows"
      :key="row.id"
      :class="rows.length > 1 ? 'space-y-1.5 rounded-md p-2 ring ring-default' : 'space-y-2'"
      :data-sought="row.id"
    >
      <div
        v-if="rows.length > 1"
        class="flex items-center gap-0.5"
      >
        <DetailsText
          :value="row.label"
          :placeholder="row.placeholder"
          variant="none"
          aria-label="Name"
          @edit="set(index, 'label', $event || undefined, true)"
        />
        <UButton
          icon="i-lucide-arrow-up"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Check earlier"
          :disabled="index === 0"
          @click="move(index, index - 1)"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove"
          @click="remove(index)"
        />
      </div>
      <template v-if="sought === 'image'">
        <DetailsTargetPicture
          v-if="pictures[index]?.screenshot && pictures[index].target"
          :screenshot="pictures[index].screenshot"
          :target="pictures[index].target"
          @open="openFor(row.id)"
        />
        <UButton
          v-else-if="rows.length > 1"
          label="Draw what to find"
          icon="i-lucide-scan-search"
          size="sm"
          color="neutral"
          variant="soft"
          block
          @click="openFor(row.id)"
        />
      </template>
      <DetailsField
        v-for="field in itemFields(index)"
        :key="field.path"
        :node="node"
        :field="field"
      />
    </div>
    <UButton
      :label="words.add"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="add()"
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
    :description="sought === 'pixel' ? 'Click the color to look for.' : 'Draw where to look, and what to find in it.'"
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
          :picks-color="sought === 'pixel'"
          :pixel="pixel"
          class="min-w-0 flex-1"
          @region="setRegion"
          @target="setTarget"
          @pixel="setPixel"
        />
        <UEmpty
          v-else
          icon="i-lucide-camera"
          title="No screenshot yet"
          class="min-w-0 flex-1"
        />

        <div class="shrink-0 space-y-4 overflow-y-auto p-px sm:w-60">
          <UFormField
            :label="words.label"
            size="sm"
          >
            <div class="flex gap-1">
              <USelect
                :model-value="rows[chosen]!.id"
                :items="rows.map(({ id }, index) => ({ value: id, label: names[index] }))"
                size="sm"
                class="min-w-0 flex-1"
                :aria-label="`The ${words.label.toLowerCase()} to set up`"
                @update:model-value="chosenId = $event"
              />
              <UButton
                icon="i-lucide-plus"
                size="sm"
                color="neutral"
                variant="outline"
                :aria-label="words.add"
                @click="addOne"
              />
            </div>
          </UFormField>
          <UFormField
            label="Name"
            size="sm"
          >
            <DetailsText
              :key="rows[chosen]!.id"
              :value="rows[chosen]!.label"
              :placeholder="names[chosen]"
              @edit="set(chosen, 'label', $event || undefined, true)"
            />
          </UFormField>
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
              v-if="!isPoint"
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
            :disabled="!!busy || !!missingIn(node)"
            @click="testNow"
          />
          <p
            v-if="missingIn(node)"
            class="text-xs text-muted"
          >
            {{ missingIn(node) }}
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
            <ul
              v-if="result.items.length"
              class="space-y-1"
            >
              <li
                v-for="(item, index) in result.items"
                :key="index"
                class="rounded-md px-2 py-1 ring"
                :class="item.counts ? 'bg-success/10 ring-success/50' : item.found ? 'ring-success/50' : 'ring-default'"
                :data-item="item.found"
              >
                <div class="flex items-center gap-1.5">
                  <UIcon
                    :name="item.found ? 'i-lucide-check' : 'i-lucide-x'"
                    class="size-3.5 shrink-0"
                    :class="item.found ? 'text-success' : 'text-dimmed'"
                  />
                  <span class="min-w-0 flex-1 truncate text-default">{{ item.name }}</span>
                  <span
                    class="font-mono"
                    :class="item.found && 'text-success'"
                  >{{ item.result }}</span>
                </div>
                <p v-if="item.about">
                  {{ item.about }}
                </p>
                <p
                  v-if="item.text"
                  class="truncate font-mono text-default"
                  :title="item.text"
                >
                  {{ item.text }}
                </p>
              </li>
            </ul>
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
