<script setup lang="ts">
import type { RunBanner } from '~/lib/running'

// Over the whole width at the top of the canvas, while what runs isn't what is drawn, or something went wrong.
const props = defineProps<{ banner: RunBanner, busy: boolean }>()
const emit = defineEmits<{ start: [], resume: [], show: [], dismiss: [] }>()

const shown = computed(() => {
  switch (props.banner.kind) {
    case 'changed': return {
      icon: 'i-lucide-refresh-cw',
      text: 'Your changes aren\'t running yet',
      button: 'Restart',
      hint: 'Running flows end, and variables go back to their first value',
      run: () => emit('start')
    }
    case 'blocked': return { icon: 'i-lucide-circle-alert', text: 'Fix the errors to run your changes', button: 'Show', run: () => emit('show') }
    case 'failed': return { icon: 'i-lucide-circle-x', text: props.banner.error, button: 'Start again', run: () => emit('start') }
    case 'suspended': return { icon: 'i-lucide-octagon-pause', text: 'Everything is stopped', button: 'Resume', run: () => emit('resume') }
    default: return { icon: 'i-lucide-triangle-alert', text: `A flow stopped. ${props.banner.error}`, button: 'Dismiss', run: () => emit('dismiss') }
  }
})
const isProblem = computed(() => props.banner.kind === 'failed' || props.banner.kind === 'mistake')
</script>

<template>
  <div
    class="flex items-center gap-2 border-b border-default bg-elevated py-1.5 ps-4 pe-2 text-sm"
    role="status"
    @mousedown.stop
  >
    <UIcon
      :name="shown.icon"
      class="size-4 shrink-0"
      :class="isProblem ? 'text-error' : 'text-warning'"
    />
    <span
      class="min-w-0 truncate"
      :title="shown.text"
    >{{ shown.text }}</span>
    <UTooltip
      :text="shown.hint"
      :disabled="!shown.hint"
    >
      <UButton
        :label="shown.button"
        size="xs"
        class="ms-auto shrink-0"
        :color="banner.kind === 'mistake' ? 'neutral' : 'primary'"
        :variant="banner.kind === 'mistake' ? 'ghost' : 'solid'"
        :loading="busy"
        @click="shown.run()"
      />
    </UTooltip>
  </div>
</template>
