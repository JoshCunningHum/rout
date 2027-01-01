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
    aria-label="Variables"
  >
    <div class="flex items-center gap-2 border-b border-default px-3 py-1.5">
      <UInput
        v-model="search"
        icon="i-lucide-search"
        placeholder="Search"
        aria-label="Search variables"
        variant="none"
        size="sm"
        class="min-w-0 flex-1"
      />
      <UTooltip text="Add a variable">
        <UButton
          icon="i-lucide-plus"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="Add a variable"
          @click="add"
        />
      </UTooltip>
    </div>
    <div
      ref="list"
      class="min-h-0 divide-y divide-default overflow-y-auto"
    >
      <DetailsVariable
        v-for="variable in shown"
        :key="variable.id"
        :variable="variable"
      />
      <p
        v-if="!shown.length"
        class="p-3 text-sm text-dimmed"
      >
        {{ state.variables.length ? 'No variable has this in its name.' : 'No variables yet.' }}
      </p>
    </div>
  </section>
</template>
