<script setup lang="ts">
import { definitionOf, parameterFields } from '~/lib/nodes/registry'
import type { CanvasNode } from '~/types/space'

const props = defineProps<{ node: CanvasNode }>()
const details = useDetails()

const definition = computed(() => definitionOf(props.node.kind))
// Stays open while an If turns into a Switch, which has other fields.
const conditionsOpen = ref(false)
const fields = computed(() => [
  ...definition.value.fields.filter(field => field.when?.(props.node) ?? true),
  ...(props.node.kind === 'functionCall' ? parameterFields(details.state.parameters) : [])
])
</script>

<template>
  <div class="space-y-4">
    <div class="flex items-center gap-2">
      <UIcon
        :name="definition.icon"
        class="size-4 shrink-0"
        :style="{ color: `var(--node-${definition.category})` }"
      />
      <DetailsText
        :value="node.label ?? ''"
        :placeholder="node.label ? definition.label : details.state.title"
        variant="none"
        aria-label="Name"
        @edit="details.edit({ type: 'rename', id: node.id, label: $event })"
      />
      <USwitch
        v-if="node.kind !== 'comment'"
        :model-value="node.enabled"
        aria-label="On"
        @update:model-value="details.edit({ type: 'toggle', ids: [node.id] })"
      />
    </div>

    <div
      data-fields
      class="space-y-4"
    >
      <DetailsField
        v-for="field in fields"
        :key="field.path"
        :node="node"
        :field="field"
        @conditions="conditionsOpen = true"
      />
      <p
        v-if="!fields.length"
        class="text-sm text-dimmed"
      >
        Nothing to set.
      </p>
    </div>

    <DetailsConditions
      v-if="node.kind === 'if' || node.kind === 'switch' || node.kind === 'loop'"
      v-model:open="conditionsOpen"
      :node="node"
    />
  </div>
</template>
