<script setup lang="ts">
import { isTauri } from '@tauri-apps/api/core'
import { open as openFile } from '@tauri-apps/plugin-dialog'
import { checkFormula } from '~/lib/formula/check'
import { getPath } from '~/lib/editor/paths'
import { positionText, readRegion, regionText } from '~/lib/nodes/coordinates'
import { isDetection } from '~/lib/nodes/detection'
import type { NodeField } from '~/lib/nodes/registry'
import { conditionText, draft, emptyCondition, formulaText } from '~/lib/nodes/values'
import { fieldProblem, fieldRule } from '~/lib/nodes/validation'
import type { Picked } from '~/lib/picker/messages'
import type { CanvasNode, Condition, Value, WindowMatch } from '~/types/space'

// One entry of a node's `fields` in the registry.
const props = defineProps<{ node: CanvasNode, field: NodeField }>()
const details = useDetails()
const toast = useToast()

const value = computed(() => getPath(props.node, props.field.path))

function set(value: unknown, typing = false) {
  details.edit({ type: 'field', id: props.node.id, path: props.field.path, value, typing })
}

function setFormula(text: string) {
  set(text || !props.field.optional ? draft(text) : undefined, true)
}

const formula = computed(() => formulaText(value.value as Value | undefined))

// For the formula fields, which show their own mistakes.
const rule = computed(() => fieldRule(props.node, props.field, details.state.variables))
const problem = computed(() => {
  if (props.field.input === 'function' && !calledId.value) return 'This function was deleted, or can\'t be called from here'
  if (props.field.input === 'node' && targetId.value && !target.value) return 'It\'s on the other side of a function\'s border'
  return rule.value ? undefined : fieldProblem(props.node, props.field, details.state.variables)
})

function setCondition(text: string) {
  set(emptyCondition(text), true)
}

// A pattern isn't a formula, so it's saved as plain text.
function setPattern(text: string, typing: boolean) {
  set(text ? { kind: 'literal', type: 'text', value: text } satisfies Value : undefined, typing)
}

// Text in a formula has quotes. A path can hold one kind of them.
function setProgram(path: string) {
  set(draft(path.includes('\'') ? `"${path}"` : `'${path}'`))
}

async function browse() {
  if (!isTauri()) {
    toast.add({ id: 'browse', title: 'Files can only be picked in the app', description: 'You can type the path here.' })
    return
  }
  const path = await openFile({ title: 'Pick a program' })
  if (path) setProgram(path)
}

function setPicked(picked: Picked) {
  if (picked.kind === 'region') return set(draft(regionText(picked.box, picked.from)))
  if (picked.kind !== 'position') return
  const text = draft(positionText(picked.x, picked.y, picked.from))
  if (props.node.kind !== 'detectPixel') return set(text)
  // The color to look for is most likely the one that is there now.
  details.edit({
    type: 'fields',
    id: props.node.id,
    values: [{ path: props.field.path, value: text }, { path: 'color', value: draft(picked.color) }]
  })
}

const seal = () => details.edit({ type: 'seal' })

const variables = computed(() => details.state.variables.map(({ id, name }) => ({ value: id, label: `$${name}` })))

const variablesOpen = ref(false)

// Of the type the field or the node gives it, when that is clear already.
function createVariable(text: string) {
  const name = text.trim().replace(/^\$/, '')
  if (!name) return
  variablesOpen.value = false
  // Typed without the $, the list doesn't see that it's there already.
  const existing = details.state.variables.find(variable => variable.name === name)
  if (existing) return set(existing.id)

  const given = 'value' in props.node ? formulaText(props.node.value) : ''
  const type = props.field.creates ?? checkFormula(given, details.state.variables).type
  details.edit({
    type: 'createVariable',
    id: props.node.id,
    path: props.field.path,
    name,
    valueType: !type || type === 'any' ? 'text' : type
  })
}

// Nodes often share a name, so each needs its own value: the ids.
const keyOf = ({ nodeId, handleId }: { nodeId: string, handleId: string }) => `${nodeId}/${handleId}`
const targets = computed(() => details.state.targets.map(item => ({ value: keyOf(item), label: item.label })))
const targetId = computed(() => value.value ? keyOf(value.value as { nodeId: string, handleId: string }) : undefined)
const target = computed(() => details.state.targets.find(item => keyOf(item) === targetId.value))

// The function of a call. One that would call itself isn't in the list either.
const functions = computed(() => details.state.functions.map(({ id, label }) => ({ value: id, label })))
const calledId = computed(() => details.state.functions.find(({ id }) => id === value.value)?.id)

function setTarget(id: unknown) {
  const target = details.state.targets.find(item => keyOf(item) === id)
  set(target && { nodeId: target.nodeId, handleId: target.handleId })
}
</script>

<template>
  <DetailsBranches
    v-if="field.input === 'branches'"
    :node="node"
    :label="field.label"
  />

  <DetailsDetectionSetup
    v-else-if="field.input === 'detectionSetup' && isDetection(node)"
    :node="node"
  />

  <DetailsPoints
    v-else-if="field.input === 'points' && node.kind === 'function'"
    :node="node"
  />

  <section
    v-else-if="field.input === 'windows'"
    class="space-y-2"
  >
    <h3 class="text-[13px]/4.5 font-medium text-default">
      {{ field.label }}
    </h3>
    <InputsWindowMatches
      :value="(value as WindowMatch[])"
      @edit="set"
      @done="seal"
    />
  </section>

  <DetailsFormulas
    v-else-if="field.input === 'formulas'"
    :label="field.label"
    :help="field.help"
    :value="(value as Value[])"
    :rule="{ type: field.wants ?? 'any' }"
    placeholder="'--fullscreen'"
    @edit="set"
  />

  <UFormField
    v-else
    :label="field.label"
    :help="field.help"
    :error="problem"
    size="sm"
    :orientation="field.input === 'switch' ? 'horizontal' : 'vertical'"
  >
    <USwitch
      v-if="field.input === 'switch'"
      :model-value="!!value"
      @update:model-value="set($event)"
    />
    <InputsChoice
      v-else-if="field.input === 'choice'"
      :value="(value as string | string[] | undefined) ?? field.options![0]!.value"
      :options="field.options!"
      :multiple="field.multiple"
      @edit="set($event)"
    />
    <InputsSwatch
      v-else-if="field.input === 'swatch'"
      :value="(value as string | undefined)"
      :options="field.options!"
      @edit="set"
    />
    <USelectMenu
      v-else-if="field.input === 'variable'"
      v-model:open="variablesOpen"
      :model-value="(value as string | undefined)"
      :items="variables"
      value-key="value"
      :clear="field.optional"
      create-item
      placeholder="None"
      size="sm"
      class="w-full"
      @update:model-value="set($event ?? undefined)"
      @create="createVariable"
    >
      <template #create-item-label="{ item }">
        Create {{ item }}
      </template>
      <template #empty>
        Type a name to create a variable.
      </template>
    </USelectMenu>
    <UFieldGroup
      v-else-if="field.input === 'node'"
      class="w-full"
    >
      <USelectMenu
        :model-value="targetId"
        :items="targets"
        value-key="value"
        :clear="field.optional"
        placeholder="None"
        size="sm"
        class="min-w-0 flex-1"
        @update:model-value="setTarget"
      />
      <UButton
        icon="i-lucide-crosshair"
        size="sm"
        color="neutral"
        variant="outline"
        aria-label="Pick it on the canvas"
        title="Pick it on the canvas"
        @click="details.edit({ type: 'pickTarget', id: node.id })"
      />
    </UFieldGroup>
    <USelectMenu
      v-else-if="field.input === 'function'"
      :model-value="calledId"
      :items="functions"
      value-key="value"
      placeholder="None"
      size="sm"
      class="w-full"
      @update:model-value="$event && details.edit({ type: 'setFunction', id: node.id, functionId: $event })"
    />
    <InputsNumber
      v-else-if="field.input === 'number'"
      :value="(value as number | undefined)"
      :min="field.min"
      :max="field.max"
      :step="field.step"
      @edit="$event !== undefined && set($event, true)"
      @done="seal"
    />
    <DetailsNumberFormula
      v-else-if="field.input === 'numberFormula'"
      :value="formula"
      :min="field.min"
      :max="field.max"
      :step="field.step"
      @edit="setFormula"
    />
    <UFieldGroup
      v-else-if="field.input === 'position' || field.input === 'region'"
      class="w-full"
    >
      <DetailsFormula
        :rule="rule!"
        :value="formula"
        :placeholder="field.input === 'position' ? '[100, 200]' : '[0, 0, 400, 300]'"
        @edit="setFormula"
      />
      <InputsCoordinateButtons
        :kind="field.input"
        :current="readRegion(formula)"
        @pick="setPicked"
      />
    </UFieldGroup>
    <InputsColor
      v-else-if="field.input === 'color'"
      :value="formula"
      formula
      @edit="setFormula"
      @done="seal"
    />
    <DetailsFormula
      v-else-if="field.input === 'condition'"
      :rule="rule!"
      :value="conditionText(value as Condition)"
      placeholder="$health < 30 && !$paused"
      @edit="setCondition"
    />
    <UFieldGroup
      v-else-if="field.input === 'program'"
      class="w-full"
    >
      <DetailsFormula
        :rule="rule!"
        :value="formula"
        placeholder="'C:\Games\game.exe'"
        @edit="setFormula"
      />
      <InputsAppButton @pick="setProgram($event.path)" />
      <UButton
        icon="i-lucide-folder-search"
        size="sm"
        color="neutral"
        variant="outline"
        aria-label="Browse files"
        title="Browse files"
        @click="browse"
      />
    </UFieldGroup>
    <DetailsFormula
      v-else-if="field.input === 'formula'"
      :rule="rule!"
      :value="formula"
      @edit="setFormula"
    />
    <InputsKeys
      v-else-if="field.input === 'keys'"
      :value="String(value ?? '')"
      @edit="set"
    />
    <InputsScreen
      v-else-if="field.input === 'screen'"
      :value="(value as string | undefined)"
      @edit="set"
    />
    <InputsRegex
      v-else-if="field.input === 'regex'"
      :value="formula"
      :match-case="node.kind === 'detectText' && node.matchCase"
      @edit="setPattern"
    />
    <DetailsText
      v-else
      :value="String(value ?? '')"
      :multiline="field.multiline"
      :code="field.code"
      @edit="set($event, true)"
    />
  </UFormField>
</template>
