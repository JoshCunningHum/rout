<script setup lang="ts">
// A number shown as plain text, such as `x: 40`, that can be edited in place. For numbers that are
// usually picked instead of typed.
const props = defineProps<{ label: string, value: number }>()
const emit = defineEmits<{ edit: [value: number], done: [] }>()

// Anything that isn't a number is never saved, and goes back when leaving the field.
const { text, onInput, onFocus, onBlur } = useFieldText(() => String(props.value), (next) => {
  if (next.trim() && Number.isFinite(Number(next))) emit('edit', Number(next))
})

function blur() {
  onBlur()
  emit('done')
}

const field = useTemplateRef<HTMLInputElement>('field')
useReleaseFocus(field)
</script>

<template>
  <label class="flex cursor-text items-baseline gap-1 text-sm text-muted">
    {{ label }}:
    <input
      ref="field"
      :value="text"
      :style="{ width: `calc(${Math.max(text.length, 1)}ch + 2px)` }"
      class="rounded-xs bg-transparent font-mono text-highlighted outline-none focus:bg-accented"
      inputmode="decimal"
      spellcheck="false"
      autocomplete="off"
      @input="onInput(($event.target as HTMLInputElement).value)"
      @focus="onFocus"
      @blur="blur"
      @keydown.enter="($event.target as HTMLElement).blur()"
    >
  </label>
</template>
