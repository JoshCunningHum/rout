import { GRAPH_VERSION } from '~/constants/nodes'
import type { Screenshot } from '~/lib/nodes/detection'
import type { MousePath } from '~/lib/recording/paths'
import type { SpaceGraph } from '~/types/space'
import type { SpaceFile } from './file-schema'
import type { Folder, Library, SpaceInfo } from './library'
import type { SpaceVersions } from './space-file'
import { upgradeGraph } from './upgrade'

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
  // Whether it should run.
  setEnabled: (id: string, enabled: boolean) => Promise<void>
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

  // Files. See lib/spaces/space-file.ts.
  loadVersions: (id: string) => Promise<StoredVersions | undefined>
  // `savedAt` is from before the file was written. What was saved since then isn't in the version.
  markExported: (id: string, versions: string[], savedAt: number) => Promise<void>
  // Into the space with this id. Without one, it's added at the top level, turned off.
  importSpace: (file: SpaceFile, into: ImportInto) => Promise<void>
}

export interface StoredVersions extends SpaceVersions {
  name: string
  savedAt: number
}

export interface ImportInto extends SpaceVersions {
  id: string
  name: string
}

export function emptyGraph(): SpaceGraph {
  return { version: GRAPH_VERSION, variables: [], nodes: [], edges: [] }
}

// What was saved can be from an older version.
export const loaded = (graph: SpaceGraph): SpaceGraph => upgradeGraph(withoutStrays(graph))

// Version 0.0.1 could save the settings of a space as one of its wires. Only a wire has a source.
export const isStray = (edge: unknown) => typeof edge === 'object' && edge !== null && !('source' in edge)
const withoutStrays = (graph: SpaceGraph): SpaceGraph =>
  graph.edges.some(isStray) ? { ...graph, edges: graph.edges.filter(edge => !isStray(edge)) } : graph
