<script setup lang="ts">
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { SpaceEditor } from '~/composables/use-space-editor'
import { detailsState, isForCanvas } from '~/lib/details'
import { countTriggers } from '~/lib/editor/triggers'

// One space: its canvas. Nuxt makes a new page for each id.
const id = String((useRoute().params as { id: string }).id)

const store = useSpaceStore()
const { library, setTriggerCount } = useLibrary()
const lastSpace = useLocalStorage('rout:last-space', '')
const toast = useToast()

const editor = shallowRef<SpaceEditor | null>(null)
const name = computed(() => library.value.spaces.find(space => space.id === id)?.name ?? '')
const failure = ref<string | null>(null)

async function load() {
  try {
    const [graph, screenshots, paths] = await Promise.all([store.loadGraph(id), store.loadScreenshots(id), store.loadPaths(id)])
    editor.value = useSpaceEditor(graph, {
      async save(graph) {
        await store.saveGraph(id, graph)
        setTriggerCount(id, countTriggers(graph))
      },
      screenshots,
      saveScreenshot: screenshot => store.saveScreenshot(id, screenshot),
      deleteScreenshots: store.deleteScreenshots,
      paths,
      savePaths: paths => store.savePaths(id, paths),
      deletePaths: store.deletePaths
    })
    lastSpace.value = id
  } catch (error) {
    failure.value = error instanceof Error ? error.message : String(error)
  }
}

void load()

// Saving

watch(() => editor.value?.saveError, (message) => {
  if (message) toast.add({ id: 'save-error', title: 'Your last changes aren\'t saved', description: message, color: 'error', duration: 0 })
  else toast.remove('save-error')
})

// Stays here when saving fails, since leaving would lose the changes.
async function saveFirst() {
  await editor.value?.close()
  return !editor.value?.saveError
}

onBeforeRouteLeave(saveFirst)
onBeforeRouteUpdate(saveFirst)
useBeforeClose(() => editor.value?.close())

// Files. An import can change this space, so it's closed until that is done.

const { openSpace } = useSpaceFiles()

const inFiles = {
  id,
  async save() {
    await editor.value?.flush()
    return !editor.value?.saveError
  },
  async closedWhile(change: () => Promise<void>) {
    if (!await saveFirst()) throw new Error('The last changes of this space couldn\'t be saved')
    editor.value = null
    try {
      await change()
    } finally {
      await load()
    }
  }
}
openSpace.value = inFiles
onBeforeUnmount(() => {
  if (openSpace.value === inFiles) openSpace.value = null
})

// Nodes in their own windows

const canvas = useTemplateRef('canvas')
const { source, onEdit } = useDetailsWindows()

watch(editor, (open) => {
  if (open) source.value = { spaceId: id, stateOf: nodeId => detailsState(open, nodeId) }
})
onBeforeUnmount(() => {
  if (source.value?.spaceId === id) source.value = null
})

onEdit(({ spaceId, edit }) => {
  if (spaceId !== id) return
  canvas.value?.edit(edit)
  if (!isForCanvas(edit)) return
  // The canvas is in this window, and the button was in the other.
  if (isTauri()) void getCurrentWindow().setFocus()
  else window.focus()
})
</script>

<template>
  <div class="relative min-w-0 flex-1">
    <UEmpty
      v-if="failure"
      icon="i-lucide-triangle-alert"
      title="The space didn't open"
      :description="failure"
      class="h-full"
    />
    <CanvasSpaceCanvas
      v-else-if="editor"
      ref="canvas"
      :editor="editor"
      :space-id="id"
      :space-name="name"
    />
  </div>
</template>
