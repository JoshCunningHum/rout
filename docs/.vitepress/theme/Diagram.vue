<!-- A mermaid diagram, drawn in the browser in the site's light or dark theme, shown in a zoomable frame; the expand
     button opens it full screen. -->
<script setup lang="ts">
import { useData } from 'vitepress'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Viewer from './Viewer.vue'

const props = defineProps<{ graph?: string, drawing?: string }>()
const { isDark } = useData()
const svg = ref('')
const error = ref('')
const open = ref(false)

let drawn = 0
async function draw() {
  // A ready-made SVG: nothing to render.
  if (props.drawing) {
    svg.value = decodeURIComponent(props.drawing)
    return
  }
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isDark.value ? 'dark' : 'neutral' })
  try {
    svg.value = (await mermaid.render(`diagram-${Date.now().toString(36)}-${++drawn}`, decodeURIComponent(props.graph ?? ''))).svg
    error.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

const onKey = (e: KeyboardEvent) => {
  if (open.value && e.key === 'Escape') open.value = false
}
watch(open, o => document.documentElement.classList.toggle('diagram-open', o))
onMounted(() => {
  void draw()
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.documentElement.classList.remove('diagram-open')
})
watch(isDark, () => void draw())
</script>

<template>
  <pre
    v-if="error"
    class="diagram-error"
  >{{ error }}</pre>
  <div
    v-else-if="!svg"
    class="diagram-loading"
  >
    Drawing the diagram…
  </div>
  <template v-else>
    <Viewer
      :svg="svg"
      @expand="open = true"
    />
    <Teleport to="body">
      <div
        v-if="open"
        class="diagram-overlay"
        @click.self="open = false"
      >
        <Viewer
          :svg="svg"
          fill
          @close="open = false"
        />
      </div>
    </Teleport>
  </template>
</template>
