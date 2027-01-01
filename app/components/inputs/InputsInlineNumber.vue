<script setup lang="ts">
// A number shown as plain text after an icon, that can be edited in place. For numbers that are usually picked
// instead of typed. The label shows when it's hovered.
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
  <UTooltip
    :text="label"
    :delay-duration="0"
  >
    <label class="flex cursor-text items-center gap-1 text-sm/4">
      <slot />
      <input
        ref="field"
        :aria-label="label"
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
  </UTooltip>
</template>
