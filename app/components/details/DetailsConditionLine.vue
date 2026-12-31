<script setup lang="ts">
import { isLine } from '~/lib/nodes/conditions'
import { conditionProblem } from '~/lib/nodes/validation'
import { conditionSummary, conditionText, emptyCondition } from '~/lib/nodes/values'
import type { Condition } from '~/types/space'

// A condition in the small form. One line can be typed here, and blocks open in the dialog.
const props = defineProps<{ value: Condition }>()
const emit = defineEmits<{ edit: [value: Condition], open: [] }>()
const details = useDetails()

const problem = computed(() => isLine(props.value) ? undefined : conditionProblem(props.value, details.state.variables))
</script>

<template>
  <DetailsFormula
    v-if="isLine(value)"
    :value="conditionText(value)"
    :rule="{ type: 'boolean' }"
    placeholder="$health < 30 && !$paused"
    aria-label="Condition"
    @edit="emit('edit', emptyCondition($event))"
  />
  <div v-else>
    <UButton
      :label="conditionSummary(value)"
      trailing-icon="i-lucide-pencil"
      size="sm"
      color="neutral"
      variant="outline"
      class="text-sm/4"
      block
      :ui="{ base: 'justify-between', label: 'truncate' }"
      @click="emit('open')"
    />
    <p
      v-if="problem"
      class="mt-1 text-[13px]/4.5 wrap-break-word text-error"
      role="status"
    >
      {{ problem }}
    </p>
  </div>
</template>
