import { GRAPH_VERSION } from '~/constants/nodes'
import type { Screenshot } from '~/lib/nodes/detection'
import type { MousePath } from '~/lib/recording/paths'
import type { SpaceGraph } from '~/types/space'
import type { Folder, Library, SpaceInfo } from './library'

// Where folders, spaces and graphs are kept. There are two versions: SQLite in the app, and
// localStorage in a browser (`just web`).
export interface SpaceStore {
  list: () => Promise<Library>

  createFolder: (name: string, parentId: string | null) => Promise<Folder>
  renameFolder: (id: string, name: string) => Promise<void>
  // Moving puts the item last in its new folder.
  moveFolder: (id: string, parentId: string | null) => Promise<void>
  // Moves the contents up one level, so it never deletes a space.
  deleteFolder: (id: string) => Promise<void>

  createSpace: (name: string, folderId: string | null) => Promise<SpaceInfo>
  renameSpace: (id: string, name: string) => Promise<void>
  moveSpace: (id: string, folderId: string | null) => Promise<void>
  deleteSpace: (id: string) => Promise<void>

  loadGraph: (id: string) => Promise<SpaceGraph>
  saveGraph: (id: string, graph: SpaceGraph) => Promise<void>

  // The pictures are files that are there already.
  loadScreenshots: (spaceId: string) => Promise<Screenshot[]>
  saveScreenshot: (spaceId: string, screenshot: Screenshot) => Promise<void>
  // Also deletes the files.
  deleteScreenshots: (ids: string[]) => Promise<void>

  loadPaths: (spaceId: string) => Promise<MousePath[]>
  savePaths: (spaceId: string, paths: MousePath[]) => Promise<void>
  deletePaths: (ids: string[]) => Promise<void>
}

export function emptyGraph(): SpaceGraph {
  return { version: GRAPH_VERSION, variables: [], nodes: [], edges: [] }
}
