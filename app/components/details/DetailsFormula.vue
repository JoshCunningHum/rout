<script setup lang="ts">
import { useFieldGroup, useFormField } from '@nuxt/ui/composables'
import { cutAt, highlight } from '~/lib/formula/highlight'
import { suggest, type Suggestion, type Suggestions } from '~/lib/formula/suggest'
import { formulaProblem, type FormulaRule } from '~/lib/nodes/validation'

// A field for a formula, with colors and suggestions. It grows with its text, and saves it as typed,
// also with a mistake in it.
const props = defineProps<{
  value: string
  // What it has to give. Mistakes show under the field.
  rule: FormulaRule
  placeholder?: string
}>()
const emit = defineEmits<{ edit: [text: string] }>()
defineOptions({ inheritAttrs: false })
const details = useDetails()

const { text, onInput, onFocus, onBlur } = useFieldText(() => props.value, text => emit('edit', text))

const problem = computed(() => formulaProblem(text.value, details.state.variables, props.rule))

// Suggestions

const area = useTemplateRef<HTMLTextAreaElement>('area')
useReleaseFocus(area)

const suggestions = shallowRef<Suggestions | null>(null)
const highlighted = ref(0)
const help = computed(() => suggestions.value?.items[highlighted.value]?.help)

function updateSuggestions() {
  highlighted.value = 0
  const caret = area.value?.selectionStart
  suggestions.value = caret === undefined ? null : suggest(text.value, caret, details.state.variables)
}

async function accept({ insert, cursor }: Suggestion) {
  const { start, end } = suggestions.value!
  suggestions.value = null
  onInput(text.value.slice(0, start) + insert + text.value.slice(end))
  await nextTick()
  area.value?.setSelectionRange(start + cursor, start + cursor)
}

// Ctrl+N and Ctrl+P work like the arrows, as in Neovim.
function stepOf(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || (event.ctrlKey && event.key === 'n')) return 1
  if (event.key === 'ArrowUp' || (event.ctrlKey && event.key === 'p')) return -1
  return 0
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  const open = suggestions.value
  const step = stepOf(event)
  if (open && step) {
    highlighted.value = (highlighted.value + step + open.items.length) % open.items.length
  } else if (open && (event.key === 'Enter' || event.key === 'Tab')) {
    void accept(open.items[highlighted.value]!)
  } else if (open && event.key === 'Escape') {
    suggestions.value = null
  } else if (event.key === 'Enter') {
    area.value?.blur()
  } else {
    return
  }
  event.preventDefault()
}

function blur() {
  suggestions.value = null
  onBlur()
  details.edit({ type: 'seal' })
}

// Colors. The text field itself is see-through, and the same text in color lies right under it, so both
// need the same font, padding and wrapping.

const mistake = computed(() => {
  if (!problem.value || !text.value.trim()) return null
  const { start, end } = problem.value
  // Something missing at the end has no text of its own, so the last letter shows it.
  return end > start ? { start, end } : { start: text.value.trimEnd().length - 1, end: text.value.length }
})

const pieces = computed(() => cutAt(highlight(text.value), [
  ...(mistake.value ? [mistake.value.start, mistake.value.end] : []),
  ...(suggestions.value ? [suggestions.value.start] : [])
]).map(piece => ({
  ...piece,
  wrong: !!mistake.value && piece.start >= mistake.value.start && piece.end <= mistake.value.end
})))

// The list opens under the word being typed.
const colored = useTemplateRef<HTMLElement>('colored')
const word = {
  getBoundingClientRect: () =>
    (colored.value?.querySelector('[data-word]') ?? area.value)?.getBoundingClientRect() ?? new DOMRect()
}

// Next to a button, the corners between them are square.
const { orientation: grouped } = useFieldGroup({})
// Ties it to its label.
const { id } = useFormField({})
</script>

<template>
  <div class="group min-w-0 flex-1">
    <div
      class="relative h-full rounded-md bg-default font-mono text-sm/5 ring ring-inset focus-within:z-1 focus-within:ring-2"
      :class="[
        problem ? 'ring-error' : 'ring-accented focus-within:ring-primary',
        grouped && 'group-first:rounded-e-none group-last:rounded-s-none group-not-last:group-not-first:rounded-none'
      ]"
    >
      <div
        ref="colored"
        class="px-2.5 py-1 wrap-break-word whitespace-pre-wrap"
        aria-hidden="true"
      >
        <span
          v-for="piece in pieces"
          :key="piece.start"
          :data-word="piece.start === suggestions?.start || undefined"
          :class="{ 'underline decoration-error decoration-wavy underline-offset-3': piece.wrong }"
          :style="{ color: `var(--code-${piece.color})` }"
        >{{ piece.text }}</span>&#8203;
      </div>
      <textarea
        :id="id"
        ref="area"
        v-bind="$attrs"
        :value="text"
        rows="1"
        class="absolute inset-0 size-full resize-none overflow-hidden bg-transparent px-2.5 py-1 wrap-break-word whitespace-pre-wrap text-transparent caret-white outline-none placeholder:text-dimmed"
        :placeholder="placeholder"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        :aria-invalid="!!problem"
        @input="onInput(($event.target as HTMLTextAreaElement).value); updateSuggestions()"
        @click="updateSuggestions"
        @focus="onFocus"
        @blur="blur"
        @keydown="onKeydown"
      />
    </div>

    <p
      v-if="problem"
      class="mt-1 text-[13px]/4.5 wrap-break-word text-error"
      role="status"
    >
      {{ problem.message }}
    </p>

    <UPopover
      :key="suggestions?.start"
      :open="!!suggestions"
      :reference="word"
      :content="{
        side: 'bottom',
        align: 'start',
        sideOffset: 4,
        collisionPadding: 8,
        onOpenAutoFocus: (event: Event) => event.preventDefault(),
        onCloseAutoFocus: (event: Event) => event.preventDefault()
      }"
      :ui="{ content: 'max-w-(--reka-popover-content-available-width) bg-transparent shadow-none ring-0' }"
    >
      <template #content>
        <!-- What the highlighted one does is next to the list, or below it when there is no room. -->
        <div class="flex flex-wrap items-start gap-1">
          <ul
            class="max-w-80 min-w-56 overflow-hidden rounded-md bg-default shadow-lg ring ring-default"
            aria-label="Suggestions"
          >
            <li
              v-for="(item, index) in suggestions?.items"
              :key="item.label"
              class="flex cursor-pointer items-center gap-4 px-3 py-1.5 font-mono text-sm"
              :class="index === highlighted ? 'bg-elevated text-highlighted' : 'text-muted'"
              @mousedown.prevent="accept(item)"
              @mousemove="highlighted = index"
            >
              <span class="truncate">{{ item.label }}</span>
              <span class="ms-auto text-dimmed">{{ item.type }}</span>
            </li>
          </ul>
          <DetailsFormulaHelp
            v-if="help"
            :help="help"
            class="w-72 rounded-md bg-default p-3 shadow-lg ring ring-default"
            @mousedown.prevent
          />
        </div>
      </template>
    </UPopover>
  </div>
</template>
