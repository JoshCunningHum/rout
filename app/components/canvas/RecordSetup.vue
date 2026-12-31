<script setup lang="ts">
// What to set before a recording starts. Changes are kept for the next one.
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ start: [] }>()

const options = useRecordOptions()

const KEEPS = [
  { key: 'mousePaths', label: 'Mouse paths' },
  { key: 'keyHoldTimes', label: 'Key hold times' },
  { key: 'keyDelays', label: 'Delays between keys' },
  { key: 'pauses', label: 'Pauses between actions' }
] as const

const ready = computed(() => !options.value.switchFirst || !!options.value.app.trim())

function start() {
  if (!ready.value) return
  open.value = false
  emit('start')
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Record"
    :ui="{ content: 'max-w-sm', footer: 'justify-end' }"
  >
    <template #body>
      <form
        id="record-setup"
        class="space-y-3"
        @submit.prevent="start"
      >
        <USwitch
          v-for="{ key, label } in KEEPS"
          :key="key"
          v-model="options[key]"
          :label="label"
          :ui="{ root: 'flex-row-reverse justify-between', wrapper: 'ms-0' }"
        />
        <USeparator />
        <USwitch
          v-model="options.switchFirst"
          label="Switch to an app first"
          :ui="{ root: 'flex-row-reverse justify-between', wrapper: 'ms-0' }"
        />
        <InputsWindowTitle
          v-if="options.switchFirst"
          :value="options.app"
          aria-label="Window title contains"
          @edit="options.app = $event"
        />
        <p class="text-xs text-dimmed">
          What you type is saved as plain text, so don't type passwords.
        </p>
      </form>
    </template>
    <template #footer>
      <UButton
        type="submit"
        form="record-setup"
        label="Start recording"
        :disabled="!ready"
      />
    </template>
  </UModal>
</template>
