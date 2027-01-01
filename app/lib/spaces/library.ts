import type { SpaceOverview } from './overview'

// The rules for folders and spaces, shared by both stores. See docs/design/storage.md.

export interface Folder {
  id: string
  // Null means the top level, here and in SpaceInfo.
  parentId: string | null
  name: string
  // The order inside the folder, shared by its folders and spaces.
  position: number
}

// A space without its graph.
export interface SpaceInfo extends SpaceOverview {
  id: string
  folderId: string | null
  name: string
  position: number
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export interface Library {
  folders: Folder[]
  spaces: SpaceInfo[]
}

function childrenOf({ folders, spaces }: Library, folderId: string | null) {
  return {
    folders: folders.filter(folder => folder.parentId === folderId),
    spaces: spaces.filter(space => space.folderId === folderId)
  }
}

// The position after everything else in a folder.
export function nextPosition(library: Library, folderId: string | null): number {
  const { folders, spaces } = childrenOf(library, folderId)
  return Math.max(-1, ...[...folders, ...spaces].map(item => item.position)) + 1
}

// A folder can't go into itself or into one of its subfolders.
export function canMoveFolder({ folders }: Library, id: string, parentId: string | null): boolean {
  const parents = new Map(folders.map(folder => [folder.id, folder.parentId]))
  const seen = new Set<string>()
  for (let current = parentId; current !== null; current = parents.get(current) ?? null) {
    if (current === id || seen.has(current)) return false
    seen.add(current)
  }
  return true
}

// Where the contents of a folder go when it's deleted: up one level, after what is already there,
// in the same order.
export function movesOnDelete(library: Library, id: string) {
  const folder = library.folders.find(item => item.id === id)
  const parentId = folder?.parentId ?? null
  const first = nextPosition(library, parentId)
  const { folders, spaces } = childrenOf(library, id)

  return [
    ...folders.map(item => ({ type: 'folder' as const, id: item.id, from: item.position })),
    ...spaces.map(item => ({ type: 'space' as const, id: item.id, from: item.position }))
  ]
    .sort((a, b) => a.from - b.from)
    .map(({ type, id }, index) => ({ type, id, parentId, position: first + index }))
}

// The sidebar's tree. A folder always has `children`, so an empty one can be opened too.
export interface LibraryItem {
  type: 'folder' | 'space'
  id: string
  name: string
  parentId: string | null
  // Only a space has it.
  overview?: SpaceOverview
  children?: LibraryItem[]
}

export function libraryTree(library: Library, folderId: string | null = null): LibraryItem[] {
  const { folders, spaces } = childrenOf(library, folderId)
  return [
    ...folders.map(({ id, name, parentId, position }) => ({
      position,
      item: { type: 'folder' as const, id, name, parentId, children: libraryTree(library, id) }
    })),
    ...spaces.map(({ id, name, folderId, position, triggerCount, onlyIn }) => ({
      position,
      item: { type: 'space' as const, id, name, parentId: folderId, overview: { triggerCount, onlyIn } }
    }))
  ]
    .sort((a, b) => a.position - b.position)
    .map(({ item }) => item)
}

// What has the text in its name, inside its folders. A folder that matches keeps everything in it.
export function searchTree(items: LibraryItem[], text: string): LibraryItem[] {
  const wanted = text.trim().toLowerCase()
  if (!wanted) return items
  return items.flatMap((item) => {
    if (item.name.toLowerCase().includes(wanted)) return [item]
    const children = searchTree(item.children ?? [], wanted)
    return children.length ? [{ ...item, children }] : []
  })
}

// A folder and the ones around it, outermost first.
export function folderPath({ folders }: Library, id: string | null): Folder[] {
  const byId = new Map(folders.map(folder => [folder.id, folder]))
  const path: Folder[] = []
  for (let folder = byId.get(id ?? ''); folder && !path.includes(folder); folder = byId.get(folder.parentId ?? '')) {
    path.unshift(folder)
  }
  return path
}
