<script setup lang="ts">
import { pointsOf } from '~/lib/editor/functions'
import type { FunctionNode, FunctionPoint } from '~/types/space'

// The points of a function, in the order they have on its border.
const props = defineProps<{ node: FunctionNode }>()
const details = useDetails()

const lists = computed(() => ([
  { direction: 'in', label: 'Inputs', add: 'Add an input' },
  { direction: 'out', label: 'Outputs', add: 'Add an output' }
] as const).map(list => ({ ...list, points: pointsOf(props.node, list.direction) })))

function rename(point: FunctionPoint, label: string) {
  details.edit({ type: 'point', id: props.node.id, pointId: point.id, change: { label }, typing: true })
}
</script>

<template>
  <section
    v-for="list in lists"
    :key="list.direction"
    class="space-y-1"
  >
    <h3 class="text-[13px]/4.5 font-medium text-default">
      {{ list.label }}
    </h3>
    <div
      v-for="point in list.points"
      :key="point.id"
      class="flex items-center gap-0.5"
    >
      <DetailsText
        :value="point.label"
        placeholder="Name"
        variant="none"
        aria-label="Name"
        @edit="rename(point, $event)"
      />
      <UButton
        icon="i-lucide-x"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Remove"
        @click="details.edit({ type: 'removePoint', id: node.id, pointId: point.id })"
      />
    </div>
    <UButton
      :label="list.add"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="details.edit({ type: 'addPoint', id: node.id, direction: list.direction })"
    />
  </section>
</template>
