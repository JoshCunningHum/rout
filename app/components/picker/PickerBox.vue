<script setup lang="ts">
import type { PickBox } from '~/lib/picker/geometry'

// An area that can be moved, or resized at its sides and corners.
type Side = keyof PickBox
// Without sides when the area itself is pressed.
const emit = defineEmits<{ press: [event: PointerEvent, sides?: Side[]] }>()

const HANDLES: { sides: Side[], cursor: string }[] = [
  { sides: ['top'], cursor: 'ns-resize' },
  { sides: ['bottom'], cursor: 'ns-resize' },
  { sides: ['left'], cursor: 'ew-resize' },
  { sides: ['right'], cursor: 'ew-resize' },
  { sides: ['left', 'top'], cursor: 'nwse-resize' },
  { sides: ['right', 'bottom'], cursor: 'nwse-resize' },
  { sides: ['right', 'top'], cursor: 'nesw-resize' },
  { sides: ['left', 'bottom'], cursor: 'nesw-resize' }
]
</script>

<template>
  <div
    class="absolute cursor-move outline outline-primary"
    data-box
    @pointerdown.stop="emit('press', $event)"
  >
    <span
      v-for="{ sides, cursor } in HANDLES"
      :key="sides.join()"
      class="absolute size-3 -translate-1/2 rounded-full border-2 border-inverted bg-default"
      :style="{
        cursor,
        left: sides.includes('left') ? '0' : sides.includes('right') ? '100%' : '50%',
        top: sides.includes('top') ? '0' : sides.includes('bottom') ? '100%' : '50%'
      }"
      :data-handle="sides.join('-')"
      @pointerdown.stop="emit('press', $event, sides)"
    />
  </div>
</template>
