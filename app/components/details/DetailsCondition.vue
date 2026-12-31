<script setup lang="ts">
import { canSplit, isLine, newBlockIn, splitIntoBlocks, unwrapped, withAnother, type ConditionGroup } from '~/lib/nodes/conditions'
import { formulaProblem } from '~/lib/nodes/validation'
import { conditionText, emptyCondition } from '~/lib/nodes/values'
import type { Condition } from '~/types/space'

// A condition as blocks inside each other. This component is also used for what is in a block, and only
// ever reports a whole new condition.
const props = defineProps<{
  value: Condition
  // In a block.
  nested?: boolean
}>()
const emit = defineEmits<{ edit: [value: Condition, typing: boolean], remove: [] }>()
const details = useDetails()

const MATCHES = [{ value: 'all', label: 'All' }, { value: 'any', label: 'Any' }, { value: 'none', label: 'None' }]

const text = computed(() => conditionText(props.value))
const splittable = computed(() => isLine(props.value) && canSplit(text.value)
  && !formulaProblem(text.value, details.state.variables, { type: 'boolean' }))

const inner = computed(() => props.value.kind === 'group' ? unwrapped(props.value) : undefined)

function setInner(group: ConditionGroup, index: number, condition: Condition, typing: boolean) {
  emit('edit', { ...group, conditions: group.conditions.with(index, condition) }, typing)
}

// A block goes with the last condition in it, since an empty All would always be true.
function removeInner(group: ConditionGroup, index: number) {
  if (group.conditions.length > 1) emit('edit', { ...group, conditions: group.conditions.toSpliced(index, 1) }, false)
  else if (props.nested) emit('remove')
  else emit('edit', emptyCondition(), false)
}

const ADD: { label: string, create: () => Condition }[] = [
  { label: 'Condition', create: () => emptyCondition() },
  { label: 'Block', create: () => newBlockIn(props.value.kind === 'group' ? props.value.match : 'all') },
  { label: 'Active window', create: () => ({ kind: 'activeWindow', windows: [{ exe: { compare: 'equals', text: '', matchCase: false } }] }) }
]
</script>

<template>
  <div
    class="min-w-0 space-y-2"
    data-condition
  >
    <template v-if="value.kind === 'group'">
      <div class="flex items-center gap-1">
        <USelect
          :model-value="value.match"
          :items="MATCHES"
          size="sm"
          class="w-24"
          aria-label="How many have to be true"
          @update:model-value="emit('edit', { ...value, match: $event as ConditionGroup['match'] }, false)"
        />
        <span class="flex-1 text-[13px]/4.5 text-dimmed">of these {{ value.match === 'any' ? 'is' : 'are' }} true</span>
        <UButton
          v-if="inner"
          label="Unwrap"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="emit('edit', inner, false)"
        />
        <UButton
          v-if="nested"
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove block"
          @click="emit('remove')"
        />
      </div>
      <div class="ms-2 space-y-2 border-s border-accented ps-3">
        <DetailsCondition
          v-for="(condition, index) in value.conditions"
          :key="index"
          :value="condition"
          nested
          @edit="(changed, typing) => setInner(value as ConditionGroup, index, changed, typing)"
          @remove="removeInner(value as ConditionGroup, index)"
        />
      </div>
    </template>

    <div
      v-else-if="value.kind === 'activeWindow'"
      class="space-y-1"
    >
      <div class="flex items-center">
        <span class="flex-1 text-[13px]/4.5 text-muted">Active window</span>
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove active window"
          @click="nested ? emit('remove') : emit('edit', emptyCondition(), false)"
        />
      </div>
      <InputsWindowMatches
        :value="value.windows"
        @edit="(windows, typing) => emit('edit', { kind: 'activeWindow', windows }, typing)"
        @done="details.edit({ type: 'seal' })"
      />
    </div>

    <div
      v-else
      class="flex items-start gap-1"
    >
      <DetailsFormula
        :value="text"
        :rule="{ type: 'boolean' }"
        placeholder="$health < 30"
        aria-label="Condition"
        @edit="emit('edit', emptyCondition($event), true)"
      />
      <UButton
        v-if="splittable"
        icon="i-lucide-list-tree"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Split into blocks"
        title="Split into blocks"
        @click="emit('edit', splitIntoBlocks(text), false)"
      />
      <UButton
        v-if="nested"
        icon="i-lucide-x"
        size="sm"
        color="neutral"
        variant="ghost"
        aria-label="Remove condition"
        @click="emit('remove')"
      />
    </div>

    <div
      v-if="!nested || value.kind === 'group'"
      class="flex flex-wrap gap-0.5"
      :class="{ 'ms-2 border-s border-accented ps-2': value.kind === 'group' }"
    >
      <UButton
        v-for="{ label, create } in ADD"
        :key="label"
        :label="label"
        icon="i-lucide-plus"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="emit('edit', withAnother(value, create()), false)"
      />
    </div>
  </div>
</template>
