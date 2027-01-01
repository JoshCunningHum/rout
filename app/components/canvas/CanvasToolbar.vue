<script setup lang="ts">
import { useVueFlow } from '@xyflow/vue'
import { SLOW_DELAY, type SlowMode } from '~/lib/slow-mode'

const props = defineProps<{
  canUndo: boolean
  canRedo: boolean
  // How many there are that matter.
  errors: number
  warnings: number
  // Spaces only run in the app on Windows.
  canRun: boolean
  isRunning: boolean
  isRunBusy: boolean
}>()
const emit = defineEmits<{ run: [], add: [], undo: [], redo: [], fit: [], triggers: [], problems: [], program: [], settings: [], help: [] }>()

const variablesOpen = defineModel<boolean>('variablesOpen', { default: false })
// Where to open them, in window pixels. Above the button when missing.
const variablesAt = defineModel<{ x: number, y: number } | null>('variablesAt', { default: null })
const variablesPlace = computed(() => {
  const at = variablesAt.value
  return at ? { getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) } : undefined
})

// The same key closes them. The one that opened them was handled already, and in a field it's just a letter.
useEventListener(window, 'keydown', (event) => {
  if (!variablesOpen.value || event.defaultPrevented || event.key.toLowerCase() !== 'v' || event.metaKey || event.ctrlKey || event.altKey) return
  if ((event.target as Element).closest('input, textarea, [contenteditable], [role=combobox]')) return
  event.preventDefault()
  variablesOpen.value = false
})

const slowMode = defineModel<SlowMode>('slowMode', { required: true })

const problemsLabel = computed(() => {
  const count = props.errors + props.warnings
  return count ? `${count} ${count === 1 ? 'problem' : 'problems'}` : 'No problems'
})

const { viewport, zoomIn, zoomOut, zoomTo } = useVueFlow()
const animated = { duration: 150 }
</script>

<template>
  <!-- Clicking doesn't take the focus, so Space keeps panning instead of pressing the button again. -->
  <div
    class="flex items-center gap-0.5 rounded-lg bg-elevated p-1 shadow-lg ring shadow-black/40 ring-default"
    @mousedown.prevent
  >
    <UTooltip :text="!canRun ? 'Spaces only run on Windows' : isRunning ? 'Stop' : 'Run'">
      <!-- A button that is off gets no mouse, so the tooltip needs something around it. -->
      <span>
        <UButton
          :icon="isRunning ? 'i-lucide-square' : 'i-lucide-play'"
          size="sm"
          :color="isRunning ? 'error' : 'success'"
          variant="ghost"
          :aria-label="isRunning ? 'Stop' : 'Run'"
          :disabled="!canRun"
          :loading="isRunBusy"
          @click="emit('run')"
        />
      </span>
    </UTooltip>
    <!-- The delay can be set while it's off too. Clicking the button would close this, and leaving does that anyway. -->
    <UPopover
      mode="hover"
      :open-delay="100"
      :close-delay="200"
      :content="{ side: 'top', align: 'center', sideOffset: 12, onPointerDownOutside: event => event.preventDefault() }"
    >
      <UButton
        icon="i-lucide-snail"
        size="sm"
        :color="slowMode.isOn ? 'warning' : 'neutral'"
        :variant="slowMode.isOn ? 'soft' : 'ghost'"
        aria-label="Slow mode"
        :aria-pressed="slowMode.isOn"
        @click="slowMode = { ...slowMode, isOn: !slowMode.isOn }"
      />
      <template #content>
        <div class="w-60 space-y-3 p-3 text-sm">
          <div class="flex items-center justify-between gap-2">
            <span>Slow mode: {{ slowMode.isOn ? 'on' : 'off' }}</span>
            <span class="text-muted tabular-nums">{{ slowMode.delay }} ms</span>
          </div>
          <USlider
            :model-value="slowMode.delay"
            v-bind="SLOW_DELAY"
            size="sm"
            aria-label="Delay after each node, in ms"
            @update:model-value="slowMode = { ...slowMode, delay: Number($event) }"
          />
          <p class="text-xs text-muted">
            Waits this long after each node
          </p>
        </div>
      </template>
    </UPopover>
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
    <UTooltip
      :text="problemsLabel"
      :kbds="['P']"
    >
      <UButton
        :icon="errors ? 'i-lucide-circle-alert' : warnings ? 'i-lucide-triangle-alert' : 'i-lucide-circle-check'"
        size="sm"
        :color="errors ? 'error' : warnings ? 'warning' : 'neutral'"
        variant="ghost"
        class="tabular-nums"
        :label="errors + warnings ? String(errors + warnings) : undefined"
        :aria-label="problemsLabel"
        @click="emit('problems')"
      />
    </UTooltip>
    <UTooltip text="Program">
      <UButton
        icon="i-lucide-list-ordered"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Program"
        @click="emit('program')"
      />
    </UTooltip>
    <UPopover
      v-model:open="variablesOpen"
      :reference="variablesPlace"
      :content="{
        ...(variablesAt ? { side: 'right', align: 'start', sideOffset: 8 } : { side: 'top', sideOffset: 12 }),
        onCloseAutoFocus: event => event.preventDefault()
      }"
      @update:open="open => { if (open) variablesAt = null }"
    >
      <UTooltip
        text="Variables"
        :kbds="['V']"
      >
        <UButton
          icon="i-lucide-variable"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="Variables"
        />
      </UTooltip>
      <template #content>
        <div class="flex max-h-[75vh] w-140 max-w-[calc(100vw-1rem)] flex-col">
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
      text="Shortcuts and functions"
      :kbds="['?']"
    >
      <UButton
        icon="i-lucide-circle-help"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Shortcuts and functions"
        @click="emit('help')"
      />
    </UTooltip>
  </div>
</template>
