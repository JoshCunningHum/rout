<script setup lang="ts">
import { fileName } from '~/composables/use-running-apps'

// Part of a window's title, or the file name of its program. The open apps are only suggestions: any text works.
const props = defineProps<{ value: string, suggest?: 'title' | 'program' }>()
const emit = defineEmits<{ edit: [text: string], done: [] }>()

const { apps, loading, problem, refresh } = useRunningApps()
const { text, onInput, onFocus, onBlur } = useFieldText(() => props.value, text => emit('edit', text))

const open = ref(false)
const titles = computed(() => [...new Set(apps.value.map(app => props.suggest === 'program' ? fileName(app.path) : app.title || app.name).filter(Boolean))])

function focus() {
  onFocus()
  void refresh()
}

function blur() {
  onBlur()
  emit('done')
}
</script>

<template>
  <UInputMenu
    v-model:open="open"
    mode="autocomplete"
    :model-value="text"
    :items="titles"
    :loading="loading"
    open-on-focus
    open-on-click
    placeholder="Window title contains"
    size="sm"
    class="w-full"
    @update:model-value="onInput"
    @focus="focus"
    @blur="blur"
    @keydown.tab="open = false"
  >
    <template #empty>
      {{ problem || 'No open app matches. The text is kept as it is.' }}
    </template>
  </UInputMenu>
</template>
