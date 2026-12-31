<!-- The zoomable frame around a diagram's SVG. Drag moves it; the buttons, Ctrl/⌘ + scroll (any scroll when full
     screen) and pinch zoom it at the pointer; Fit puts it back. Inline it's as tall as the diagram needs, up to 560 px;
     `fill` takes the whole overlay. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ svg: string, fill?: boolean }>()
const emit = defineEmits<{ expand: [], close: [] }>()

const viewport = ref<HTMLElement>()
const content = ref<HTMLElement>()
const scale = ref(1)
const x = ref(0)
const y = ref(0)
const height = ref(240)
const moved = ref(false)
let natural = { w: 1, h: 1 }

const MIN = 0.05
const MAX = 8
const PAD = 16
const clamp = (s: number) => Math.min(MAX, Math.max(MIN, s))
const transform = computed(() => `translate(${x.value}px, ${y.value}px) scale(${scale.value})`)
const percent = computed(() => `${Math.round(scale.value * 100)}%`)

// The SVG at its own size (mermaid draws it to fit the width), so scale 1 is 100%.
function measure() {
  const svg = content.value?.querySelector('svg')
  if (!svg) return
  const vb = svg.viewBox?.baseVal
  const w = vb?.width || svg.getBoundingClientRect().width || 1
  const h = vb?.height || svg.getBoundingClientRect().height || 1
  svg.removeAttribute('width')
  svg.removeAttribute('height')
  svg.style.maxWidth = 'none'
  svg.style.width = `${w}px`
  svg.style.height = `${h}px`
  natural = { w, h }
  if (!props.fill) {
    const width = viewport.value?.clientWidth ?? w
    height.value = Math.round(Math.min(560, Math.max(160, h * Math.min(1, (width - 2 * PAD) / w) + 2 * PAD)))
  }
}

// The whole diagram, centred; never blown up past 100% inline (up to 200% full screen).
function fit() {
  const v = viewport.value
  if (!v) return
  const room = { w: v.clientWidth - 2 * PAD, h: v.clientHeight - 2 * PAD }
  scale.value = clamp(Math.min(props.fill ? 2 : 1, room.w / natural.w, room.h / natural.h))
  x.value = (v.clientWidth - natural.w * scale.value) / 2
  y.value = (v.clientHeight - natural.h * scale.value) / 2
  moved.value = false
}

// Zooms by `factor`, keeping the point (cx, cy) of the viewport still.
function zoomAt(factor: number, cx: number, cy: number) {
  const next = clamp(scale.value * factor)
  x.value = cx - (cx - x.value) * (next / scale.value)
  y.value = cy - (cy - y.value) * (next / scale.value)
  scale.value = next
  moved.value = true
}
const zoomCentre = (factor: number) => {
  const v = viewport.value
  if (v) zoomAt(factor, v.clientWidth / 2, v.clientHeight / 2)
}

function onWheel(e: WheelEvent) {
  // Inline, a plain scroll scrolls the page; Ctrl/⌘ (and a trackpad pinch, sent as Ctrl) zooms.
  if (!props.fill && !e.ctrlKey && !e.metaKey) return
  e.preventDefault()
  const r = viewport.value!.getBoundingClientRect()
  zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top)
}

let drag: { id: number, x: number, y: number } | null = null
const dragging = ref(false)
function onDown(e: PointerEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('.diagram-tools')) return
  drag = { id: e.pointerId, x: e.clientX - x.value, y: e.clientY - y.value }
  viewport.value!.setPointerCapture(e.pointerId)
  dragging.value = true
}
function onMove(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return
  x.value = e.clientX - drag.x
  y.value = e.clientY - drag.y
  moved.value = true
}
const onUp = () => {
  drag = null
  dragging.value = false
}

function onKey(e: KeyboardEvent) {
  if (!props.fill) return
  if (e.key === '+' || e.key === '=') zoomCentre(1.25)
  else if (e.key === '-') zoomCentre(0.8)
  else if (e.key === '0') fit()
}

async function layout() {
  await nextTick()
  measure()
  await nextTick()
  fit()
}

let resize: ResizeObserver | null = null
onMounted(() => {
  viewport.value!.addEventListener('wheel', onWheel, { passive: false })
  window.addEventListener('keydown', onKey)
  resize = new ResizeObserver(() => {
    if (!moved.value) fit()
  })
  resize.observe(viewport.value!)
  void layout()
})
onBeforeUnmount(() => {
  viewport.value?.removeEventListener('wheel', onWheel)
  window.removeEventListener('keydown', onKey)
  resize?.disconnect()
})
watch(() => props.svg, () => void layout())
</script>

<template>
  <div
    ref="viewport"
    class="diagram-frame"
    :class="{ fill: props.fill, dragging }"
    :style="props.fill ? undefined : { height: `${height}px` }"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
    @dblclick="fit"
  >
    <div
      ref="content"
      class="diagram-content"
      :style="{ transform }"
      v-html="props.svg"
    />
    <div class="diagram-tools">
      <button
        type="button"
        title="Zoom out (-)"
        @click="zoomCentre(0.8)"
      >
        −
      </button>
      <span class="diagram-zoom">{{ percent }}</span>
      <button
        type="button"
        title="Zoom in (+)"
        @click="zoomCentre(1.25)"
      >
        +
      </button>
      <button
        type="button"
        title="Fit the whole diagram (0, or double-click)"
        @click="fit"
      >
        Fit
      </button>
      <button
        v-if="props.fill"
        type="button"
        title="Close (Esc)"
        @click="emit('close')"
      >
        ✕
      </button>
      <button
        v-else
        type="button"
        title="Full screen"
        @click="emit('expand')"
      >
        ⛶
      </button>
    </div>
    <div class="diagram-hint">
      {{ props.fill ? "Drag to move · scroll to zoom · Esc to close" : "Drag to move · Ctrl/⌘ + scroll to zoom" }}
    </div>
  </div>
</template>
