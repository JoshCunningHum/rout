<script setup lang="ts">
import type { Analysis } from '~/lib/analyzer/analyze'
import { optimize } from '~/lib/analyzer/optimize'
import { outlineOf } from '~/lib/analyzer/outline'
import type { Problem } from '~/lib/analyzer/problems'
import { nodeTitle, type SummaryContext } from '~/lib/nodes/registry'
import { windowText } from '~/lib/nodes/values'
import { SCRIPT_SETTINGS } from '~/constants/script-settings'
import { ahk } from '~/lib/translators/ahk'
import type { MousePaths } from '~/lib/translators/translator'
import type { CanvasNode } from '~/types/space'

// What the space turns into: before and after the optimizer, and as a script. Only to read. Picking a line goes to its node.
const props = defineProps<{
  space: { id: string, name: string }
  analysis: Analysis
  nodes: ReadonlyMap<string, CanvasNode>
  context: SummaryContext
  paths: MousePaths
}>()
const emit = defineEmits<{ pick: [nodeId: string], problem: [problem: Problem] }>()
const open = defineModel<boolean>('open', { required: true })

const shown = ref<'before' | 'after' | 'script'>('after')

const programs = computed(() => {
  const { program } = props.analysis
  return open.value && program ? { before: program, after: optimize(program) } : undefined
})
const stepText = (count: number) => `${count} ${count === 1 ? 'step' : 'steps'}`
const tabs = computed(() => programs.value && [
  { value: 'before', label: `Before, ${stepText(programs.value.before.steps.length)}` },
  { value: 'after', label: `After, ${stepText(programs.value.after.steps.length)}` },
  { value: 'script', label: 'Script' }
])
const apps = computed(() => props.analysis.program?.onlyIn?.map(windowText).join(' or '))
const blocks = computed(() => programs.value && shown.value !== 'script' ? outlineOf(programs.value[shown.value], props.nodes, props.context) : [])

const errors = computed(() => props.analysis.problems.filter(({ severity, counts }) => severity === 'error' && counts))
const titleOf = (nodeId = '') => {
  const node = props.nodes.get(nodeId)
  return node ? nodeTitle(node, props.context) : 'Space'
}

const script = computed(() => {
  if (!programs.value || shown.value !== 'script') return
  const { after } = programs.value
  const obstacles = ahk.obstacles(after, props.paths)
  if (obstacles.length) return { obstacles }
  const translation = ahk.translate(after, { space: props.space, settings: SCRIPT_SETTINGS, titleOf, paths: props.paths })
  return { translation, text: ahk.bundle([translation], SCRIPT_SETTINGS) }
})

const copied = ref(false)
watch([open, script], () => {
  copied.value = false
})
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
  } catch {
    copied.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Program"
    :ui="{ content: 'h-[min(44rem,calc(100dvh-4rem))] max-w-2xl', body: 'flex min-h-0 flex-1 flex-col gap-4 overflow-hidden' }"
  >
    <template #body>
      <template v-if="programs">
        <UTabs
          v-model="shown"
          :items="tabs"
          :content="false"
          size="sm"
          color="neutral"
          class="shrink-0"
        />
        <template v-if="script?.translation">
          <div class="flex shrink-0 items-start gap-4">
            <p class="min-w-0 flex-1 text-sm text-muted">
              For AutoHotkey v2 on Windows.
              <template v-if="script.translation.needsRoutd">
                It needs <code>routd.exe</code> in the same folder.
              </template>
              <template v-if="script.translation.pictures.length">
                Its pictures go there too: {{ script.translation.pictures.map(({ file }) => file).join(', ') }}
              </template>
            </p>
            <UButton
              :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
              :label="copied ? 'Copied' : 'Copy'"
              color="neutral"
              variant="subtle"
              size="sm"
              @click="copy(script.text)"
            />
          </div>
          <pre class="min-h-0 flex-1 overflow-auto rounded-md bg-elevated/50 p-3 font-mono text-xs select-text">{{ script.text }}</pre>
        </template>
        <div
          v-else-if="script?.obstacles"
          class="min-h-0 flex-1 space-y-2 overflow-y-auto"
        >
          <p class="text-sm text-muted">
            There is no script for this space yet:
          </p>
          <button
            v-for="(obstacle, index) in script.obstacles"
            :key="index"
            type="button"
            class="block w-full rounded-md px-2 py-1.5 text-start text-sm enabled:cursor-pointer enabled:hover:bg-elevated"
            :disabled="!obstacle.nodeId"
            @click="obstacle.nodeId && emit('pick', obstacle.nodeId)"
          >
            <span class="block text-highlighted">{{ titleOf(obstacle.nodeId) }}</span>
            <span class="block text-muted">{{ obstacle.message }}</span>
          </button>
        </div>
        <div
          v-else
          class="min-h-0 flex-1 space-y-6 overflow-y-auto"
        >
          <p
            v-if="apps"
            class="text-sm text-muted"
          >
            Only while {{ apps }} is active
          </p>
          <p
            v-if="!blocks.length"
            class="text-sm text-dimmed"
          >
            No trigger can ever start.
          </p>
          <section
            v-for="block in blocks"
            :key="block.id"
          >
            <button
              type="button"
              class="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-start text-sm hover:bg-elevated"
              @click="emit('pick', block.nodeId)"
            >
              <UIcon
                :name="block.icon"
                class="size-4 shrink-0 text-muted"
              />
              <span class="shrink-0 font-medium text-highlighted">{{ block.title }}</span>
              <DetailsFormulaText
                v-if="block.isFormula"
                :text="block.text"
                class="truncate whitespace-pre!"
              />
              <span
                v-else
                class="truncate font-mono text-muted"
              >{{ block.text }}</span>
            </button>
            <p
              v-if="block.condition"
              class="px-2 pb-1 ps-8 text-sm wrap-anywhere text-muted"
            >
              Only when <DetailsFormulaText :text="block.condition" />
            </p>
            <CanvasProgramWays
              :ways="block.ways"
              class="ps-8"
            />
            <ol>
              <li
                v-for="line in block.lines"
                :key="line.id"
              >
                <button
                  type="button"
                  class="w-full cursor-pointer rounded-md px-2 py-1 text-start text-sm hover:bg-elevated"
                  @click="emit('pick', line.nodeId)"
                >
                  <span class="flex items-center gap-2">
                    <span class="w-6 shrink-0 text-end text-dimmed tabular-nums">{{ line.number }}</span>
                    <UIcon
                      :name="line.icon"
                      class="size-4 shrink-0 text-muted"
                    />
                    <span class="shrink-0">{{ line.title }}</span>
                    <DetailsFormulaText
                      v-if="line.isFormula"
                      :text="line.text"
                      class="truncate whitespace-pre!"
                    />
                    <span
                      v-else
                      class="truncate font-mono text-muted"
                    >{{ line.text }}</span>
                  </span>
                  <CanvasProgramWays
                    :ways="line.ways"
                    class="ps-14"
                  />
                </button>
              </li>
            </ol>
          </section>
        </div>
      </template>

      <div
        v-else-if="errors.length"
        class="min-h-0 flex-1 space-y-2 overflow-y-auto"
      >
        <p class="text-sm text-muted">
          Fix these first:
        </p>
        <button
          v-for="(problem, index) in errors"
          :key="index"
          type="button"
          class="flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-elevated"
          @click="emit('problem', problem)"
        >
          <UIcon
            name="i-lucide-circle-alert"
            class="mt-0.5 size-4 shrink-0 text-error"
          />
          <span class="min-w-0">
            <span class="block text-highlighted">{{ titleOf(problem.nodeId) }}</span>
            <span class="block text-muted">{{ problem.message }}</span>
          </span>
        </button>
      </div>

      <UEmpty
        v-else
        icon="i-lucide-zap"
        title="Nothing runs yet"
        description="Add a trigger to start a flow."
        class="flex-1"
      />
    </template>
  </UModal>
</template>
