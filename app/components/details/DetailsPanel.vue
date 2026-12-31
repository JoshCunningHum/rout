<script setup lang="ts">
import type { DetailsEdit, DetailsState } from '~/lib/details'

// The form of one node. Used beside the node and in its own window, so it only reads `state` and
// reports edits.
const props = defineProps<{ state: DetailsState }>()
const emit = defineEmits<{ edit: [edit: DetailsEdit] }>()

provideDetails(() => props.state, edit => emit('edit', edit))

const root = useTemplateRef<HTMLElement>('root')
defineExpose({
  focusFirstField() {
    root.value?.querySelector<HTMLElement>('[data-fields] :is(input, textarea, button)')?.focus()
  }
})
</script>

<template>
  <div
    ref="root"
    class="p-3"
  >
    <DetailsNode
      v-if="state.node"
      :key="state.node.id"
      :node="state.node"
    />
  </div>
</template>
