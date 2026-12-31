<script setup lang="ts">
import { NODE_CATEGORIES } from '~/constants/nodes'
import { outerPorts } from '~/lib/editor/functions'
import { NODES, NODE_KINDS, createNode } from '~/lib/nodes/registry'
import type { WireEnd } from '~/composables/use-space-editor'
import type { NodeKind } from '~/types/space'

// A searchable list of nodes, at a point inside the canvas element.
const props = defineProps<{
  x: number
  y: number
  // The size of the canvas, to stay inside it.
  bounds: { width: number, height: number }
  // Set while wiring: only nodes with a point to end the wire on are listed.
  wireFrom?: WireEnd
  // Inside a function, where no other one can go.
  inFunction?: boolean
}>()
const emit = defineEmits<{ pick: [kind: NodeKind], record: [how: 'now' | 'switch' | 'setup'], close: [] }>()

const RECENT_LIMIT = 5

const search = ref('')
const recent = useLocalStorage<NodeKind[]>('rout:recent-nodes', [])

function pick(kind: NodeKind) {
  recent.value = [kind, ...recent.value.filter(item => item !== kind)].slice(0, RECENT_LIMIT)
  emit('pick', kind)
}

function toItem(kind: NodeKind) {
  const { label, icon, category, keywords } = NODES[kind]
  return {
    label,
    icon,
    keywords,
    // Its category's color, for the icon.
    style: `--node-color: var(--node-${category})`,
    onSelect: () => pick(kind)
  }
}

const recordItems = ([
  ['now', 'Record', 'i-lucide-circle-dot'],
  ['switch', 'Switch to and record', 'i-lucide-app-window'],
  ['setup', 'Record...', 'i-lucide-settings-2']
] as const).map(([how, label, icon]) => ({
  label,
  icon,
  keywords: 'recording macro capture options',
  style: '--node-color: var(--ui-text-highlighted)',
  onSelect: () => emit('record', how)
}))

const NO_CONTEXT = { variableName: () => undefined, nodeTitle: () => undefined, functionOf: () => undefined }

const kinds = computed(() => NODE_KINDS.filter((kind) => {
  if (NODES[kind].hidden || (kind === 'function' && props.inFunction)) return false
  // Which points a call has isn't known until its function is picked.
  if (!props.wireFrom || kind === 'functionCall') return true
  const { inputs, outputs } = outerPorts(createNode(kind, { x: 0, y: 0 }), NO_CONTEXT)
  return (props.wireFrom.type === 'source' ? inputs : outputs).length
}))

// Groups have no labels, only a line between them. The last used nodes are left out of their own
// category, so nothing is listed twice.
const groups = computed(() => {
  const last = search.value ? [] : recent.value.filter(kind => kinds.value.includes(kind))
  return [
    { id: 'record', items: recordItems },
    { id: 'recent', items: last.map(toItem) },
    ...NODE_CATEGORIES.map(({ id }) => ({
      id,
      items: kinds.value.filter(kind => NODES[kind].category === id && !last.includes(kind)).map(toItem)
    }))
  ].filter(group => group.items.length)
})
</script>

<template>
  <CanvasMenu
    v-model:search="search"
    :x="x"
    :y="y"
    :bounds="bounds"
    :groups="groups"
    placeholder="Add a node"
    scroll-key="add"
    @close="emit('close')"
  />
</template>
