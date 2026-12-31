<script setup lang="ts">
import { useVueFlow } from '@xyflow/vue'

defineProps<{ canUndo: boolean, canRedo: boolean }>()
const emit = defineEmits<{ add: [], undo: [], redo: [], fit: [], triggers: [], settings: [], help: [] }>()

const { viewport, zoomIn, zoomOut, zoomTo } = useVueFlow()
const animated = { duration: 150 }
</script>

<template>
  <!-- Clicking doesn't take the focus, so Space keeps panning instead of pressing the button again. -->
  <div
    class="flex items-center gap-0.5 rounded-lg bg-elevated p-1 shadow-lg ring shadow-black/40 ring-default"
    @mousedown.prevent
  >
    <UTooltip
      text="Add a node"
      :kbds="['N']"
    >
      <UButton
        icon="i-lucide-plus"
        size="sm"
        aria-label="Add a node"
        @click="emit('add')"
      />
    </UTooltip>

    <USeparator
      orientation="vertical"
      class="mx-1 h-5"
    />

    <UTooltip
      text="Undo"
      :kbds="['meta', 'Z']"
    >
      <UButton
        icon="i-lucide-undo-2"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Undo"
        :disabled="!canUndo"
        @click="emit('undo')"
      />
    </UTooltip>
    <UTooltip
      text="Redo"
      :kbds="['meta', 'shift', 'Z']"
    >
      <UButton
        icon="i-lucide-redo-2"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Redo"
        :disabled="!canRedo"
        @click="emit('redo')"
      />
    </UTooltip>

    <USeparator
      orientation="vertical"
      class="mx-1 h-5"
    />

    <UButton
      icon="i-lucide-minus"
      size="sm"
      color="neutral"
      variant="ghost"
      aria-label="Zoom out"
      @click="zoomOut(animated)"
    />
    <UTooltip
      text="Zoom to 100%"
      :kbds="['meta', '0']"
    >
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        class="w-13 justify-center tabular-nums"
        @click="zoomTo(1, animated)"
      >
        {{ Math.round(viewport.zoom * 100) }}%
      </UButton>
    </UTooltip>
    <UButton
      icon="i-lucide-plus"
      size="sm"
      color="neutral"
      variant="ghost"
      aria-label="Zoom in"
      @click="zoomIn(animated)"
    />
    <UTooltip
      text="Fit everything"
      :kbds="['shift', '1']"
    >
      <UButton
        icon="i-lucide-maximize"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Fit everything"
        @click="emit('fit')"
      />
    </UTooltip>

    <USeparator
      orientation="vertical"
      class="mx-1 h-5"
    />

    <UTooltip
      text="Triggers"
      :kbds="['T']"
    >
      <UButton
        icon="i-lucide-zap"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Triggers"
        @click="emit('triggers')"
      />
    </UTooltip>
    <UPopover :content="{ side: 'top', sideOffset: 12 }">
      <UButton
        icon="i-lucide-variable"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Variables"
        title="Variables"
      />
      <template #content>
        <div class="max-h-96 w-80 overflow-y-auto p-3">
          <slot />
        </div>
      </template>
    </UPopover>
    <UTooltip
      text="Space settings"
      :kbds="['meta', ',']"
    >
      <UButton
        icon="i-lucide-settings"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Space settings"
        @click="emit('settings')"
      />
    </UTooltip>
    <UTooltip
      text="Shortcuts"
      :kbds="['?']"
    >
      <UButton
        icon="i-lucide-circle-help"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Shortcuts"
        @click="emit('help')"
      />
    </UTooltip>
  </div>
</template>
