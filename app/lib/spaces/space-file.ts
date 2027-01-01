import { GRAPH_VERSION } from '~/constants/nodes'
import { setupsOf, withSetups, type Screenshot } from '~/lib/nodes/detection'
import { isDetection } from '~/lib/nodes/sought'
import { getPath } from '~/lib/editor/paths'
import { withPlainCases } from '~/lib/nodes/conditions'
import { picturesOf, withPictures } from '~/lib/nodes/pictures'
import { formulaText } from '~/lib/nodes/values'
import type { PickBox } from '~/lib/picker/geometry'
import type { MousePath } from '~/lib/recording/paths'
import type { CanvasNode, NodeKind, ScreenshotSetup, SpaceGraph, Value } from '~/types/space'
import { upgradeGraph } from './upgrade'
import { FILE_FORMAT, FILE_VERSION, fileSchema, headSchema, type FilePicture, type SpaceFile } from './file-schema'

// A space as one file, to import somewhere else. See docs/design/storage.md, Space files.

export interface SpaceToExport {
  id: string
  name: string
  versions: string[]
  graph: SpaceGraph
  screenshots: Screenshot[]
  paths: MousePath[]
}

// `cut` gives a part of a screenshot as PNG in base64. Only those parts go into the file, except for the apps that positions were
// picked on, which are there as a whole.
export async function toFile(space: SpaceToExport, cut: (screenshotId: string, target: PickBox) => Promise<string>): Promise<SpaceFile> {
  const { id, name, versions, graph } = space
  const pictures = new Map<string, FilePicture>()

  const screenshotOf = (wanted: string | undefined) => space.screenshots.find(({ id }) => id === wanted)

  async function add(screenshot: Screenshot, target: PickBox) {
    const { left, top, right, bottom } = target
    const key = [screenshot.id, left, top, right, bottom].join()
    const [width, height] = [right - left, bottom - top]
    if (!pictures.has(key)) {
      pictures.set(key, {
        id: `picture-${pictures.size + 1}`,
        png: await cut(screenshot.id, target),
        source: screenshot.source,
        name: screenshot.shot.name,
        left: screenshot.shot.left + left,
        top: screenshot.shot.top + top,
        width,
        height,
        // Only pictures of apps have one, and those are there as a whole.
        ...(screenshot.shot.corner && { corner: screenshot.shot.corner })
      })
    }
    return { id: pictures.get(key)!.id, width, height }
  }

  async function withPicture(node: CanvasNode): Promise<CanvasNode> {
    const ids = new Map<string, string>()
    for (const [path, id] of Object.entries(picturesOf(node))) {
      const screenshot = screenshotOf(id)
      // An empty field doesn't show its picture.
      if (!screenshot || !formulaText(getPath(node, path) as Value | undefined)) continue
      const { width, height } = screenshot.shot
      ids.set(path, (await add(screenshot, { left: 0, top: 0, right: width, bottom: height })).id)
    }
    node = withPictures(node, (_, path) => ids.get(path))
    if (!isDetection(node)) return node
    const setups: ScreenshotSetup[] = []
    for (const { screenshotId, target } of setupsOf(node)) {
      const screenshot = target && screenshotOf(screenshotId)
      const added = screenshot && await add(screenshot, target)
      setups.push(added ? { screenshotId: added.id, target: { left: 0, top: 0, right: added.width, bottom: added.height } } : {})
    }
    return withSetups(node, setups)
  }

  const nodes: CanvasNode[] = []
  for (const node of graph.nodes) nodes.push(await withPicture(withPlainCases(node)))
  const usedPaths = new Set(nodes.map(node => 'pathId' in node ? node.pathId : undefined))
  return {
    format: FILE_FORMAT,
    formatVersion: FILE_VERSION,
    space: { id, name, versions, graph: { ...graph, nodes } },
    pictures: [...pictures.values()],
    paths: space.paths.filter(({ id }) => usedPaths.has(id))
  }
}

// Before its nodes are checked, since an older file has them in another form. What isn't a graph stays, to be found there.
function upgraded(data: unknown): unknown {
  const { space } = data as { space: { graph: SpaceGraph } }
  const { nodes } = space.graph
  if (!Array.isArray(nodes) || !nodes.every(node => typeof node === 'object' && node !== null)) return data
  return { ...data as object, space: { ...space, graph: upgradeGraph(space.graph) } }
}

export function readFile(content: string): SpaceFile {
  let data: unknown
  try {
    data = JSON.parse(content)
  } catch {
    throw new Error('This isn\'t a rout space')
  }
  const head = headSchema.safeParse(data)
  if (!head.success) throw new Error('This isn\'t a rout space')
  const { formatVersion, space } = head.data
  if (formatVersion > FILE_VERSION || space.graph.version > GRAPH_VERSION) {
    throw new Error('It was made with a newer version of rout. Update rout to import it')
  }
  const file = fileSchema.safeParse(upgraded(data))
  if (!file.success) {
    const { path, message } = file.error.issues[0]!
    throw new Error(`The file is damaged. ${path.join('.')}: ${message}`)
  }
  return file.data
}

// Pictures and paths get new ids, so a file never touches what belongs to another space.
export function withNewIds({ space, pictures, paths }: SpaceFile) {
  const ids = (items: { id: string }[]) => new Map(items.map(({ id }) => [id, crypto.randomUUID() as string]))
  const [pictureIds, pathIds] = [ids(pictures), ids(paths)]
  const nodes = space.graph.nodes.map((node): CanvasNode => {
    if (isDetection(node)) {
      node = withSetups(node, setupsOf(node).map(({ screenshotId, target }) => {
        const id = pictureIds.get(screenshotId ?? '')
        return id && target ? { screenshotId: id, target } : {}
      }))
    }
    node = withPictures(node, id => pictureIds.get(id))
    if (!('pathId' in node)) return node
    const { pathId, pathFromCursor, ...rest } = node
    const id = pathIds.get(pathId ?? '')
    if (!id) return { ...rest, motion: rest.motion === 'path' ? 'jump' : rest.motion } as CanvasNode
    return { ...node, pathId: id }
  })
  return {
    graph: { ...space.graph, nodes },
    pictures: pictures.map(picture => ({ ...picture, id: pictureIds.get(picture.id)! })),
    paths: paths.map(path => ({ ...path, id: pathIds.get(path.id)! }))
  }
}

// Versions

export interface SpaceVersions {
  versions: string[]
  // Since the last of them.
  changed: boolean
}

export type Comparison
  = | { result: 'new' | 'same' | 'newer' }
    // Importing would lose something of yours.
    | { result: 'ask', reason: 'changed' | 'older' | 'apart' }

// Of a file with the space that has the same id here, if there is one.
export function compareVersions(file: readonly string[], mine: SpaceVersions | undefined): Comparison {
  if (!mine) return { result: 'new' }
  const [theirs, latest] = [file.at(-1)!, mine.versions.at(-1)]
  if (mine.changed || !latest) return { result: 'ask', reason: 'changed' }
  if (theirs === latest) return { result: 'same' }
  if (file.includes(latest)) return { result: 'newer' }
  return { result: 'ask', reason: mine.versions.includes(theirs) ? 'older' : 'apart' }
}

// `Farm 2`, or the first free number after it.
export function freeSpaceName(name: string, taken: ReadonlySet<string>): string {
  const [, base, number] = /^(.*?)(?: (\d+))?$/s.exec(name)!
  let next = Number(number ?? 1) + 1
  while (taken.has(`${base} ${next}`)) next++
  return `${base} ${next}`
}

const RISKS: [kinds: NodeKind[], text: string][] = [
  [['openProgram', 'killProcess'], 'open or close programs'],
  [['runCommand'], 'run commands'],
  [['script'], 'run its own code'],
  [['deletePath'], 'delete files']
]

// What to look at before turning on a space from someone else.
export function risksOf(graph: SpaceGraph): string[] {
  const kinds = new Set(graph.nodes.map(({ kind }) => kind))
  return RISKS.filter(([risky]) => risky.some(kind => kinds.has(kind))).map(([, text]) => text)
}
