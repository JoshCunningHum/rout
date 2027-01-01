<script setup lang="ts">
import { invoke } from '@tauri-apps/api/core'
import {
  boxBetween, centerOf, clamp, findBox, moveBox, originAt, resizeBox, shiftBox, viewOf, windowAt,
  type Area, type OriginChoice, type PickBox, type Point
} from '~/lib/picker/geometry'
import type { Picked, PickerSetup } from '~/lib/picker/messages'

// One frozen picture, to pick a point, a color or an area on.
const props = defineProps<{ screen: number }>()

const setup = shallowRef<PickerSetup | null>(null)
const shot = computed(() => setup.value?.shots[props.screen] ?? null)
const kind = computed(() => setup.value?.goal.kind)
// Its pixels, four bytes each.
let pixels = new Uint8ClampedArray()

const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const backdrop = useTemplateRef<HTMLCanvasElement>('backdrop')
const magnifier = useTemplateRef<HTMLCanvasElement>('magnifier')

const finish = (result: Picked | null) => void invoke('finish_pick', { result })

async function draw(target: HTMLCanvasElement, index: number, columns: number) {
  const bytes = new Uint8ClampedArray(await invoke<ArrayBuffer>('picker_picture', { index }))
  target.width = columns
  target.height = bytes.length / 4 / columns
  target.getContext('2d')!.putImageData(new ImageData(bytes, columns), 0, 0)
  return bytes
}

onMounted(async () => {
  try {
    setup.value = await invoke<PickerSetup>('picker_setup')
    await nextTick()
    pixels = await draw(canvas.value!, props.screen, shot.value!.width)
    if (setup.value.backdrop) await draw(backdrop.value!, 1, setup.value.backdrop[0])
    const { current } = setup.value.goal
    const found = current && findBox(setup.value.shots, current.box, current.from)
    if (found?.shot === props.screen) box.value = found.box
    await invoke('picker_ready')
  } catch (error) {
    console.error('The picker failed to open:', error)
    finish(null)
  }
})

const { width, height } = useWindowSize()
const view = computed(() => shot.value
  ? viewOf(shot.value, { width: width.value, height: height.value }, !!setup.value!.backdrop, window.devicePixelRatio)
  : { x: 0, y: 0, scale: 1 })

// The pixel under the mouse.
const cursor = shallowRef<Point | null>(null)

function pointAt(event: MouseEvent): Point {
  const { x, y, scale } = view.value
  return {
    x: clamp(Math.floor((event.clientX - x) / scale), 0, shot.value!.width - 1),
    y: clamp(Math.floor((event.clientY - y) / scale), 0, shot.value!.height - 1)
  }
}

function colorAt({ x, y }: Point) {
  const start = (y * shot.value!.width + x) * 4
  return `#${[...pixels.slice(start, start + 3)].map(part => part.toString(16).padStart(2, '0')).join('')}`
}

// What it's measured from

const savedChoice = useLocalStorage<OriginChoice>('rout:picker-origin', 'screen')
const choice = computed(() => setup.value?.backdrop ? 'window' : savedChoice.value)
const box = shallowRef<PickBox | null>(null)
const focus = computed(() => box.value ? centerOf(box.value) : cursor.value)
const origin = computed(() => shot.value && focus.value ? originAt(shot.value, choice.value, focus.value) : null)
const windowUnder = computed<Area | undefined>(() =>
  shot.value && focus.value && !setup.value!.backdrop ? windowAt(shot.value, focus.value) : undefined)
const outlined = computed(() => choice.value === 'window' ? windowUnder.value : undefined)

const measured = computed(() => origin.value && cursor.value
  ? { x: cursor.value.x - origin.value.x, y: cursor.value.y - origin.value.y }
  : null)
const measuredBox = computed(() => origin.value && box.value
  ? shiftBox(box.value, { x: -origin.value.x, y: -origin.value.y })
  : null)

// Drawing, moving and resizing an area. `start` is where the drag began and `from` the area at that time.

type Side = keyof PickBox
let drag: { start: Point, change: (to: Point) => PickBox } | null = null
const dragging = ref(false)

// On the lines between pixels, unlike `pointAt`.
function edgeAt(event: MouseEvent): Point {
  const { x, y, scale } = view.value
  return { x: Math.round((event.clientX - x) / scale), y: Math.round((event.clientY - y) / scale) }
}

function startDrag(event: PointerEvent, change: (by: Point, to: Point) => PickBox) {
  if (event.button !== 0) return
  const start = edgeAt(event)
  drag = { start, change: to => change({ x: to.x - start.x, y: to.y - start.y }, to) }
}

function onPress(event: PointerEvent) {
  if (event.button !== 0 || !shot.value) return
  // Leaves a field of the bar, so the arrow keys work on the picture again.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  cursor.value = pointAt(event)
  if (kind.value !== 'region') return pickPoint()
  const start = edgeAt(event)
  startDrag(event, (_, to) => boxBetween(start, to, shot.value!))
}

function onBoxPress(event: PointerEvent, sides?: Side[]) {
  const from = box.value!
  startDrag(event, by => sides ? resizeBox(from, sides, by, shot.value!) : moveBox(from, by, shot.value!))
}

useEventListener(window, 'pointermove', (event) => {
  if (!shot.value) return
  cursor.value = pointAt(event)
  if (!drag) return
  const to = edgeAt(event)
  // A plain click doesn't replace the area with a tiny one.
  if (!dragging.value && Math.hypot(to.x - drag.start.x, to.y - drag.start.y) < 3) return
  dragging.value = true
  box.value = drag.change(to)
})
useEventListener(window, ['pointerup', 'pointercancel'], () => {
  drag = null
  dragging.value = false
})
useEventListener(document, 'mouseleave', () => {
  if (!drag) cursor.value = null
})

function setSide(side: Side, value: number | undefined) {
  if (value === undefined || !box.value || !origin.value) return
  const start = side === 'left' || side === 'right' ? origin.value.x : origin.value.y
  const by = value + start - box.value[side]
  box.value = resizeBox(box.value, [side], { x: by, y: by }, shot.value!)
}

// Finishing

function pickPoint() {
  if (!cursor.value || !measured.value || !origin.value) return
  const color = colorAt(cursor.value)
  if (kind.value === 'color') return finish({ kind: 'color', color })
  const on = windowUnder.value && {
    screen: props.screen,
    window: shot.value!.windows.indexOf(windowUnder.value),
    corner: { x: windowUnder.value.left - origin.value.x, y: windowUnder.value.top - origin.value.y }
  }
  finish({ kind: 'position', ...measured.value, from: origin.value.from, color, on })
}

function pickBox() {
  if (measuredBox.value && origin.value) finish({ kind: 'region', box: measuredBox.value, from: origin.value.from })
}

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 }
}

useEventListener(window, 'keydown', (event) => {
  if (event.key === 'Escape') return finish(null)
  const target = event.target as HTMLElement
  const typing = target.matches('input')
  if (event.key === 'Enter') {
    // A focused button does its own thing.
    if (target.closest('button')) return
    // A field saves its number when it loses the focus.
    if (typing) target.blur()
    void nextTick(kind.value === 'region' ? pickBox : pickPoint)
    return
  }

  const arrow = ARROWS[event.key]
  if (!arrow || typing || !shot.value) return
  // Not to the focused button of the bar, where they'd switch what it's measured from.
  event.preventDefault()
  event.stopPropagation()
  const step = event.shiftKey ? 10 : 1
  const by = { x: arrow.x * step, y: arrow.y * step }
  if (box.value) {
    box.value = moveBox(box.value, by, shot.value)
  } else if (cursor.value) {
    cursor.value = {
      x: clamp(cursor.value.x + by.x, 0, shot.value.width - 1),
      y: clamp(cursor.value.y + by.y, 0, shot.value.height - 1)
    }
  }
}, { capture: true })

// The magnifier: this many pixels to each side, each this big.
const REACH = 7
const ZOOM = 9
const LENS = (2 * REACH + 1) * ZOOM

watch([cursor, magnifier], () => {
  const context = magnifier.value?.getContext('2d')
  if (!context || !cursor.value) return
  const size = 2 * REACH + 1
  context.imageSmoothingEnabled = false
  context.fillStyle = '#000'
  context.fillRect(0, 0, LENS, LENS)
  context.drawImage(canvas.value!, cursor.value.x - REACH, cursor.value.y - REACH, size, size, 0, 0, LENS, LENS)
  context.strokeStyle = '#fff'
  context.strokeRect(REACH * ZOOM - 0.5, REACH * ZOOM - 0.5, ZOOM + 1, ZOOM + 1)
}, { flush: 'post' })

// Next to the mouse, on the side with room.
const lensStyle = computed(() => {
  if (!cursor.value) return
  const x = view.value.x + (cursor.value.x + 0.5) * view.value.scale
  const y = view.value.y + (cursor.value.y + 0.5) * view.value.scale
  const left = x + 24 + LENS > width.value ? x - 24 - LENS : x + 24
  const top = y + 24 + LENS + 48 > height.value ? y - 24 - LENS - 48 : y + 24
  return { left: `${left}px`, top: `${top}px` }
})

function areaStyle({ left, top, width, height }: Area) {
  const { x, y, scale } = view.value
  return { left: `${x + left * scale}px`, top: `${y + top * scale}px`, width: `${width * scale}px`, height: `${height * scale}px` }
}

const boxStyle = computed(() => box.value && areaStyle({
  left: box.value.left,
  top: box.value.top,
  width: box.value.right - box.value.left,
  height: box.value.bottom - box.value.top
}))

// The bar can be moved out of the way of what is under it.
const barAtTop = ref(false)
const CHOICES = [
  { value: 'window', label: 'Window' },
  { value: 'screen', label: 'Screen' },
  { value: 'desktop', label: 'Desktop' }
]
const SIDES: Side[] = ['left', 'top', 'right', 'bottom']
const hint = computed(() => kind.value === 'region' ? 'Draw a box' : kind.value === 'color' ? 'Click a color' : 'Click a point')
</script>

<template>
  <div
    class="fixed inset-0 cursor-crosshair touch-none overflow-hidden bg-default select-none"
    @pointerdown="onPress"
    @contextmenu.prevent
  >
    <canvas
      v-if="setup?.backdrop"
      ref="backdrop"
      class="absolute inset-0 size-full opacity-25"
    />
    <canvas
      v-if="shot"
      ref="canvas"
      class="absolute"
      :style="areaStyle({ left: 0, top: 0, width: shot.width, height: shot.height })"
    />

    <div
      v-if="outlined"
      class="pointer-events-none absolute outline-2 -outline-offset-2 outline-primary/70"
      :style="areaStyle(outlined)"
      data-outline
    />

    <PickerBox
      v-if="boxStyle"
      :style="{ ...boxStyle, boxShadow: '0 0 0 100vmax rgb(0 0 0 / 0.45)' }"
      @press="onBoxPress"
    />

    <div
      v-if="lensStyle && (!box || dragging)"
      class="pointer-events-none absolute overflow-hidden rounded-lg bg-elevated shadow-lg ring shadow-black/60 ring-accented"
      :style="lensStyle"
      data-lens
    >
      <canvas
        ref="magnifier"
        :width="LENS"
        :height="LENS"
      />
      <div class="flex h-12 flex-col justify-center px-2 font-mono text-xs">
        <span>{{ measured?.x }}, {{ measured?.y }}</span>
        <span class="flex items-center gap-1.5 text-muted">
          <span
            class="size-2.5 rounded-xs ring ring-accented"
            :style="{ background: colorAt(cursor!) }"
          />
          {{ colorAt(cursor!) }}
        </span>
      </div>
    </div>

    <div
      class="absolute left-1/2 z-10 flex -translate-x-1/2 cursor-default items-center gap-2 rounded-lg bg-elevated p-1.5 text-sm shadow-lg ring shadow-black/60 ring-accented"
      :class="barAtTop ? 'top-10' : 'bottom-10'"
      data-bar
      @pointerdown.stop
    >
      <span
        v-if="!box"
        class="px-1.5 text-muted"
      >{{ hint }}</span>
      <UTabs
        v-if="!setup?.backdrop && kind !== 'color'"
        v-model="savedChoice"
        :items="CHOICES"
        :content="false"
        size="xs"
        color="neutral"
        aria-label="Measured from"
      />
      <template v-if="measuredBox">
        <label
          v-for="side in SIDES"
          :key="side"
          class="flex w-28 items-center gap-1 text-xs text-muted capitalize"
        >
          {{ side }}
          <InputsNumber
            :value="measuredBox[side]"
            @edit="setSide(side, $event)"
          />
        </label>
        <UButton
          label="Done"
          size="sm"
          @click="pickBox"
        />
      </template>
      <UButton
        icon="i-lucide-arrow-up-down"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Move this bar"
        title="Move this bar"
        @click="barAtTop = !barAtTop"
      />
      <UButton
        icon="i-lucide-x"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Cancel"
        title="Cancel"
        @click="finish(null)"
      />
    </div>
  </div>
</template>
