<script setup lang="ts">
import { caseRule } from '~/lib/nodes/validation'
import { draft, formulaText } from '~/lib/nodes/values'
import type { SwitchNode, Value } from '~/types/space'

// What the value of a Switch has to equal.
defineProps<{ node: SwitchNode, value: Value }>()
const emit = defineEmits<{ edit: [value: Value] }>()
const details = useDetails()
</script>

<template>
  <DetailsFormula
    :value="formulaText(value)"
    :rule="caseRule(node, details.state.variables)"
    placeholder="'scout'"
    aria-label="Case"
    @edit="emit('edit', draft($event))"
  />
</template>
