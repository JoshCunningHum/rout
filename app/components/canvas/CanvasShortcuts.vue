<script setup lang="ts">
import { CANVAS_SHORTCUTS } from '~/lib/canvas-shortcuts'
import { FUNCTION_GROUPS } from '~/lib/formula/functions'
import { functionHelp } from '~/lib/formula/suggest'

// The shortcuts of the canvas, and everything a formula can call.
const open = defineModel<boolean>('open', { required: true })

const tab = ref('shortcuts')
const search = ref('')
watch(open, () => search.value = '')

const ALL = FUNCTION_GROUPS.map(({ title, functions }) => ({
  title,
  functions: Object.keys(functions).map(name => ({ name, help: functionHelp(name) }))
}))

const found = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/)
  return ALL.map(({ title, functions }) => ({
    title,
    functions: functions.filter(({ help }) => {
      const about = `${title} ${help.title} ${help.type} ${help.description}`.toLowerCase()
      return words.every(word => about.includes(word))
    })
  })).filter(({ functions }) => functions.length)
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Shortcuts and functions"
    :ui="{ content: 'h-[min(44rem,calc(100dvh-4rem))] max-w-2xl', body: 'flex min-h-0 flex-1 flex-col gap-4 overflow-hidden' }"
  >
    <template #body>
      <UTabs
        v-model="tab"
        :items="[{ value: 'shortcuts', label: 'Shortcuts' }, { value: 'functions', label: 'Functions' }]"
        :content="false"
        size="sm"
        color="neutral"
        class="shrink-0"
      />

      <div
        v-if="tab === 'shortcuts'"
        class="min-h-0 flex-1 space-y-6 overflow-y-auto"
      >
        <section
          v-for="group in CANVAS_SHORTCUTS"
          :key="group.title"
        >
          <h3 class="mb-2 text-xs text-dimmed">
            {{ group.title }}
          </h3>
          <dl class="space-y-2">
            <div
              v-for="item in group.items"
              :key="item.label"
              class="flex items-center justify-between gap-4 text-sm"
            >
              <dt>{{ item.label }}</dt>
              <dd class="flex flex-wrap justify-end gap-x-3 gap-y-1">
                <span
                  v-for="keys in item.keys"
                  :key="keys.join()"
                  class="flex gap-0.5"
                >
                  <!-- Some say what to do with the mouse, which is longer than a key. -->
                  <UKbd
                    v-for="key in keys"
                    :key="key"
                    :value="key"
                    class="whitespace-nowrap normal-case"
                  />
                </span>
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <template v-else>
        <UInput
          v-model="search"
          icon="i-lucide-search"
          placeholder="Find a function"
          size="sm"
          class="w-full shrink-0"
          autofocus
        />
        <div class="min-h-0 flex-1 space-y-6 overflow-y-auto">
          <section
            v-for="group in found"
            :key="group.title"
          >
            <h3 class="mb-2 text-xs text-dimmed">
              {{ group.title }}
            </h3>
            <ul class="space-y-4">
              <li
                v-for="{ name, help } in group.functions"
                :key="name"
              >
                <DetailsFormulaHelp :help="help" />
              </li>
            </ul>
          </section>
          <p
            v-if="!found.length"
            class="text-sm text-dimmed"
          >
            Nothing found
          </p>
        </div>
      </template>
    </template>
  </UModal>
</template>
