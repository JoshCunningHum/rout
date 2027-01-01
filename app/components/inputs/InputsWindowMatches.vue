<script setup lang="ts">
import { fileName } from '~/composables/use-running-apps'
import type { TextMatch, WindowMatch } from '~/types/space'

// Ways to find a window, tried in order. Everything set in one must match. See
// docs/design/windows-and-screens.md, Finding a window.
const props = defineProps<{
  value: readonly WindowMatch[]
  // The last one can go too.
  removable?: boolean
}>()
const emit = defineEmits<{ edit: [value: WindowMatch[], typing: boolean], done: [] }>()

const PARTS = [
  { key: 'title', label: 'Title', suggest: 'title' },
  { key: 'exe', label: 'Program', suggest: 'program' },
  { key: 'class', label: 'Class', suggest: undefined }
] as const
type Part = typeof PARTS[number]['key']

const { load: loadIcons } = useAppIcons()

const newMatch = (compare: TextMatch['compare'], text = ''): TextMatch => ({ compare, text, matchCase: false })

function setMatch(index: number, match: WindowMatch, typing = false) {
  emit('edit', props.value.with(index, match), typing)
}

function addPart(index: number, part: Part) {
  setMatch(index, { ...props.value[index], [part]: newMatch(part === 'title' ? 'contains' : 'equals') })
}

function removePart(index: number, part: Part) {
  const { [part]: _, ...rest } = props.value[index]!
  setMatch(index, rest)
}

// Only the program, since a title often changes while the window is open. An empty title would
// be in the way.
function fillIn(index: number, path: string) {
  const { title, ...rest } = props.value[index]!
  // It's open now, which it may not be when the icon is shown.
  void loadIcons([fileName(path)])
  setMatch(index, { ...(title?.text && { title }), ...rest, exe: newMatch('equals', fileName(path)) })
}

function moveUp(index: number) {
  const matches = [...props.value]
  matches.splice(index - 1, 0, ...matches.splice(index, 1))
  emit('edit', matches, false)
}
</script>

<template>
  <div class="space-y-2">
    <div
      v-for="(match, index) in value"
      :key="index"
      class="space-y-2 rounded-md p-2 ring ring-default"
      data-window
    >
      <div class="flex items-center gap-0.5">
        <span class="flex-1 text-[13px]/4.5 text-dimmed">{{ index ? 'Or' : 'Window' }}</span>
        <InputsAppButton @pick="fillIn(index, $event.path)" />
        <UButton
          v-if="value.length > 1"
          icon="i-lucide-arrow-up"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Try earlier"
          :disabled="index === 0"
          @click="moveUp(index)"
        />
        <UButton
          v-if="value.length > 1 || removable"
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove window"
          @click="emit('edit', value.toSpliced(index, 1), false)"
        />
      </div>

      <template
        v-for="{ key, label, suggest } in PARTS"
        :key="key"
      >
        <InputsTextMatch
          v-if="match[key]"
          :label="label"
          :value="match[key]"
          :suggest="suggest"
          @edit="(part, typing) => setMatch(index, { ...match, [key]: part }, typing)"
          @done="emit('done')"
          @remove="removePart(index, key)"
        />
      </template>

      <div
        v-if="PARTS.some(({ key }) => !match[key])"
        class="flex flex-wrap gap-0.5"
      >
        <UButton
          v-for="{ key, label } in PARTS.filter(({ key }) => !match[key])"
          :key="key"
          :label="label"
          icon="i-lucide-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="addPart(index, key)"
        />
      </div>
    </div>

    <UButton
      label="Add another window"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="emit('edit', [...value, { exe: newMatch('equals') }], false)"
    />
  </div>
</template>
