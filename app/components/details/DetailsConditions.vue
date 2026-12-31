<script setup lang="ts">
import { canConvert } from '~/lib/nodes/conditions'
import { nodeTitle } from '~/lib/nodes/registry'
import { fieldRule } from '~/lib/nodes/validation'
import { draft, formulaText } from '~/lib/nodes/values'
import type { IfNode, LoopNode, SwitchNode } from '~/types/space'

// Everything an If, a Switch or a Loop decides on, with room for blocks. See docs/design/conditions.md.
const props = defineProps<{ node: IfNode | SwitchNode | LoopNode }>()
const open = defineModel<boolean>('open', { required: true })
const details = useDetails()

const { rows, set, add, remove, move } = useBranchRows(() => props.node)

const valueRule = computed(() => fieldRule(props.node, { path: 'value', label: 'Value', input: 'formula' }, details.state.variables)!)

function setField(path: string, value: unknown) {
  details.edit({ type: 'field', id: props.node.id, path, value, typing: true })
}

const wordOf = (index: number) => index ? 'Else if' : 'If'

// Reordering, by dragging the handle or with the arrow keys on it

const list = useTemplateRef<HTMLElement>('list')
const dragged = ref<number | null>(null)
// The gap it would go into, counted from the top.
const gap = ref<number | null>(null)

function onDragStart(event: DragEvent, index: number) {
  dragged.value = index
  // Some browsers don't start a drag without data.
  event.dataTransfer?.setData('text/plain', rows.value[index]!.id)
  const row = (event.currentTarget as Element).closest('[data-branch]')
  if (row) event.dataTransfer?.setDragImage(row, 0, 0)
}

function onDragOver(event: DragEvent, index: number) {
  if (dragged.value === null) return
  event.preventDefault()
  const { top, height } = (event.currentTarget as Element).getBoundingClientRect()
  gap.value = event.clientY < top + height / 2 ? index : index + 1
}

function onDrop() {
  const [from, to] = [dragged.value, gap.value]
  endDrag()
  // Taking it out moves everything below it up.
  if (from !== null && to !== null) move(from, to > from ? to - 1 : to)
}

function endDrag() {
  dragged.value = null
  gap.value = null
}

async function moveByKey(from: number, by: number) {
  const { id } = rows.value[from]!
  move(from, from + by)
  // A row that moves can lose the focus.
  await nextTick()
  list.value?.querySelector<HTMLElement>(`[data-branch="${CSS.escape(id)}"] [data-handle]`)?.focus()
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="nodeTitle(node)"
    :ui="{ content: 'max-w-2xl', header: 'pe-14 sm:pe-14' }"
  >
    <template #actions>
      <UButton
        v-if="node.kind !== 'loop'"
        :label="node.kind === 'if' ? 'Convert to Switch' : 'Convert to If'"
        icon="i-lucide-arrow-left-right"
        class="ms-auto text-sm/4"
        size="sm"
        color="neutral"
        variant="ghost"
        :disabled="!canConvert(node)"
        :title="canConvert(node) ? undefined : 'A Switch can\'t hold an active window or unfinished conditions in blocks'"
        @click="details.edit({ type: 'convert', id: node.id })"
      />
    </template>

    <template #body>
      <DetailsCondition
        v-if="node.kind === 'loop'"
        :value="node.repeat.condition"
        @edit="(condition, typing) => details.edit({ type: 'field', id: node.id, path: 'repeat.condition', value: condition, typing })"
      />
      <div
        v-else
        ref="list"
        :class="node.kind === 'switch' ? 'space-y-2' : 'space-y-4'"
      >
        <UFormField
          v-if="node.kind === 'switch'"
          label="Value"
          size="sm"
          class="mb-4"
        >
          <DetailsFormula
            :value="formulaText(node.value)"
            :rule="valueRule"
            placeholder="$mode"
            @edit="setField('value', draft($event))"
          />
        </UFormField>

        <h3
          v-if="node.kind === 'switch'"
          class="text-sm font-medium text-default"
        >
          Cases
        </h3>

        <div
          v-for="(row, index) in rows"
          :key="row.id"
          class="relative"
          :class="[node.kind === 'if' && 'space-y-2 rounded-md p-3 ring ring-default', { 'opacity-50': dragged === index }]"
          :data-branch="row.id"
          @dragover="onDragOver($event, index)"
          @drop.prevent="onDrop"
        >
          <!-- Where the dragged one goes. -->
          <div
            v-if="gap === index || (gap === rows.length && index === rows.length - 1)"
            class="absolute inset-x-0 h-0.5 rounded-full bg-primary"
            :class="node.kind === 'switch' ? (gap === index ? '-top-1.25' : '-bottom-1.25') : (gap === index ? '-top-2.25' : '-bottom-2.25')"
          />
          <div
            class="flex gap-1"
            :class="node.kind === 'switch' ? 'items-start' : 'items-center'"
          >
            <UButton
              icon="i-lucide-grip-vertical"
              size="xs"
              color="neutral"
              variant="ghost"
              class="cursor-grab"
              draggable="true"
              data-handle
              aria-label="Drag to move, or use the arrow keys"
              title="Drag to move, or use the arrow keys"
              @dragstart="onDragStart($event, index)"
              @dragend="endDrag"
              @keydown.up.prevent="moveByKey(index, -1)"
              @keydown.down.prevent="moveByKey(index, 1)"
            />
            <DetailsCase
              v-if="row.value && node.kind === 'switch'"
              :node="node"
              :value="row.value"
              class="flex-1"
              @edit="set(index, 'comparand', $event, true)"
            />
            <span
              v-else
              class="w-12 shrink-0 text-[13px]/4.5 text-dimmed"
            >{{ wordOf(index) }}</span>
            <DetailsText
              :value="row.label"
              :placeholder="row.placeholder"
              variant="none"
              :class="{ 'w-40 shrink-0': node.kind === 'switch' }"
              aria-label="Name"
              @edit="set(index, 'label', $event || undefined, true)"
            />
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="node.kind === 'switch' ? 'Remove case' : 'Remove branch'"
              :disabled="rows.length === 1"
              @click="remove(index)"
            />
          </div>
          <DetailsCondition
            v-if="row.condition"
            :value="row.condition"
            @edit="(condition, typing) => set(index, 'condition', condition, typing)"
          />
        </div>

        <p
          v-if="node.kind === 'switch'"
          class="ps-8 text-[13px]/4.5 text-dimmed"
        >
          Default: when no case is equal
        </p>

        <UButton
          :label="node.kind === 'switch' ? 'Case' : 'Else if'"
          icon="i-lucide-plus"
          class="text-sm/4"
          size="sm"
          color="neutral"
          variant="ghost"
          @click="add"
        />
      </div>
    </template>
  </UModal>
</template>
