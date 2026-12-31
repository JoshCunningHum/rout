<script setup lang="ts">
// What to set before a recording starts. Changes are kept for the next one.
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ start: [] }>()

const options = useRecordOptions()

const INPUTS = [
  { key: 'mouse', other: 'keyboard', label: 'Mouse', icon: 'i-lucide-mouse' },
  { key: 'keyboard', other: 'mouse', label: 'Keyboard', icon: 'i-lucide-keyboard' }
] as const

// `of` is the input that it only matters for.
const KEEPS = [
  { key: 'mousePaths', label: 'Mouse paths', of: 'mouse' },
  { key: 'keyHoldTimes', label: 'Key hold times', of: 'keyboard' },
  { key: 'keyDelays', label: 'Delays between keys', of: 'keyboard' },
  { key: 'pauses', label: 'Pauses between actions' }
] as const

// One always stays on.
function toggle({ key, other }: typeof INPUTS[number]) {
  if (options.value[other]) options.value[key] = !options.value[key]
}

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
        <UFieldGroup
          class="w-full"
          aria-label="What to record"
        >
          <UButton
            v-for="input in INPUTS"
            :key="input.key"
            :icon="input.icon"
            :label="input.label"
            :color="options[input.key] ? 'primary' : 'neutral'"
            :variant="options[input.key] ? 'soft' : 'outline'"
            :aria-pressed="options[input.key]"
            class="flex-1 justify-center"
            @click="toggle(input)"
          />
        </UFieldGroup>
        <USwitch
          v-for="keep in KEEPS"
          :key="keep.key"
          v-model="options[keep.key]"
          :label="keep.label"
          :disabled="'of' in keep && !options[keep.of]"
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
        <p
          v-if="options.keyboard"
          class="text-xs text-dimmed"
        >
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
