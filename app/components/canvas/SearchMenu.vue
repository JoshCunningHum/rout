<script setup lang="ts">
import { excerpt, type NodeMatch } from '~/lib/editor/search'
import { definitionOf, nodeColor, nodeTitle, type SummaryContext } from '~/lib/nodes/registry'

// Finds nodes. Picking one goes there, and this stays open for the next one.
const props = defineProps<{
  x: number
  y: number
  bounds: { width: number, height: number }
  matches: NodeMatch[]
  context: SummaryContext
  // The name of the function or group around a node.
  groupOf: (id: string) => string | undefined
  keepsOpen: (press: PointerEvent) => boolean
}>()
const emit = defineEmits<{ pick: [id: string], close: [] }>()
const search = defineModel<string>('search', { required: true })

const ROWS = 6
const ROW = 48
// Of the field above the list.
const TOP = 49

const rows = computed(() => props.matches.map(({ node, found }) => {
  const { icon, label: type } = definitionOf(node.kind)
  const title = found.find(({ place }) => place === 'title')
  const typed = found.find(({ place }) => place === 'type')
  const other = found.find(({ place }) => place !== 'title' && place !== 'type')
  const group = props.groupOf(node.id)
  const name = nodeTitle(node, props.context)
  return {
    label: name,
    icon,
    style: `--node-color: ${nodeColor(node, props.context)}`,
    class: 'h-12 items-center',
    title: { text: name, ranges: title?.ranges },
    type: type === name ? undefined : { text: type, ranges: typed?.ranges },
    field: other?.label,
    other: other ? excerpt(other.text, other.ranges) : { text: group ? `In ${group}` : '' },
    onSelect: () => emit('pick', node.id)
  }
}))
const groups = computed(() => [{ id: 'nodes', ignoreFilter: true, items: rows.value }])
</script>

<template>
  <CanvasMenu
    v-model:search="search"
    :x="x"
    :y="y"
    :bounds="bounds"
    :groups="groups"
    :width="360"
    :height="TOP + ROWS * ROW"
    :limit="Infinity"
    :keeps-open="keepsOpen"
    placeholder="Find in this space"
    empty="Finds titles, kinds of nodes, labels, and what is in their forms."
    data-search
    @close="emit('close')"
  >
    <template #item-label="{ item }">
      <CanvasMatchedText
        class="text-highlighted"
        v-bind="item.title"
      />
      <CanvasMatchedText
        v-if="item.type"
        class="ms-1.5 text-dimmed"
        v-bind="item.type"
      />
    </template>
    <template #item-description="{ item }">
      <span v-if="item.field">{{ item.field }}: </span>
      <CanvasMatchedText v-bind="item.other" />
    </template>
  </CanvasMenu>
</template>
