<script setup lang="ts">
import type { Screenshot } from '~/lib/nodes/detection'
import type { PickBox } from '~/lib/picker/geometry'

// What a node looks for, cut out of its screenshot.
const props = defineProps<{ screenshot: Screenshot, target: PickBox }>()
defineEmits<{ open: [] }>()

const MAX = { height: 128, scale: 8 }

const { picture, failure } = useScreenshotPicture(() => props.screenshot.id)
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const frame = useTemplateRef<HTMLElement>('frame')
const { width } = useElementSize(frame)

const size = computed(() => ({ width: props.target.right - props.target.left, height: props.target.bottom - props.target.top }))
// Small ones are enlarged by a whole number, so every pixel stays as sharp as it is.
const scale = computed(() => {
  const fit = Math.min(width.value / size.value.width, MAX.height / size.value.height, MAX.scale)
  return fit >= 1 ? Math.floor(fit) : fit
})

watch([picture, () => props.target, canvas], async ([blob, { left, top }], _, onCleanup) => {
  if (!blob || !canvas.value) return
  let isOld = false
  onCleanup(() => isOld = true)
  const part = await createImageBitmap(blob, left, top, size.value.width, size.value.height)
  if (!isOld && canvas.value) {
    Object.assign(canvas.value, size.value)
    canvas.value.getContext('2d')!.drawImage(part, 0, 0)
  }
  part.close()
}, { flush: 'post' })
</script>

<template>
  <p
    v-if="failure"
    class="text-xs text-muted"
  >
    What to find can't be shown: {{ failure }}
  </p>
  <button
    v-else
    type="button"
    class="block w-full cursor-pointer rounded-md bg-elevated p-2 ring ring-default hover:ring-accented"
    :aria-label="`What to find, ${size.width} by ${size.height} pixels. Change it`"
    :title="`${size.width} × ${size.height} px. Click to change it`"
    data-target-picture
    @click="$emit('open')"
  >
    <span
      ref="frame"
      class="grid place-items-center"
    >
      <canvas
        ref="canvas"
        :class="{ '[image-rendering:pixelated]': scale > 1 }"
        :style="{ width: `${size.width * scale}px`, height: `${size.height * scale}px` }"
      />
    </span>
  </button>
</template>
