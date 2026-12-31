<script setup lang="ts">
// A small question right where the mouse is, instead of a dialog in the middle of the window.
const props = defineProps<{
  // In window pixels.
  at: { x: number, y: number }
  title: string
  description?: string
  confirmLabel: string
}>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ confirm: [] }>()

const reference = computed(() => {
  const { x, y } = props.at
  return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }
})

function confirm() {
  open.value = false
  emit('confirm')
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :reference="reference"
    :content="{ side: 'bottom', align: 'start', sideOffset: 4, collisionPadding: 8 }"
  >
    <template #content>
      <div class="w-56 space-y-2 p-3">
        <p class="text-sm wrap-break-word text-highlighted">
          {{ title }}
        </p>
        <p
          v-if="description"
          class="text-xs text-muted"
        >
          {{ description }}
        </p>
        <div class="flex gap-1.5">
          <UButton
            :label="confirmLabel"
            color="error"
            size="sm"
            @click="confirm"
          />
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="open = false"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>
