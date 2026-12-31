<script setup lang="ts">
import { choices } from '~/lib/nodes/registry'
import { patternProblem } from '~/lib/nodes/validation'
import type { TextMatch } from '~/types/space'

// How a text has to look, such as a window's title.
const props = defineProps<{
  label: string
  value: TextMatch
  // What the open apps suggest for it.
  suggest?: 'title' | 'program'
}>()
const emit = defineEmits<{ edit: [value: TextMatch, typing: boolean], done: [], remove: [] }>()

const COMPARE = choices({ equals: 'equals', contains: 'contains', startsWith: 'starts with', regex: 'matches pattern' } satisfies Record<TextMatch['compare'], string>)

const problem = computed(() => patternProblem(props.value))

function set(change: Partial<TextMatch>, typing = false) {
  emit('edit', { ...props.value, ...change }, typing)
}
</script>

<template>
  <div class="space-y-1">
    <div class="flex items-center gap-1">
      <span class="min-w-0 flex-1 truncate text-[13px]/4.5 text-muted">{{ label }}</span>
      <USelect
        :model-value="value.compare"
        :items="COMPARE"
        size="sm"
        variant="ghost"
        :aria-label="`How to compare the ${label.toLowerCase()}`"
        @update:model-value="set({ compare: $event as TextMatch['compare'] })"
      />
      <UButton
        icon="i-lucide-case-sensitive"
        size="xs"
        color="neutral"
        :variant="value.matchCase ? 'soft' : 'ghost'"
        aria-label="Match upper and lower case"
        title="Match upper and lower case"
        :aria-pressed="value.matchCase"
        @click="set({ matchCase: !value.matchCase })"
      />
      <UButton
        icon="i-lucide-x"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="`Remove ${label.toLowerCase()}`"
        @click="emit('remove')"
      />
    </div>
    <InputsRegex
      v-if="value.compare === 'regex'"
      :value="value.text"
      :match-case="value.matchCase"
      @edit="(text, typing) => set({ text }, typing)"
    />
    <InputsWindowTitle
      v-else-if="suggest"
      :value="value.text"
      :suggest="suggest"
      :placeholder="suggest === 'program' ? 'game.exe' : 'Window title'"
      :aria-label="label"
      @edit="set({ text: $event }, true)"
      @done="emit('done')"
    />
    <DetailsText
      v-else
      :value="value.text"
      :aria-label="label"
      @edit="set({ text: $event }, true)"
    />
    <p
      v-if="problem"
      class="text-[13px]/4.5 wrap-break-word text-error"
      role="status"
    >
      {{ problem }}
    </p>
  </div>
</template>
