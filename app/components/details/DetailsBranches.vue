<script setup lang="ts">
import type { CanvasNode } from '~/types/space'

// The branches of an If or the cases of a Switch in the small form. The dialog has room for more.
const props = defineProps<{ node: CanvasNode, label: string }>()
const emit = defineEmits<{ open: [] }>()

const { rows, set, add, remove, move } = useBranchRows(() => props.node)
</script>

<template>
  <section class="space-y-2">
    <div class="flex items-center">
      <h3 class="flex-1 text-[13px]/4.5 font-medium text-default">
        {{ label }}
      </h3>
      <UButton
        :label="node.kind === 'switch' ? 'Edit cases' : 'Edit conditions'"
        icon="i-lucide-maximize-2"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="emit('open')"
      />
    </div>

    <div
      v-for="(row, index) in rows"
      :key="row.id"
      class="space-y-1.5 rounded-md p-2 ring ring-default"
    >
      <div class="flex items-center gap-0.5">
        <DetailsText
          :value="row.label"
          :placeholder="row.placeholder"
          variant="none"
          aria-label="Name"
          @edit="set(index, 'label', $event || undefined, true)"
        />
        <UButton
          icon="i-lucide-arrow-up"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Check earlier"
          :disabled="index === 0"
          @click="move(index, index - 1)"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove"
          :disabled="rows.length === 1"
          @click="remove(index)"
        />
      </div>

      <DetailsConditionLine
        v-if="row.condition"
        :value="row.condition"
        @edit="set(index, 'condition', $event, true)"
        @open="emit('open')"
      />
      <DetailsCase
        v-else-if="row.value && node.kind === 'switch'"
        :node="node"
        :value="row.value"
        @edit="set(index, 'comparand', $event, true)"
      />
    </div>

    <UButton
      :label="node.kind === 'switch' ? 'Add a case' : 'Add a branch'"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="add"
    />
  </section>
</template>
