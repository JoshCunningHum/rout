<script setup lang="ts">
import type { FunctionNode } from '~/types/space'

// What calls give a function, with what each one starts with.
const props = defineProps<{ node: FunctionNode }>()
const details = useDetails()
const list = useTemplateRef<HTMLElement>('list')

// The new one is at the end, ready to get its name. In a window of its own, it only comes back a moment later.
const isAdding = ref(false)
function add() {
  isAdding.value = true
  details.edit({ type: 'addVariable', functionId: props.node.id })
}
watch(() => props.node.parameters?.length ?? 0, async (count, before) => {
  if (!isAdding.value || count <= before) return
  isAdding.value = false
  await nextTick()
  list.value?.lastElementChild?.querySelector('input')?.select()
})
</script>

<template>
  <section class="space-y-1">
    <h3 class="text-[13px]/4.5 font-medium text-default">
      Parameters
    </h3>
    <div
      v-if="node.parameters?.length"
      ref="list"
      class="-mx-3 divide-y divide-default border-y border-default"
    >
      <DetailsVariable
        v-for="parameter in node.parameters"
        :key="parameter.id"
        :variable="parameter"
      />
    </div>
    <UButton
      label="Add a parameter"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="add"
    />
  </section>
</template>
