<script setup lang="ts">
import { folderPath } from '~/lib/spaces/library'

const { library, refresh } = useLibrary()
const { isAvailable: hasFiles, importSpaces } = useSpaceFiles()
const toast = useToast()

const collapsed = ref(false)
const searchOpen = ref(false)
const tree = useTemplateRef('tree')

refresh().catch((error) => {
  toast.add({ title: 'Your spaces didn\'t load', description: String(error), color: 'error' })
})

// The tree isn't there while collapsed, and a new item is named in it.
async function create(type: 'folder' | 'space') {
  collapsed.value = false
  await nextTick()
  await tree.value?.create(type, null)
}

const actions = [
  { label: 'Find a space', icon: 'i-lucide-search', kbds: ['meta', 'K'], run: () => searchOpen.value = true },
  ...(hasFiles ? [{ label: 'Import spaces', icon: 'i-lucide-download', run: importSpaces }] : []),
  { label: 'New folder', icon: 'i-lucide-folder-plus', run: () => create('folder') },
  { label: 'New space', icon: 'i-lucide-plus', run: () => create('space') }
]

const searchGroups = computed(() => [{
  id: 'spaces',
  items: library.value.spaces.map(space => ({
    label: space.name,
    suffix: folderPath(library.value, space.folderId).map(folder => folder.name).join(' / '),
    icon: 'i-lucide-workflow',
    onSelect: () => void navigateTo(`/spaces/${space.id}`)
  }))
}])

defineShortcuts({
  meta_b: { usingInput: true, handler: () => collapsed.value = !collapsed.value }
})
</script>

<template>
  <UDashboardSidebar
    id="spaces"
    v-model:collapsed="collapsed"
    collapsible
    resizable
    :toggle="false"
    :min-size="200"
    :max-size="420"
    :default-size="240"
    :collapsed-size="48"
    :ui="{
      root: 'flex min-w-0 border-e border-default bg-muted',
      header: 'h-auto gap-0.5 p-2',
      body: 'gap-0 p-0',
      handle: 'block'
    }"
  >
    <template #header>
      <div class="flex w-full min-w-0 flex-col gap-0.5">
        <div class="flex items-center gap-0.5">
          <UTooltip
            :text="collapsed ? 'Open the sidebar' : 'Close the sidebar'"
            :kbds="['meta', 'B']"
          >
            <UButton
              icon="i-lucide-panel-left"
              size="sm"
              color="neutral"
              variant="ghost"
              :aria-label="collapsed ? 'Open the sidebar' : 'Close the sidebar'"
              @click="collapsed = !collapsed"
            />
          </UTooltip>
          <span
            v-if="!collapsed"
            class="flex-1 truncate px-1 text-sm font-medium text-highlighted"
          >rout</span>
        </div>
        <div
          class="flex items-center gap-0.5"
          :class="{ 'flex-col': collapsed }"
        >
          <UTooltip
            v-for="{ label, icon, kbds, run } in actions"
            :key="label"
            :text="label"
            :kbds="kbds"
          >
            <UButton
              :icon="icon"
              size="sm"
              color="neutral"
              variant="ghost"
              :aria-label="label"
              @click="run"
            />
          </UTooltip>
        </div>
      </div>
    </template>

    <SidebarTree
      v-if="!collapsed"
      ref="tree"
    />
  </UDashboardSidebar>

  <SidebarImportQuestion />

  <UDashboardSearch
    v-model:open="searchOpen"
    :groups="searchGroups"
    :color-mode="false"
    title="Find a space"
    description="Opens the one you pick"
    placeholder="Find a space"
  />
</template>
