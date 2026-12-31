<script setup lang="ts">
import type { ContextMenuItem } from '@nuxt/ui'
import { canMoveFolder, folderPath, searchTree, type LibraryItem } from '~/lib/spaces/library'

// Folders and spaces. A space opens with a click, a folder opens in place.
const { library, tree, change } = useLibrary()
const search = defineModel<string>('search', { default: '' })
const { isAvailable: hasFiles, exportSpace, importSpaces } = useSpaceFiles()
const { isAvailable: canRun, byId: statuses, busy: runningBusy, start, stop, forget } = useRunning()
const route = useRoute()

const openId = computed(() => String((route.params as { id?: string }).id ?? ''))
const expanded = useLocalStorage<string[]>('rout:open-folders', [])

function reveal(folderId: string | null) {
  const folders = folderPath(library.value, folderId).map(folder => folder.id)
  expanded.value = [...new Set([...expanded.value, ...folders])]
}

// Opening a space some other way, such as by search, shows where it is.
watch(openId, id => reveal(library.value.spaces.find(space => space.id === id)?.folderId ?? null))

const items = computed(() => {
  const all = new Map<string, LibraryItem>()
  const add = (list: LibraryItem[]) => list.forEach((item) => {
    all.set(item.id, item)
    add(item.children ?? [])
  })
  add(tree.value)
  return all
})

// Searching

const isSearching = computed(() => !!search.value.trim())
const found = computed(() => searchTree(tree.value, search.value))

// Every folder is open in what was found. Which ones were open before comes back afterwards.
const expandedInSearch = shallowRef<string[]>([])
watch(search, () => {
  expandedInSearch.value = library.value.folders.map(folder => folder.id)
}, { immediate: true })

const expandedNow = computed({
  get: () => isSearching.value ? expandedInSearch.value : expanded.value,
  set: (ids) => {
    if (isSearching.value) expandedInSearch.value = ids
    else expanded.value = ids
  }
})

async function openFirst() {
  const firstSpace = (list: LibraryItem[]): LibraryItem | undefined => {
    for (const item of list) {
      const space = item.type === 'space' ? item : firstSpace(item.children ?? [])
      if (space) return space
    }
  }
  const space = isSearching.value ? firstSpace(found.value) : undefined
  if (!space) return false
  await navigateTo(`/spaces/${space.id}`)
  return true
}

function onSelect(event: Event, item: LibraryItem) {
  if (item.type === 'folder') event.preventDefault()
  else void navigateTo(`/spaces/${item.id}`)
}

// Creating and renaming

const renamingId = shallowRef<string | null>(null)

async function create(type: 'folder' | 'space', parentId: string | null) {
  const created = await change<{ id: string }>(store => type === 'folder'
    ? store.createFolder('New folder', parentId)
    : store.createSpace('New space', parentId))
  if (!created) return
  // It's named in the tree, so it has to be in there.
  search.value = ''
  reveal(parentId)
  if (type === 'space') await navigateTo(`/spaces/${created.id}`)
  renamingId.value = created.id
}

function finishRename(item: LibraryItem, text: string | null) {
  renamingId.value = null
  const name = text?.trim()
  if (!name || name === item.name) return
  void change(store => item.type === 'folder' ? store.renameFolder(item.id, name) : store.renameSpace(item.id, name))
}

// Deleting

const deleting = shallowRef<LibraryItem | null>(null)
const deleteOpen = ref(false)

// The question shows where the mouse is, or under the row when asked with the keyboard.
const deleteAt = shallowRef({ x: 0, y: 0 })

function askDelete(item: LibraryItem, at: { x: number, y: number }) {
  deleting.value = item
  deleteAt.value = at
  deleteOpen.value = true
}

function askDeleteByKey(item: LibraryItem, event: KeyboardEvent) {
  const { left, bottom } = (event.currentTarget as Element).getBoundingClientRect()
  askDelete(item, { x: left + 12, y: bottom })
}

// From the menu, it waits until the menu is gone: a closing menu would close it right away.
let runAfterMenu: (() => void) | undefined
const mouse = useMouse({ type: 'client' })

function onMenuClosed(event: Event) {
  event.preventDefault()
  runAfterMenu?.()
  runAfterMenu = undefined
}

async function confirmDelete() {
  const { id, type } = deleting.value!
  const deleted = await change(async (store) => {
    if (type === 'space') await forget(id)
    await (type === 'folder' ? store.deleteFolder(id) : store.deleteSpace(id))
    return true
  })
  if (!deleted || type === 'folder') return
  if (id === openId.value) await navigateTo('/')
}

// Settings are part of the open space, so it opens first. It stays closed when the space before it
// couldn't be saved.
const settingsFor = useSpaceSettings()

async function openSettings(id: string) {
  await navigateTo(`/spaces/${id}`)
  if (openId.value === id) settingsFor.value = id
}

// Moving

function canMove(item: LibraryItem, folderId: string | null) {
  return item.parentId !== folderId && (item.type === 'space' || canMoveFolder(library.value, item.id, folderId))
}

function move(item: LibraryItem, folderId: string | null) {
  void change(store => item.type === 'folder' ? store.moveFolder(item.id, folderId) : store.moveSpace(item.id, folderId))
}

const dragged = shallowRef<LibraryItem | null>(null)
// The folder it would go into. Null is the top level, undefined nowhere.
const dropFolder = shallowRef<string | null>()

function itemAt(event: Event) {
  const id = (event.target as Element).closest<HTMLElement>('[data-item]')?.dataset.item
  return id ? items.value.get(id) : undefined
}

function onDragStart(event: DragEvent, item: LibraryItem) {
  dragged.value = item
  // Some browsers don't start a drag without data.
  event.dataTransfer?.setData('text/plain', item.name)
}

function onDragOver(event: DragEvent) {
  if (!dragged.value) return
  const over = itemAt(event)
  const folderId = over?.type === 'folder' ? over.id : over?.parentId ?? null
  dropFolder.value = canMove(dragged.value, folderId) ? folderId : undefined
  if (dropFolder.value !== undefined) event.preventDefault()
}

function onDrop(event: DragEvent) {
  event.preventDefault()
  if (dragged.value && dropFolder.value !== undefined) move(dragged.value, dropFolder.value)
  endDrag()
}

function endDrag() {
  dragged.value = null
  dropFolder.value = undefined
}

// Right-click menu

const menuItem = shallowRef<LibraryItem>()

const menuItems = computed<ContextMenuItem[][]>(() => {
  const item = menuItem.value
  const parentId = item?.type === 'folder' ? item.id : item?.parentId ?? null
  const createItems = [
    { label: 'New space', icon: 'i-lucide-plus', onSelect: () => create('space', parentId) },
    { label: 'New folder', icon: 'i-lucide-folder-plus', onSelect: () => create('folder', parentId) }
  ]
  if (!item) {
    return [createItems, ...(hasFiles ? [[{ label: 'Import...', icon: 'i-lucide-download', onSelect: () => importSpaces() }]] : [])]
  }

  const targets = [
    { id: null, label: 'Top level' },
    ...library.value.folders.map(({ id }) => ({
      id,
      label: folderPath(library.value, id).map(folder => folder.name).join(' / ')
    }))
  ].filter(({ id }) => canMove(item, id))

  const askDeleteLater = () => {
    const at = { x: mouse.x.value, y: mouse.y.value }
    runAfterMenu = () => askDelete(item, at)
  }

  const state = statuses.value.get(item.id)?.state
  const runItems = [
    ...(!state || state === 'failed' ? [{ label: 'Run', icon: 'i-lucide-play', onSelect: () => start(item.id) }] : []),
    ...(state ? [{ label: 'Stop', icon: 'i-lucide-square', onSelect: () => stop(item.id) }] : [])
  ].map(entry => ({ ...entry, disabled: !canRun || runningBusy.value.has(item.id) }))

  return [
    ...(item.type === 'folder' ? [createItems] : [runItems]),
    [
      { label: 'Rename', icon: 'i-lucide-pencil', kbds: ['F2'], onSelect: () => { renamingId.value = item.id } },
      {
        label: 'Move to',
        icon: 'i-lucide-folder-input',
        disabled: !targets.length,
        children: targets.map(({ id, label }) => ({ label, onSelect: () => move(item, id) }))
      },
      ...(item.type === 'space'
        ? [{ label: 'Settings', icon: 'i-lucide-settings', onSelect: () => { runAfterMenu = () => void openSettings(item.id) } }]
        : []),
      ...(item.type === 'space' && hasFiles
        ? [{ label: 'Export...', icon: 'i-lucide-upload', onSelect: () => exportSpace(item.id) }]
        : [])
    ],
    [{ label: 'Delete', icon: 'i-lucide-trash-2', kbds: ['delete'], onSelect: askDeleteLater }]
  ]
})

const DOTS = {
  starting: { color: 'bg-success/50', title: 'Starting' },
  running: { color: 'bg-success', title: 'Running' },
  failed: { color: 'bg-error', title: 'Stopped by a mistake' },
  suspended: { color: 'bg-warning', title: 'Stopped by the panic key' }
}
function dotOf(id: string) {
  const status = statuses.value.get(id)
  return status && DOTS[status.state]
}

defineExpose({ create, openFirst })
</script>

<template>
  <UContextMenu
    :items="menuItems"
    :content="{ onCloseAutoFocus: onMenuClosed }"
  >
    <div
      class="flex-1 pb-8"
      :class="{ 'bg-elevated/50': dropFolder === null }"
      @contextmenu.capture="menuItem = itemAt($event)"
      @dragover="onDragOver"
      @dragleave.self="dropFolder = undefined"
      @drop="onDrop"
    >
      <UTree
        v-model:expanded="expandedNow"
        :items="found"
        :model-value="items.get(openId)"
        :get-key="item => item.id"
        :nested="false"
        label-key="name"
        @select="onSelect"
      >
        <template #item-wrapper="{ item, level, expanded: isOpen }">
          <div
            :data-item="item.id"
            :draggable="renamingId !== item.id"
            class="flex h-8 w-full cursor-pointer items-center gap-2 pe-3 text-sm outline-none select-none hover:bg-elevated/50 focus-visible:bg-elevated"
            :class="[
              item.id === openId ? 'bg-elevated text-highlighted' : 'text-muted',
              { 'bg-accented': dropFolder === item.id }
            ]"
            :style="{ paddingInlineStart: `${12 + (level - 1) * 16}px` }"
            @dragstart="onDragStart($event, item)"
            @dragend="endDrag"
            @keydown.f2.self.prevent="renamingId = item.id"
            @keydown.delete.self.prevent="askDeleteByKey(item, $event)"
          >
            <UIcon
              :name="item.type === 'space' ? 'i-lucide-workflow' : isOpen ? 'i-lucide-folder-open' : 'i-lucide-folder'"
              class="size-4 shrink-0 text-dimmed"
            />
            <InlineEdit
              v-if="renamingId === item.id"
              :value="item.name"
              class="text-highlighted"
              @click.stop
              @done="finishRename(item, $event)"
            />
            <span
              v-else
              class="truncate"
            >{{ item.name }}</span>
            <span
              v-if="dotOf(item.id)"
              class="size-1.5 shrink-0 rounded-full"
              :class="dotOf(item.id)?.color"
              :title="dotOf(item.id)?.title"
            />
            <span
              v-if="item.triggerCount && renamingId !== item.id"
              class="ms-auto shrink-0 text-xs text-dimmed tabular-nums"
              :title="item.triggerCount === 1 ? '1 trigger' : `${item.triggerCount} triggers`"
            >{{ item.triggerCount }}</span>
          </div>
        </template>
      </UTree>
      <p
        v-if="isSearching && !found.length"
        class="px-3 py-2 text-sm text-dimmed"
      >
        Nothing found
      </p>
    </div>
  </UContextMenu>

  <ConfirmPopover
    v-model:open="deleteOpen"
    :at="deleteAt"
    :title="`Delete ${deleting?.name}?`"
    :description="deleting?.type === 'folder'
      ? 'What is in it moves up one level.'
      : 'Its nodes are deleted too. This can\'t be undone.'"
    confirm-label="Delete"
    @confirm="confirmDelete"
  />
</template>
