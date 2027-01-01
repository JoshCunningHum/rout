<script setup lang="ts">
import type { PlaceOnShot, Screenshot } from '~/lib/nodes/detection'
import { boxBetween, clamp, moveBox, resizeBox, shiftBox, type PickBox, type Point } from '~/lib/picker/geometry'

// A screenshot with where to look and what to find. Only the active one of the two can be changed.
const props = defineProps<{
  screenshot: Screenshot
  region: PickBox | null
  // The region comes from variables, so it can be somewhere else later. It's only shown, and drawing replaces it.
  isCalculated?: boolean
  target: PickBox | null
  // Variables, only to look at.
  places?: PlaceOnShot[]
  active: 'region' | 'target'
  // What to find is the color of a pixel, so it's clicked instead of drawn.
  picksColor?: boolean
  // Where that is.
  pixel?: Point | null
}>()
const emit = defineEmits<{
  region: [box: PickBox]
  // `isNew` when it was drawn, rather than moved or resized.
  target: [box: PickBox, isNew: boolean]
  pixel: [at: Point, color: string]
}>()

const shot = computed(() => props.screenshot.shot)

// The picture

const { picture, failure } = useScreenshotPicture(() => props.screenshot.id)
const url = useObjectUrl(picture)

// Zooming. `scale` is CSS px per pixel of the picture.

const MAX_SCALE = 8
const view = useTemplateRef<HTMLElement>('view')
const stage = useTemplateRef<HTMLElement>('stage')
const { width, height } = useElementSize(view)
const fit = computed(() => Math.min(1, width.value / shot.value.width, height.value / shot.value.height))
const zoom = ref(1)
const scale = computed(() => fit.value * zoom.value)
watch(() => props.screenshot.id, () => zoom.value = 1)

// What is at this place stays there. The middle when missing.
async function zoomBy(factor: number, at?: MouseEvent) {
  if (!view.value || !stage.value || !fit.value) return
  const frame = view.value.getBoundingClientRect()
  const x = at?.clientX ?? frame.left + frame.width / 2
  const y = at?.clientY ?? frame.top + frame.height / 2
  const before = stage.value.getBoundingClientRect()
  const old = scale.value
  zoom.value = clamp(zoom.value * factor, 1, MAX_SCALE / fit.value)
  const grown = scale.value / old
  await nextTick()
  const after = stage.value.getBoundingClientRect()
  view.value.scrollLeft += after.left + (x - before.left) * grown - x
  view.value.scrollTop += after.top + (y - before.top) * grown - y
}

function onWheel(event: WheelEvent) {
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  void zoomBy(Math.exp(-event.deltaY / 200), event)
}

// Panning, with Space held down like on the canvas

const isSpaceDown = useSpaceDown(view)
let panning: Point | null = null
const isPanning = ref(false)

function onPanStart(event: PointerEvent) {
  if (!isSpaceDown.value || event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  view.value!.setPointerCapture(event.pointerId)
  panning = { x: event.clientX, y: event.clientY }
  isPanning.value = true
}
function onPan(event: PointerEvent) {
  if (!panning || !view.value) return
  view.value.scrollLeft -= event.clientX - panning.x
  view.value.scrollTop -= event.clientY - panning.y
  panning = { x: event.clientX, y: event.clientY }
}
function onPanEnd() {
  panning = null
  isPanning.value = false
}

// Inside of the picture, also when the place is at an edge of it.
function labelStyle({ box, isPoint }: PlaceOnShot) {
  const top = Math.max(0, box.top) * scale.value
  return {
    left: `${Math.max(0, box.left) * scale.value + (isPoint ? 8 : 0)}px`,
    top: `${isPoint ? top + 4 : top < 18 ? top : top - 18}px`
  }
}

// Drawing, moving and resizing

const whole = computed<PickBox>(() => ({ left: 0, top: 0, right: shot.value.width, bottom: shot.value.height }))
// What to find is always inside where to look.
const limits = computed(() => props.active === 'target' && props.region && !props.isCalculated ? props.region : whole.value)

async function pickColor(event: MouseEvent) {
  if (!picture.value || !stage.value) return
  const { left, top } = stage.value.getBoundingClientRect()
  const x = clamp(Math.floor((event.clientX - left) / scale.value), 0, shot.value.width - 1)
  const y = clamp(Math.floor((event.clientY - top) / scale.value), 0, shot.value.height - 1)
  // Without its color profile, since a script sees the plain numbers too.
  const pixel = await createImageBitmap(picture.value, x, y, 1, 1, { colorSpaceConversion: 'none' })
  const canvas = new OffscreenCanvas(1, 1).getContext('2d')!
  canvas.drawImage(pixel, 0, 0)
  const color = [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(part => part.toString(16).padStart(2, '0')).join('')
  emit('pixel', { x, y }, `#${color}`)
}

let drag: { start: Point, change: (to: Point) => PickBox, isNew: boolean } | null = null
// While dragging.
const changed = shallowRef<PickBox | null>(null)

function edgeAt(event: MouseEvent): Point {
  const { left, top } = stage.value!.getBoundingClientRect()
  return { x: Math.round((event.clientX - left) / scale.value), y: Math.round((event.clientY - top) / scale.value) }
}

function onPress(event: PointerEvent, from?: PickBox, sides?: (keyof PickBox)[]) {
  if (event.button !== 0) return
  if (props.picksColor && props.active === 'target') return void pickColor(event)
  const start = edgeAt(event)
  const corner = { x: limits.value.left, y: limits.value.top }
  const back = { x: -corner.x, y: -corner.y }
  const area = { left: 0, top: 0, width: limits.value.right - corner.x, height: limits.value.bottom - corner.y }
  const local = ({ x, y }: Point) => ({ x: x - corner.x, y: y - corner.y })
  drag = {
    start,
    isNew: !from,
    change(to) {
      const by = { x: to.x - start.x, y: to.y - start.y }
      const box = !from
        ? boxBetween(local(start), local(to), area)
        : sides ? resizeBox(shiftBox(from, back), sides, by, area) : moveBox(shiftBox(from, back), by, area)
      return shiftBox(box, corner)
    }
  }
}

useEventListener(window, 'pointermove', (event) => {
  if (!drag || !stage.value) return
  const to = edgeAt(event)
  // A plain click doesn't replace the area with a tiny one.
  if (!changed.value && Math.hypot(to.x - drag.start.x, to.y - drag.start.y) * scale.value < 3) return
  changed.value = drag.change(to)
})
useEventListener(window, 'pointerup', () => {
  if (drag && changed.value) {
    if (props.active === 'region') emit('region', changed.value)
    else emit('target', changed.value, drag.isNew)
  }
  drag = null
  changed.value = null
})
useEventListener(window, 'pointercancel', () => {
  drag = null
  changed.value = null
})

const shown = computed(() => ({
  region: props.active === 'region' ? changed.value ?? props.region : props.region,
  target: props.active === 'target' ? changed.value ?? props.target : props.target
}))

function styleOf({ left, top, right, bottom }: PickBox) {
  return {
    left: `${left * scale.value}px`,
    top: `${top * scale.value}px`,
    width: `${(right - left) * scale.value}px`,
    height: `${(bottom - top) * scale.value}px`
  }
}
</script>

<template>
  <div class="relative min-h-0">
    <div
      ref="view"
      class="grid size-full overflow-auto rounded-md bg-muted ring ring-default"
      :class="isPanning ? 'cursor-grabbing **:cursor-grabbing!' : isSpaceDown && 'cursor-grab **:cursor-grab!'"
      @wheel="onWheel"
      @pointerdown.capture="onPanStart"
      @pointermove="onPan"
      @pointerup="onPanEnd"
      @pointercancel="onPanEnd"
    >
      <p
        v-if="failure"
        class="m-auto p-4 text-sm text-muted"
      >
        The screenshot didn't open: {{ failure }}
      </p>
      <div
        v-else
        ref="stage"
        class="relative m-auto cursor-crosshair touch-none overflow-hidden select-none"
        :style="{ width: `${shot.width * scale}px`, height: `${shot.height * scale}px` }"
        data-stage
        @pointerdown="onPress($event)"
      >
        <img
          v-if="url"
          :src="url"
          alt=""
          draggable="false"
          class="pointer-events-none size-full max-w-none"
          :class="{ '[image-rendering:pixelated]': scale > 2 }"
        >
        <div
          v-if="shown.region"
          class="pointer-events-none absolute outline outline-inverted/70 outline-dashed"
          :style="{ ...styleOf(shown.region), boxShadow: '0 0 0 100vmax rgb(0 0 0 / 0.45)' }"
          data-region
        />
        <div
          v-if="shown.target"
          class="pointer-events-none absolute outline-2 outline-inverted"
          :style="styleOf(shown.target)"
          data-target
        />
        <div
          v-if="pixel"
          class="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-white outline-2 outline-black/60"
          :style="{ left: `${(pixel.x + 0.5) * scale}px`, top: `${(pixel.y + 0.5) * scale}px` }"
          data-pixel
        />
        <PickerBox
          v-if="shown[active] && !(isCalculated && active === 'region')"
          :style="styleOf(shown[active]!)"
          @press="(event, sides) => onPress(event, shown[active]!, sides)"
        />
        <template
          v-for="place in places"
          :key="place.id"
        >
          <div
            class="pointer-events-none absolute"
            :class="place.isPoint ? 'size-3 -translate-1/2 rounded-full ring-2 ring-black/60' : 'outline-2'"
            :style="place.isPoint
              ? { left: `${place.box.left * scale}px`, top: `${place.box.top * scale}px`, backgroundColor: place.color }
              : { ...styleOf(place.box), outlineColor: place.color }"
            :data-place="place.name"
          />
          <span
            class="pointer-events-none absolute rounded-sm px-1 text-[11px]/4 font-medium whitespace-nowrap text-black"
            :style="{ ...labelStyle(place), backgroundColor: place.color }"
          >{{ place.name }}</span>
        </template>
      </div>
    </div>
    <UFieldGroup class="absolute right-2 bottom-2">
      <UButton
        icon="i-lucide-minus"
        size="xs"
        color="neutral"
        variant="subtle"
        aria-label="Zoom out"
        @click="zoomBy(1 / 1.5)"
      />
      <UButton
        icon="i-lucide-plus"
        size="xs"
        color="neutral"
        variant="subtle"
        aria-label="Zoom in"
        @click="zoomBy(1.5)"
      />
    </UFieldGroup>
  </div>
</template>
