<script setup lang="ts">
import { isTauri } from '@tauri-apps/api/core'
import { open as openFile, save as saveFile } from '@tauri-apps/plugin-dialog'
import { checkFormula } from '~/lib/formula/check'
import { getPath } from '~/lib/editor/paths'
import { positionText, readRegion, regionText } from '~/lib/nodes/coordinates'
import { isDetection, type Screenshot } from '~/lib/nodes/detection'
import { definitionOf, type NodeField } from '~/lib/nodes/registry'
import { draft, formulaText } from '~/lib/nodes/values'
import { fieldProblem, fieldRule } from '~/lib/nodes/validation'
import type { ReadVariable } from '~/lib/nodes/variables'
import type { Picked } from '~/lib/picker/messages'
import type { CanvasNode, Condition, PositionPictures, Value, WindowMatch } from '~/types/space'

// One entry of a node's `fields` in the registry.
const props = defineProps<{ node: CanvasNode, field: NodeField }>()
// Opens the dialog with all conditions.
const emit = defineEmits<{ conditions: [] }>()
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
const rule = computed(() => fieldRule(props.node, props.field, details.state.readable))
// A variable that is set can hold one of these too.
const picks = computed(() => rule.value?.type === 'position' || rule.value?.type === 'region' ? rule.value.type : undefined)
const problem = computed(() => {
  if (props.field.input === 'function' && !calledId.value) return 'This function was deleted, or can\'t be called from here'
  if (props.field.input === 'node' && targetId.value && !target.value) return 'It\'s on the other side of a function\'s border'
  return rule.value || props.field.input === 'condition' ? undefined : fieldProblem(props.node, props.field, details.state.readable)
})

// A pattern isn't a formula, so it's saved as plain text.
function setPattern(text: string, typing: boolean) {
  set(text ? { kind: 'literal', type: 'text', value: text } satisfies Value : undefined, typing)
}

// Text in a formula has quotes. A path can hold one kind of them.
function setPath(path: string) {
  set(draft(path.includes('\'') ? `"${path}"` : `'${path}'`))
}

const BROWSE = {
  file: { icon: 'i-lucide-file-search', label: 'Browse files', pick: () => openFile({ title: 'Pick a file' }) },
  folder: { icon: 'i-lucide-folder-search', label: 'Browse folders', pick: () => openFile({ title: 'Pick a folder', directory: true }) },
  newFile: { icon: 'i-lucide-file-plus', label: 'Pick a new file', pick: () => saveFile({ title: 'Pick a new file' }) }
}
const browseButtons = computed(() => (props.field.browse ?? ['file' as const]).map(kind => BROWSE[kind]))

async function browse(pick: () => Promise<string | null>) {
  if (!isTauri()) {
    toast.add({ id: 'browse', title: 'Files can only be picked in the app', description: 'You can type the path here.' })
    return
  }
  try {
    const path = await pick()
    if (path) setPath(path)
  } catch (error) {
    toast.add({ id: 'browse', title: 'Browsing didn\'t work', description: String(error), color: 'error' })
  }
}

// The node has an icon for it, which shows the app it was picked on.
const showsPicture = computed(() => props.field.input === 'position' && !!definitionOf(props.node.kind).parts)

function setPicked(picked: Picked, screenshot?: Screenshot) {
  if (picked.kind === 'region') return set(draft(regionText(picked.box, picked.from)))
  if (picked.kind !== 'position') return
  const text = draft(positionText(picked.x, picked.y, picked.from))
  if (!showsPicture.value) return set(text)
  details.edit({
    type: 'pickPosition',
    id: props.node.id,
    path: props.field.path as keyof PositionPictures,
    value: text,
    // The color to look for is most likely the one that is there now.
    color: props.node.kind === 'detectPixel' ? draft(picked.color) : undefined,
    screenshot
  })
}

// Recorded times belong to the keys they were recorded with.
function setKeys(keys: string, typing: boolean) {
  if (props.node.kind !== 'pressKeys' || !props.node.timings) return set(keys, typing)
  details.edit({ type: 'fields', id: props.node.id, values: [{ path: props.field.path, value: keys }, { path: 'timings', value: undefined }] })
}

const seal = () => details.edit({ type: 'seal' })

// The parameters of the function come first, since only nodes in there have them.
const selectable = computed((): readonly ReadVariable[] => props.field.takesParameters ? details.state.readable : details.state.variables)
const variables = computed(() => {
  const itemsOf = (list: readonly ReadVariable[]) => list.map(({ id, name }) => ({ value: id, label: `$${name}` }))
  const parameters = selectable.value.filter(({ isParameter }) => isParameter)
  if (!parameters.length) return [itemsOf(selectable.value)]
  const others = selectable.value.filter(({ isParameter }) => !isParameter)
  return [
    [{ type: 'label' as const, value: '', label: 'Parameters' }, ...itemsOf(parameters)],
    ...(others.length ? [[{ type: 'label' as const, value: '', label: 'Variables' }, ...itemsOf(others)]] : [])
  ]
})

const variablesOpen = ref(false)

// Of the type the field or the node gives it, when that is clear already.
function createVariable(text: string) {
  const name = text.trim().replace(/^\$/, '')
  if (!name) return
  variablesOpen.value = false
  // Typed without the $, the list doesn't see that it's there already.
  const existing = selectable.value.find(variable => variable.name === name)
  if (existing) return set(existing.id)
  if (details.state.readable.some(parameter => parameter.name === name)) {
    toast.add({ id: 'parameter', title: `$${name} is a parameter`, description: 'Only Set variable can change those.' })
    return
  }

  const given = 'value' in props.node ? formulaText(props.node.value) : ''
  const type = props.field.creates ?? checkFormula(given, details.state.readable).type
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
    @open="emit('conditions')"
  />

  <DetailsDetectionSetup
    v-else-if="field.input === 'detectionSetup' && isDetection(node)"
    :node="node"
  />

  <DetailsParameters
    v-else-if="field.input === 'parameters' && node.kind === 'function'"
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
      :placeholder="field.placeholder"
      @edit="setFormula"
    />
    <UFieldGroup
      v-else-if="picks"
      class="w-full"
    >
      <DetailsFormula
        :rule="rule!"
        :value="formula"
        :placeholder="field.placeholder ?? (picks === 'position' ? '[100, 200]' : '[0, 0, 400, 300]')"
        @edit="setFormula"
      />
      <InputsCoordinateButtons
        :kind="picks"
        :current="readRegion(formula)"
        :keeps-picture="showsPicture"
        @pick="setPicked"
      />
    </UFieldGroup>
    <InputsColor
      v-else-if="field.input === 'color'"
      :value="formula"
      formula
      :placeholder="field.placeholder"
      @edit="setFormula"
      @done="seal"
    />
    <div
      v-else-if="field.input === 'condition'"
      class="space-y-1"
    >
      <DetailsConditionLine
        :value="(value as Condition)"
        @edit="set($event, true)"
        @open="emit('conditions')"
      />
      <UButton
        label="Edit conditions"
        icon="i-lucide-maximize-2"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="emit('conditions')"
      />
    </div>
    <UFieldGroup
      v-else-if="field.input === 'program' || field.input === 'path'"
      class="w-full"
    >
      <DetailsFormula
        :rule="rule!"
        :value="formula"
        :placeholder="field.input === 'program' ? `'C:\\Games\\game.exe'` : `'C:\\Notes\\today.txt'`"
        @edit="setFormula"
      />
      <InputsAppButton
        v-if="field.input === 'program'"
        @pick="setPath($event.path)"
      />
      <UButton
        v-for="{ icon, label, pick } in browseButtons"
        :key="label"
        :icon="icon"
        size="sm"
        color="neutral"
        variant="outline"
        :aria-label="label"
        :title="label"
        @click="browse(pick)"
      />
    </UFieldGroup>
    <DetailsFormula
      v-else-if="field.input === 'formula'"
      :rule="rule!"
      :value="formula"
      :placeholder="field.placeholder ?? (node.kind === 'openUrl' ? `'https://example.com'` : rule?.type === 'list' ? `{1, 'two', true}` : undefined)"
      @edit="setFormula"
    />
    <InputsKeys
      v-else-if="field.input === 'keys'"
      :value="String(value ?? '')"
      @edit="setKeys"
    />
    <div
      v-else-if="field.input === 'mousePath'"
      class="flex items-center justify-between text-sm text-muted tabular-nums"
    >
      {{ 'motion' in node && node.motion === 'path' ? details.state.path ?? 'This path was deleted' : '' }}
      <UButton
        icon="i-lucide-eye"
        label="Show"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="details.edit({ type: 'showPath', id: node.id })"
      />
    </div>
    <div
      v-else-if="field.input === 'timings'"
      class="flex items-center justify-between text-sm text-muted"
    >
      Each key has its own
      <UButton
        label="Remove"
        size="xs"
        color="neutral"
        variant="ghost"
        @click="set(undefined)"
      />
    </div>
    <InputsWindowTitle
      v-else-if="field.input === 'programName'"
      :value="String(value ?? '')"
      suggest="program"
      placeholder="game.exe"
      @edit="set($event, true)"
      @done="seal"
    />
    <DetailsText
      v-else-if="field.input === 'time' || field.input === 'dateTime'"
      :value="String(value ?? '')"
      :type="field.input === 'time' ? 'time' : 'datetime-local'"
      @edit="set($event, true)"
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
