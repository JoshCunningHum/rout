<script setup lang="ts">
import { startingTriggers, type TriggerNode } from '~/lib/editor/triggers'
import { definitionOf, nodeSummary, nodeTitle } from '~/lib/nodes/registry'
import { appOf, type SpaceOverview } from '~/lib/spaces/overview'

// The apps a space only works in, and how many triggers it has.
const props = defineProps<{ spaceId: string, overview: SpaceOverview }>()

const { icons, load } = useAppIcons()
const apps = computed(() => props.overview.onlyIn.map(appOf))

const store = useSpaceStore()
const triggers = shallowRef<TriggerNode[]>()
const failure = ref('')

// The space could have changed since the last time.
async function loadTriggers() {
  failure.value = ''
  try {
    const { nodes, edges } = await store.loadGraph(props.spaceId)
    triggers.value = startingTriggers(nodes, edges)
  } catch (error) {
    failure.value = error instanceof Error ? error.message : String(error)
  }
}

const hotkeys = computed(() => triggers.value?.map((node) => {
  const how = nodeSummary(node)
  return { id: node.id, icon: definitionOf(node.kind).icon, how: how || nodeTitle(node), label: how && node.label, enabled: node.enabled }
}))
</script>

<template>
  <div class="ms-auto flex shrink-0 items-center gap-2">
    <SidebarBadge
      v-if="apps.length"
      icon="i-lucide-app-window"
      :count="apps.length"
      label="Only works in"
      @open="load(apps.map(({ file }) => file))"
    >
      <div
        v-for="({ name, detail, file }, index) in apps"
        :key="index"
        class="flex items-center gap-2"
      >
        <img
          v-if="icons[file]"
          :src="icons[file]"
          alt=""
          class="size-5 shrink-0"
        >
        <UIcon
          v-else
          name="i-lucide-app-window"
          class="size-5 shrink-0 text-dimmed"
        />
        <span class="truncate">{{ name }}</span>
        <span
          v-if="detail"
          class="min-w-8 truncate text-dimmed"
        >{{ detail }}</span>
      </div>
    </SidebarBadge>

    <SidebarBadge
      v-if="overview.triggerCount"
      icon="i-lucide-zap"
      :count="overview.triggerCount"
      label="Triggers"
      @open="loadTriggers"
    >
      <p
        v-if="failure"
        class="text-error"
      >
        {{ failure }}
      </p>
      <div
        v-for="{ id, icon, how, label, enabled } in hotkeys"
        :key="id"
        class="flex items-center gap-2"
        :class="{ 'opacity-50': !enabled }"
      >
        <UIcon
          :name="icon"
          class="size-4 shrink-0 text-(--node-trigger)"
        />
        <span class="truncate font-mono">{{ how }}</span>
        <span
          v-if="label"
          class="min-w-8 truncate text-dimmed"
        >{{ label }}</span>
        <span
          v-if="!enabled"
          class="ms-auto shrink-0 ps-2 text-xs text-dimmed"
        >Off</span>
      </div>
    </SidebarBadge>
  </div>
</template>
