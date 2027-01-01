<script setup lang="ts">
import type { LineMistake } from '~/lib/formula/evaluate'
import { cutAt, highlight } from '~/lib/formula/highlight'

// A text field of the details panel.
const props = defineProps<{
  value: string
  multiline?: boolean
  code?: boolean
  // For `multiline`: a number before each line. Long lines scroll instead of wrapping, so each stays next to its number.
  numbered?: boolean
  // For `numbered`: each line is a formula, in its colors, with a line under the mistake.
  colored?: boolean
  mistake?: LineMistake
  // Sends the text when done instead of on every letter.
  lazy?: boolean
}>()
const emit = defineEmits<{
  edit: [text: string]
  // On every letter, also when lazy.
  typing: [text: string]
  blur: []
}>()
const details = useDetails()
// What is passed on goes to the field itself, also when something is around it.
defineOptions({ inheritAttrs: false })

const { text, onInput, onFocus, onBlur } = useFieldText(() => props.value, text => emit('edit', text), () => props.lazy)

function blur() {
  onBlur()
  details.edit({ type: 'seal' })
  emit('blur')
}

function onType(next: unknown) {
  onInput(next)
  emit('typing', text.value)
}

const field = useTemplateRef<{ inputRef?: HTMLInputElement | null, textareaRef?: HTMLTextAreaElement | null }>('field')
useReleaseFocus(computed(() => field.value?.inputRef ?? field.value?.textareaRef ?? null))

const lineCount = computed(() => text.value.split('\n').length)
const scrolled = ref({ x: 0, y: 0 })
useEventListener(() => field.value?.textareaRef, 'scroll', (event) => {
  const { scrollLeft: x, scrollTop: y } = event.target as HTMLElement
  scrolled.value = { x, y }
})

// Line by line, so a quote without its other half only colors its own.
const lines = computed(() => props.colored
  ? text.value.split('\n').map((line, index) => {
      const mistake = props.mistake?.line === index ? props.mistake : undefined
      return cutAt(highlight(line), mistake ? [mistake.start, mistake.end] : [])
        .map(piece => ({ ...piece, isWrong: !!mistake && piece.start >= mistake.start && piece.end <= mistake.end }))
    })
  : [])
</script>

<template>
  <div
    v-if="multiline && numbered"
    class="relative w-full"
  >
    <UTextarea
      ref="field"
      autoresize
      :rows="3"
      :maxrows="20"
      :model-value="text"
      size="sm"
      class="w-full"
      :ui="{ base: ['ps-10 py-1.5 text-sm/4 whitespace-pre overflow-x-auto', code && 'font-mono', colored && 'text-transparent caret-white'] }"
      wrap="off"
      spellcheck="false"
      autocomplete="off"
      v-bind="$attrs"
      @update:model-value="onType"
      @focus="onFocus"
      @blur="blur"
    />
    <!-- The text of the field itself is see-through, and this lies right over it, so both need the same font and padding. -->
    <div
      v-if="colored"
      class="pointer-events-none absolute inset-y-0 start-8 end-0 overflow-hidden font-mono text-sm/4 whitespace-pre select-none"
      aria-hidden="true"
      data-colored
    >
      <div
        class="ps-2 py-1.5"
        :style="{ transform: `translate(${-scrolled.x}px, ${-scrolled.y}px)` }"
      >
        <div
          v-for="(line, index) in lines"
          :key="index"
          class="h-4"
        >
          <span
            v-for="piece in line"
            :key="piece.start"
            :class="{ 'underline decoration-error decoration-wavy underline-offset-3': piece.isWrong }"
            :style="{ color: `var(--code-${piece.color})` }"
          >{{ piece.text }}</span>
        </div>
      </div>
    </div>
    <div
      class="pointer-events-none absolute inset-y-0 start-0 w-8 overflow-hidden border-e border-default text-end font-mono text-sm/4 text-dimmed select-none"
      aria-hidden="true"
      data-line-numbers
    >
      <div
        class="py-1.5 pe-1.5"
        :style="{ transform: `translateY(${-scrolled.y}px)` }"
      >
        <div
          v-for="line in lineCount"
          :key="line"
        >
          {{ line }}
        </div>
      </div>
    </div>
  </div>
  <UTextarea
    v-else-if="multiline"
    v-bind="$attrs"
    ref="field"
    autoresize
    :rows="3"
    :maxrows="20"
    :model-value="text"
    size="sm"
    class="w-full"
    :ui="{ base: code ? 'font-mono' : '' }"
    spellcheck="false"
    autocomplete="off"
    @update:model-value="onType"
    @focus="onFocus"
    @blur="blur"
  />
  <UInput
    v-else
    v-bind="$attrs"
    ref="field"
    :model-value="text"
    size="sm"
    class="w-full"
    :ui="{ base: code ? 'font-mono' : '' }"
    spellcheck="false"
    autocomplete="off"
    @update:model-value="onType"
    @focus="onFocus"
    @blur="blur"
    @keydown.enter="($event.target as HTMLElement).blur()"
  />
</template>
