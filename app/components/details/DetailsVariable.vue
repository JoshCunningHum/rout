<script setup lang="ts">
import { setPath } from '~/lib/editor/paths'
import { fromOrigin, toOrigin } from '~/lib/nodes/coordinates'
import type { LineError } from '~/lib/formula/evaluate'
import { itemsText, readItems } from '~/lib/nodes/list-items'
import { emptyValue, VALUE_TYPES } from '~/lib/nodes/variables'
import { startProblem, variableProblems } from '~/lib/nodes/validation'
import type { Picked } from '~/lib/picker/messages'
import type { LiteralValue, PositionLiteral, RegionLiteral, ValueType, Variable } from '~/types/space'

const props = defineProps<{ variable: Variable }>()
const details = useDetails()

// The name while it's typed. It only changes afterwards, along with every formula that uses it, and a name
// with a mistake in it goes back.
const typedName = ref<string | null>(null)
const known = computed(() => [...details.state.variables, ...details.state.parameters])
const problemsWith = (name: string) => variableProblems({ ...props.variable, name }, known.value)
const problems = computed(() => problemsWith(typedName.value ?? props.variable.name))

function setName(name: string) {
  if (!problemsWith(name).name) change({ name })
}

function change(change: Partial<Omit<Variable, 'id'>>, typing = false) {
  details.edit({ type: 'variable', id: props.variable.id, change, typing })
}

// The old value rarely makes sense as another type.
function setType(type: ValueType) {
  change({ type, initial: emptyValue(type), values: undefined })
}

function setPart(key: string, number: number) {
  change({ initial: setPath(props.variable.initial as object, key, number) as LiteralValue }, true)
}

const seal = () => details.edit({ type: 'seal' })

// The numbers of a position or region, without what they are measured from.
const parts = computed(() => {
  const { type, initial } = props.variable
  if (type !== 'position' && type !== 'region') return []
  return Object.entries(initial).filter(([key]) => key !== 'origin') as [string, number][]
})

const from = computed(() => fromOrigin((props.variable.initial as PositionLiteral | RegionLiteral).origin))

const current = computed(() => {
  if (props.variable.type !== 'region') return
  const { left, top, right, bottom } = props.variable.initial as RegionLiteral
  return { box: { left, top, right, bottom }, from: from.value }
})

function setPicked(picked: Picked) {
  if (picked.kind === 'color') return
  const origin = toOrigin(picked.from)
  change({ initial: picked.kind === 'region' ? { ...picked.box, origin } : { x: picked.x, y: picked.y, origin } })
}

// The lines of a list with a mistake in them stay in the field, and the list keeps what it had.
const wrongLines = shallowRef<{ text: string, problem: LineError } | null>(null)
const lines = computed(() => wrongLines.value?.text ?? (Array.isArray(props.variable.initial) ? itemsText(props.variable.initial) : ''))
watch(() => props.variable.initial, () => wrongLines.value = null)

function setLines(text: string) {
  const read = readItems(text)
  wrongLines.value = 'problem' in read ? { text, problem: read.problem } : null
  if ('items' in read) change({ initial: read.items }, true)
}

const typeIcon = computed(() => VALUE_TYPES.find(({ value }) => value === props.variable.type)!.icon)
// `left` as `Left`.
const titled = (key: string) => key[0]!.toUpperCase() + key.slice(1)

// Anything, when none is picked.
const setValues = (values: ValueType[]) => change({ values: values.length ? VALUE_TYPES.map(({ value }) => value).filter(type => values.includes(type)) : undefined })

// Lines with a mistake in them are kept too, since they can use other variables.
const entries = computed(() => {
  const { initial } = props.variable
  return typeof initial === 'object' && 'kind' in initial ? initial.text : ''
})
const mistake = computed(() => startProblem(props.variable, known.value)?.mistake)
</script>

<template>
  <div
    class="@container space-y-1 px-3 py-1.5"
    :style="{ '--type': `var(--type-${variable.type})` }"
  >
    <div class="flex flex-wrap items-center gap-1.5">
      <div
        class="min-w-0 flex-1"
        :class="problems.name ? '[&_input]:text-error!' : '[&_input]:text-(--type)!'"
      >
        <DetailsText
          :value="variable.name"
          code
          lazy
          variant="none"
          aria-label="Name"
          :aria-invalid="!!problems.name"
          @typing="typedName = $event"
          @edit="setName"
          @blur="typedName = null"
        />
      </div>
      <USelect
        :model-value="variable.type"
        :items="VALUE_TYPES"
        :icon="typeIcon"
        variant="ghost"
        size="sm"
        class="w-34 shrink-0"
        :class="variable.type === 'region' && '@md:me-53.5 @2xl:me-0'"
        :ui="{ leadingIcon: 'text-(--type)' }"
        aria-label="Type"
        @update:model-value="setType"
      />
      <!-- What takes more room is below. -->
      <div
        class="order-last w-full"
        :class="[
          '@2xl:order-none @2xl:w-92 @2xl:shrink-0',
          variable.type !== 'region' && '@md:order-none @md:w-52 @md:shrink-0',
          variable.type === 'list' && 'hidden @md:block'
        ]"
      >
        <USwitch
          v-if="variable.type === 'boolean'"
          :model-value="!!variable.initial"
          size="sm"
          aria-label="Starts as true"
          @update:model-value="change({ initial: $event })"
        />
        <InputsNumber
          v-else-if="variable.type === 'number'"
          :value="Number(variable.initial)"
          aria-label="Starts as"
          @edit="$event !== undefined && change({ initial: $event }, true)"
          @done="seal"
        />
        <InputsColor
          v-else-if="variable.type === 'color'"
          :value="String(variable.initial)"
          @edit="change({ initial: $event }, true)"
          @done="seal"
        />
        <DetailsText
          v-else-if="variable.type === 'text'"
          :value="String(variable.initial)"
          placeholder="Starts empty"
          aria-label="Starts as"
          @edit="change({ initial: $event }, true)"
        />
        <USelect
          v-else-if="variable.type === 'dictionary'"
          multiple
          :model-value="variable.values ?? []"
          :items="VALUE_TYPES"
          placeholder="Any values"
          size="sm"
          class="w-full"
          aria-label="Types of its values"
          @update:model-value="setValues"
        />
        <div
          v-else-if="parts.length"
          class="flex flex-wrap items-center gap-x-3 gap-y-1"
        >
          <InputsOriginIcon :from="from" />
          <InputsInlineNumber
            v-for="[key, number] in parts"
            :key="key"
            :label="titled(key)"
            :value="number"
            @edit="setPart(key, $event)"
            @done="seal"
          >
            <InputsSideIcon :side="key" />
          </InputsInlineNumber>
          <UFieldGroup class="ms-auto">
            <InputsCoordinateButtons
              :kind="variable.type === 'region' ? 'region' : 'position'"
              :current="current"
              @pick="setPicked"
            />
          </UFieldGroup>
        </div>
      </div>
      <UButton
        icon="i-lucide-x"
        size="xs"
        color="error"
        variant="ghost"
        aria-label="Delete"
        @click="details.edit({ type: 'removeVariable', id: variable.id })"
      />
    </div>

    <p
      v-if="problems.name"
      class="px-2.5 text-[13px]/4.5 text-error"
      role="status"
    >
      {{ problems.name }}
    </p>

    <DetailsText
      v-if="variable.type === 'list'"
      :value="lines"
      multiline
      code
      numbered
      colored
      :mistake="wrongLines?.problem.mistake"
      :placeholder="`One item per line:\ntrue\n5\n'text'`"
      aria-label="Starts as"
      :aria-invalid="!!wrongLines"
      @edit="setLines"
    />
    <DetailsText
      v-else-if="variable.type === 'dictionary'"
      :value="entries"
      multiline
      code
      numbered
      colored
      :mistake="mistake"
      :placeholder="`One key and value per line:\n'hp': 50\n'slot-' + 1: 'sword'`"
      aria-label="Starts with"
      :aria-invalid="!!problems.initial"
      @edit="change({ initial: { kind: 'draft', text: $event } }, true)"
    />
    <p
      v-if="wrongLines?.problem.message ?? problems.initial"
      class="px-2.5 text-[13px]/4.5 text-error"
      role="status"
    >
      {{ wrongLines?.problem.message ?? problems.initial }}
    </p>
  </div>
</template>
