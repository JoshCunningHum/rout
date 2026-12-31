<script setup lang="ts">
import { CANVAS_SHORTCUTS } from '~/lib/canvas-shortcuts'

const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <UModal
    v-model:open="open"
    title="Shortcuts"
    :ui="{ content: 'max-w-md' }"
  >
    <template #body>
      <div class="space-y-6">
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
              <dd class="flex gap-3">
                <span
                  v-for="keys in item.keys"
                  :key="keys.join()"
                  class="flex gap-0.5"
                >
                  <UKbd
                    v-for="key in keys"
                    :key="key"
                    :value="key"
                  />
                </span>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </template>
  </UModal>
</template>
