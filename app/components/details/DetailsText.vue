<script setup lang="ts">
// A text field of the details panel.
const props = defineProps<{
  value: string
  multiline?: boolean
  code?: boolean
  // For `multiline`: a number before each line. Long lines scroll instead of wrapping, so each stays next to its number.
  numbered?: boolean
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
const scrolled = ref(0)
useEventListener(() => field.value?.textareaRef, 'scroll', event => scrolled.value = (event.target as HTMLElement).scrollTop)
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
      :ui="{ base: ['ps-10 py-1.5 text-sm/4 whitespace-pre overflow-x-auto', code && 'font-mono'] }"
      wrap="off"
      spellcheck="false"
      autocomplete="off"
      v-bind="$attrs"
      @update:model-value="onType"
      @focus="onFocus"
      @blur="blur"
    />
    <div
      class="pointer-events-none absolute inset-y-0 start-0 w-8 overflow-hidden border-e border-default text-end font-mono text-sm/4 text-dimmed select-none"
      aria-hidden="true"
      data-line-numbers
    >
      <div
        class="py-1.5 pe-1.5"
        :style="{ transform: `translateY(${-scrolled}px)` }"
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
