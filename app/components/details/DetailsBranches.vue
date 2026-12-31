<script setup lang="ts">
import { choices, nodeOutputs, OPERATORS } from '~/lib/nodes/registry'
import { conditionText, draft, emptyCondition, formulaText } from '~/lib/nodes/values'
import { caseRule, type FormulaRule } from '~/lib/nodes/validation'
import type { Branch, CanvasNode, Case, Condition, ConditionOperator, SwitchNode, Value } from '~/types/space'

// The branches of an If or the cases of a Switch, in the order they are checked. See docs/design/conditions.md.
const props = defineProps<{ node: CanvasNode, label: string }>()
const details = useDetails()

const operators = choices(OPERATORS)

interface Row {
  id: string
  label: string
  // What the output is called without a label.
  placeholder: string
  path: string
  // For an If.
  condition?: Condition
  // For a Switch.
  compare?: { operator: ConditionOperator, comparand: Value, rule: FormulaRule }
}

const list = computed<{ path: string, items: (Branch | Case)[] }>(() => {
  if (props.node.kind === 'if') return { path: 'branches', items: props.node.branches }
  if (props.node.kind === 'switch') return { path: 'cases', items: props.node.cases }
  return { path: '', items: [] }
})

const rows = computed(() => {
  const outputs = nodeOutputs(props.node)
  return list.value.items.map((item, index): Row => {
    const path = `${list.value.path}.${index}`
    const row = { id: item.id, path, label: item.label ?? '', placeholder: item.label ? '' : outputs[index]!.label }
    return 'comparand' in item
      ? { ...row, compare: { operator: item.operator, comparand: item.comparand, rule: caseRule(props.node as SwitchNode, item, details.state.variables) } }
      : { ...row, condition: item.condition }
  })
})

function set(path: string, value: unknown, typing = false) {
  details.edit({ type: 'field', id: props.node.id, path, value, typing })
}

function setItems(items: (Branch | Case)[]) {
  set(list.value.path, items)
}

function add() {
  const id = crypto.randomUUID()
  setItems([...list.value.items, props.node.kind === 'switch'
    ? { id, operator: '==', comparand: draft(), matchCase: false }
    : { id, condition: emptyCondition() }])
}

function moveUp(index: number) {
  const items = [...list.value.items]
  items.splice(index - 1, 0, ...items.splice(index, 1))
  setItems(items)
}
</script>

<template>
  <section class="space-y-2">
    <h3 class="text-[13px]/4.5 font-medium text-default">
      {{ label }}
    </h3>

    <div
      v-for="(row, index) in rows"
      :key="row.id"
      class="space-y-1.5 rounded-md p-2 ring ring-default"
    >
      <div class="flex items-center gap-0.5">
        <DetailsText
          :value="row.label"
          :placeholder="row.placeholder"
          variant="none"
          aria-label="Name"
          @edit="set(`${row.path}.label`, $event || undefined, true)"
        />
        <UButton
          icon="i-lucide-arrow-up"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Check earlier"
          :disabled="index === 0"
          @click="moveUp(index)"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Remove"
          :disabled="rows.length === 1"
          @click="setItems(list.items.filter(item => item.id !== row.id))"
        />
      </div>

      <DetailsFormula
        v-if="row.condition"
        :value="conditionText(row.condition)"
        :rule="{ type: 'boolean' }"
        placeholder="$health < 30 && !$paused"
        aria-label="Condition"
        @edit="set(`${row.path}.condition`, emptyCondition($event), true)"
      />
      <div
        v-else-if="row.compare"
        class="flex gap-1.5"
      >
        <USelect
          :model-value="row.compare.operator"
          :items="operators"
          size="sm"
          class="w-32 shrink-0"
          aria-label="Operator"
          @update:model-value="set(`${row.path}.operator`, $event)"
        />
        <DetailsFormula
          :value="formulaText(row.compare.comparand)"
          :rule="row.compare.rule"
          placeholder="30"
          aria-label="Value"
          @edit="set(`${row.path}.comparand`, draft($event), true)"
        />
      </div>
    </div>

    <UButton
      :label="node.kind === 'switch' ? 'Add a case' : 'Add a branch'"
      icon="i-lucide-plus"
      class="text-sm/4"
      size="sm"
      color="neutral"
      variant="ghost"
      @click="add"
    />
  </section>
</template>
