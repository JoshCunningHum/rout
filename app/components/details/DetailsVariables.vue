<script setup lang="ts">
import type { DetailsEdit, DetailsState } from '~/lib/details'

// The variables of the space. Only the list scrolls.
const props = defineProps<{ state: DetailsState }>()
const emit = defineEmits<{ edit: [edit: DetailsEdit] }>()

provideDetails(() => props.state, edit => emit('edit', edit))

const root = useTemplateRef<HTMLElement>('root')
const list = useTemplateRef<HTMLElement>('list')
useReleaseFocus(root)

const search = ref('')
const shown = computed(() => {
  const wanted = search.value.trim().replace(/^\$/, '').toLowerCase()
  return props.state.variables.filter(({ name }) => name.toLowerCase().includes(wanted))
})

// The new one is at the end, ready to get its name.
async function add() {
  search.value = ''
  emit('edit', { type: 'addVariable' })
  await nextTick()
  const added = list.value?.lastElementChild
  added?.scrollIntoView({ block: 'nearest' })
  added?.querySelector('input')?.select()
}
</script>

<template>
  <section
    ref="root"
    class="flex min-h-0 flex-1 flex-col"
  >
    <div class="space-y-2 p-3">
      <h3 class="text-[13px]/4.5 font-medium text-default">
        Variables
      </h3>
      <div class="flex gap-2">
        <UInput
          v-model="search"
          icon="i-lucide-search"
          placeholder="Search"
          aria-label="Search variables"
          size="sm"
          class="min-w-0 flex-1"
        />
        <UButton
          label="Add a variable"
          icon="i-lucide-plus"
          class="shrink-0 text-sm/4"
          size="sm"
          color="neutral"
          variant="outline"
          @click="add"
        />
      </div>
    </div>
    <div
      ref="list"
      class="min-h-0 space-y-1.5 overflow-y-auto px-3 pt-px pb-3"
    >
      <DetailsVariable
        v-for="variable in shown"
        :key="variable.id"
        :variable="variable"
      />
      <p
        v-if="!shown.length"
        class="text-sm text-dimmed"
      >
        {{ state.variables.length ? 'No variable has this in its name.' : 'No variables yet.' }}
      </p>
    </div>
  </section>
</template>
