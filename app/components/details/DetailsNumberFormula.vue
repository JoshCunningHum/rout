<script setup lang="ts">
import { formulaProblem, type FormulaRule } from '~/lib/nodes/validation'

// A number, or a formula that gives one. The button switches between them.
const props = defineProps<{ value: string, min?: number, max?: number, step?: number, placeholder?: string }>()
const emit = defineEmits<{ edit: [text: string] }>()
const details = useDetails()

const number = computed(() => props.value.trim() && Number.isFinite(Number(props.value)) ? Number(props.value) : undefined)
const rule = computed((): FormulaRule => ({ type: 'number', min: props.min, max: props.max }))
// A number field can't show one that is outside its limits either.
const needsFormula = () => !!formulaProblem(props.value, details.state.readable, rule.value)
  || (!!props.value.trim() && number.value === undefined)
const typing = ref(needsFormula())

// Undo can bring a formula back.
watch(() => props.value, () => {
  if (needsFormula()) typing.value = true
})

function toggle() {
  typing.value = !typing.value
  // The number field can't show it, so it goes. Undo brings it back.
  if (!typing.value && needsFormula()) emit('edit', '')
}
</script>

<template>
  <UFieldGroup class="w-full">
    <DetailsFormula
      v-if="typing"
      :value="value"
      :rule="rule"
      :placeholder="placeholder ?? '$delay * 2'"
      @edit="emit('edit', $event)"
    />
    <InputsNumber
      v-else
      :value="number"
      :min="min"
      :max="max"
      :step="step"
      :placeholder="placeholder"
      @edit="emit('edit', $event === undefined ? '' : String($event))"
      @done="details.edit({ type: 'seal' })"
    />
    <UButton
      :icon="typing ? 'i-lucide-hash' : 'i-lucide-square-function'"
      size="sm"
      color="neutral"
      variant="outline"
      :aria-label="typing ? 'Use a number' : 'Use a formula'"
      :title="typing ? 'Use a number' : 'Use a formula'"
      @click="toggle"
    />
  </UFieldGroup>
</template>
