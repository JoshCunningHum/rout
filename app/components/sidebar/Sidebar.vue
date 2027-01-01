<script setup lang="ts">
const { refresh } = useLibrary()
const { isAvailable: hasFiles, importSpaces } = useSpaceFiles()
const toast = useToast()

const collapsed = ref(false)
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

const settingsOpen = ref(false)

const actions = [
  { label: 'Find a space', icon: 'i-lucide-search', kbds: ['meta', 'K'], run: startSearch },
  ...(hasFiles ? [{ label: 'Import spaces', icon: 'i-lucide-download', run: importSpaces }] : []),
  { label: 'New folder', icon: 'i-lucide-folder-plus', run: () => create('folder') },
  { label: 'New space', icon: 'i-lucide-plus', run: () => create('space') },
  { label: 'Settings', icon: 'i-lucide-settings', run: () => settingsOpen.value = true }
]

// Searching takes the place of the buttons until it's cleared.

const isSearching = ref(false)
const search = ref('')
const searchInput = useTemplateRef('searchInput')

async function startSearch() {
  collapsed.value = false
  isSearching.value = true
  await nextTick()
  searchInput.value?.inputRef?.focus()
}

function endSearch() {
  search.value = ''
  isSearching.value = false
}

async function openFirst() {
  if (await tree.value?.openFirst()) endSearch()
}

// Creating something from the menu clears the text too.
watch(search, (text) => {
  if (!text && document.activeElement !== searchInput.value?.inputRef) endSearch()
})
watch(collapsed, (isCollapsed) => {
  if (isCollapsed) endSearch()
})

defineShortcuts({
  meta_k: { usingInput: true, handler: startSearch },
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
        <UInput
          v-if="isSearching"
          ref="searchInput"
          v-model="search"
          icon="i-lucide-search"
          size="sm"
          placeholder="Find a space"
          aria-label="Find a space"
          class="w-full"
          @blur="search || endSearch()"
          @keydown.esc.stop.prevent="endSearch"
          @keydown.enter="openFirst"
        >
          <template #trailing>
            <UButton
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="link"
              class="p-0"
              aria-label="Stop searching"
              @click="endSearch"
            />
          </template>
        </UInput>
        <div
          v-else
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
      v-model:search="search"
    />
  </UDashboardSidebar>

  <SidebarImportQuestion />
  <SettingsApp v-model:open="settingsOpen" />
</template>
