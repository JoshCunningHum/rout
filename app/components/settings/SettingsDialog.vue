<script setup lang="ts">
export interface SettingsSection {
  id: string
  label: string
  icon: string
  // What is in it, to find it by.
  keywords: string
}

// Settings in sections: a searchable list on the left, and the chosen one on the right, in the slot with
// its id.
const props = defineProps<{ title: string, sections: SettingsSection[] }>()
const open = defineModel<boolean>('open', { required: true })

const search = ref('')
const chosen = ref('')

watch(open, () => search.value = '')

const found = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/)
  return props.sections.filter(({ label, keywords }) => words.every(word => `${label} ${keywords}`.toLowerCase().includes(word)))
})
const shown = computed(() => found.value.find(({ id }) => id === chosen.value) ?? found.value[0])
</script>

<template>
  <UModal
    v-model:open="open"
    :title="title"
    :ui="{
      content: 'h-[min(40rem,calc(100dvh-4rem))] max-w-4xl',
      header: 'min-h-12 px-4 py-2 sm:px-4',
      close: 'top-2.5',
      body: 'flex min-h-0 flex-1 overflow-hidden p-0 sm:p-0'
    }"
  >
    <template #body>
      <nav
        class="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-e border-default bg-muted p-3"
        aria-label="Sections"
      >
        <UInput
          v-model="search"
          icon="i-lucide-search"
          placeholder="Search"
          size="sm"
          class="mb-2 w-full"
          autofocus
        />
        <UButton
          v-for="{ id, label, icon } in found"
          :key="id"
          :label="label"
          :icon="icon"
          size="sm"
          color="neutral"
          :variant="id === shown?.id ? 'soft' : 'ghost'"
          class="text-sm/4"
          block
          :ui="{ base: 'justify-start' }"
          :aria-current="id === shown?.id"
          @click="chosen = id"
        />
        <p
          v-if="!found.length"
          class="px-2 py-1 text-sm text-dimmed"
        >
          Nothing found
        </p>
      </nav>
      <section
        v-if="shown"
        :key="shown.id"
        class="min-w-0 flex-1 space-y-6 overflow-y-auto p-6"
      >
        <h3 class="text-sm font-medium text-highlighted">
          {{ shown.label }}
        </h3>
        <slot :name="shown.id" />
      </section>
    </template>
  </UModal>
</template>
