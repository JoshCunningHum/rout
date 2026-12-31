<script setup lang="ts">
// A text field of the details panel.
const props = defineProps<{
  value: string
  multiline?: boolean
  code?: boolean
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
</script>

<template>
  <UTextarea
    v-if="multiline"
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
