<script setup lang="ts">
import { toNotation } from '~/lib/keys'

// Keys in Neovim's notation, typed or recorded.
const props = defineProps<{ value: string }>()
const emit = defineEmits<{ edit: [keys: string, typing: boolean] }>()

const open = ref(false)
const recorded = ref('')

watch(open, () => recorded.value = '')

// Before anything else sees them, so no shortcut runs and Esc or Enter can be recorded too. That is
// why the buttons only work with the mouse.
useEventListener(window, 'keydown', (event) => {
  if (!open.value) return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (!event.repeat) recorded.value += toNotation(event) ?? ''
}, { capture: true })

function confirm() {
  if (recorded.value !== props.value) emit('edit', recorded.value, false)
  open.value = false
}
</script>

<template>
  <UFieldGroup class="w-full">
    <DetailsText
      :value="value"
      code
      placeholder="<C-s>"
      @edit="emit('edit', $event, true)"
    />
    <UPopover
      v-model:open="open"
      :content="{ align: 'end' }"
    >
      <UButton
        icon="i-lucide-circle-dot"
        label="Record"
        class="text-sm/4"
        size="sm"
        color="neutral"
        variant="outline"
      />
      <template #content>
        <div class="w-64 space-y-2 p-3">
          <UInput
            :model-value="recorded"
            readonly
            placeholder="Press the keys"
            aria-label="Recorded keys"
            class="w-full"
            :ui="{ base: 'font-mono' }"
          />
          <div class="flex gap-1.5">
            <UButton
              label="Confirm"
              class="text-sm/4"
              size="sm"
              :disabled="!recorded"
              @click="confirm"
            />
            <UButton
              label="Cancel"
              class="text-sm/4"
              size="sm"
              color="neutral"
              variant="ghost"
              @click="open = false"
            />
            <UButton
              label="Clear"
              size="sm"
              color="neutral"
              variant="ghost"
              class="ms-auto text-sm/4"
              :disabled="!recorded"
              @click="recorded = ''"
            />
          </div>
        </div>
      </template>
    </UPopover>
  </UFieldGroup>
</template>
