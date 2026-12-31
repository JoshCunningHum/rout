<script setup lang="ts">
// Edits a text in place. Enter or clicking away keeps it, Escape doesn't.
const props = defineProps<{
  value: string
  placeholder?: string
  // Enter starts a new line, so only clicking away (or Ctrl/Cmd+Enter) keeps the text.
  multiline?: boolean
}>()
const emit = defineEmits<{ done: [text: string | null] }>()

const text = ref(props.value)
const field = useTemplateRef<HTMLInputElement | HTMLTextAreaElement>('field')

// Removing the focused field can fire blur too, so only the first result counts.
let finished = false
function finish(result: string | null) {
  if (finished) return
  finished = true
  emit('done', result)
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') finish(null)
  else if (event.key === 'Enter' && (!props.multiline || event.metaKey || event.ctrlKey)) finish(text.value)
  else return
  event.preventDefault()
}

// A frame later, so a closing menu doesn't take the focus back.
onMounted(() => requestAnimationFrame(() => {
  field.value?.focus()
  field.value?.select()
}))
useReleaseFocus(field)
</script>

<template>
  <!-- A double-click in here selects a word, and nothing else. -->
  <component
    :is="multiline ? 'textarea' : 'input'"
    ref="field"
    :value="text"
    :placeholder="placeholder"
    class="nodrag w-full min-w-0 resize-none bg-transparent outline-none select-text placeholder:text-dimmed"
    @input="text = $event.target.value"
    @keydown="onKeydown"
    @blur="finish(text)"
    @dblclick.stop
  />
</template>
