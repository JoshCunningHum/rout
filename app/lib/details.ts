import type { SpaceEditor } from '~/composables/use-space-editor'
import { isBox } from '~/lib/editor/groups'
import { setPath } from '~/lib/editor/paths'
import { allParameters, callable, functionAround, functionOf, parametersAround, parametersOf, scopeOf } from '~/lib/editor/functions'
import { isGuard, startingTriggers } from '~/lib/editor/triggers'
import { converted } from '~/lib/nodes/conditions'
import { setupsOf, type Screenshot } from '~/lib/nodes/detection'
import { isDetection, isFind, soughtIn } from '~/lib/nodes/sought'
import { nodeInputs, nodeTitle } from '~/lib/nodes/registry'
import { pathText } from '~/lib/recording/paths'
import { emptyValue, newVariable, type ReadVariable } from '~/lib/nodes/variables'
import type { CanvasNode, FunctionPoint, PositionPictures, Value, ValueType, Variable } from '~/types/space'

// What the form of a node shows, and what it can ask for. Both are plain data, because the form can be
// in another window (composables/use-details-windows.ts).

export interface DetailsState {
  // Null when it was deleted.
  node: CanvasNode | null
  title: string
  // To ask what its variables have while it runs.
  spaceId?: string
  isRunning?: boolean
  // What it's in, if anything.
  parentKind?: 'group' | 'function'
  variables: Variable[]
  // What formulas can use: the variables, and the parameters of the function it's in.
  readable: ReadVariable[]
  // Of this function, or the one it calls. Without a node, those of every function.
  parameters: ReadVariable[]
  // The nodes a Go to can continue at. Only filled in for one.
  targets: { nodeId: string, handleId: string, label: string }[]
  // The functions a call can use. Only filled in for one.
  functions: { id: string, label: string }[]
  // What detection is set up on.
  screenshots: Screenshot[]
  // How its type of detection takes pictures, when that isn't the standard way.
  capture?: 'duplication'
  // Whether it's in front of a trigger that starts a flow, and looks in the background.
  isGate: boolean
  // How long its recorded path is. The path itself can be too large to pass around.
  path?: string
}

export type GraphEdit
  = | { type: 'field', id: string, path: string, value?: unknown, typing?: boolean }
    // Several at once, as one step.
    | { type: 'fields', id: string, values: { path: string, value: unknown }[] }
    | { type: 'rename', id: string, label: string }
    // An If becomes a Switch, and the other way around.
    | { type: 'convert', id: string }
    | { type: 'toggle', ids: string[] }
    // Takes them out of the group they're in.
    | { type: 'leaveGroup', ids: string[] }
    | { type: 'addPoint', id: string, direction: FunctionPoint['direction'] }
    | { type: 'point', id: string, pointId: string, change: Partial<Pick<FunctionPoint, 'label' | 'offset'>>, typing?: boolean }
    | { type: 'removePoint', id: string, pointId: string }
    // Makes a call use another function.
    | { type: 'setFunction', id: string, functionId: string }
    // By its place in `setupsOf`, or else for the first.
    | { type: 'addScreenshot', id: string, screenshot: Screenshot, index?: number }
    // In a node that shows its positions, with the color there for one that looks for it.
    | { type: 'pickPosition', id: string, path: keyof PositionPictures, value: Value, color?: Value, screenshot?: Screenshot }
    // In these three, `id` can also be a parameter's. One is added to `functionId`.
    | { type: 'addVariable', functionId?: string }
    | { type: 'variable', id: string, change: Partial<Omit<Variable, 'id'>>, typing?: boolean }
    | { type: 'removeVariable', id: string }
    // Makes a variable and picks it in a node's field, as one step.
    | { type: 'createVariable', id: string, path: string, name: string, valueType: ValueType }
    // The field lost focus, so the next change is a new step to undo.
    | { type: 'seal' }
    | { type: 'undo' }
    | { type: 'redo' }

export type DetailsEdit
  = | GraphEdit
    // Lets the user click the node a Go to continues at, so the canvas handles it.
    | { type: 'pickTarget', id: string }
    // Draws where the mouse goes over the app.
    | { type: 'showPath', id: string }

// The canvas does these, and they don't change the graph.
export const isForCanvas = (edit: DetailsEdit) => edit.type === 'pickTarget' || edit.type === 'showPath'

export function detailsState(editor: SpaceEditor, nodeId: string | null, spaceId?: string, isRunning = false): DetailsState {
  const node = editor.nodes.get(nodeId ?? '') ?? null
  const parent = editor.nodes.get(node?.parentId ?? '')
  return {
    node,
    spaceId,
    isRunning,
    title: node ? nodeTitle(node, editor.summaryContext) : '',
    parentKind: parent && isBox(parent) ? parent.kind : undefined,
    variables: [...editor.variables.values()],
    readable: [...editor.variables.values(), ...(node ? parametersAround(node.id, editor.nodes) : [])],
    parameters: node ? parametersOf(node.kind === 'functionCall' ? functionOf(node.functionId, editor.nodes) : node) : allParameters(editor.nodes),
    targets: node?.kind === 'goTo' ? goToTargets(editor, node.id) : [],
    functions: node?.kind === 'functionCall'
      ? callable(node.parentId, editor.nodes).map(called => ({ id: called.id, label: nodeTitle(called) }))
      : [],
    path: pathOf(editor, node),
    capture: node && isDetection(node) ? editor.overrides.capture?.[soughtIn(node)] : undefined,
    isGate: !!node && isFind(node) && isGate(node.id, editor),
    screenshots: node && isDetection(node) ? [...new Set(setupsOf(node).flatMap(({ screenshotId }) => editor.screenshots.get(screenshotId ?? '') ?? []))] : []
  }
}

// Whether only guards are before it, and it leads to a trigger.
function isGate(id: string, { nodes, edges }: SpaceEditor): boolean {
  const wires = [...edges.values()]
  const starting = new Set(startingTriggers(nodes.values(), wires).map(trigger => trigger.id))
  const seen = new Set([id])
  for (const at of seen) {
    if (starting.has(at)) return true
    if (isGuard(nodes.get(at))) wires.forEach(({ source, target }) => source === at && seen.add(target))
  }
  return false
}

function pathOf({ paths }: SpaceEditor, node: CanvasNode | null) {
  const path = node && 'pathId' in node ? paths.get(node.pathId ?? '') : undefined
  return path && pathText(path)
}

// Every input a Go to can continue at. It can't cross the border of a function, but can use its points.
export function goToTargets({ nodes, summaryContext }: SpaceEditor, id: string): DetailsState['targets'] {
  const scope = functionAround(id, nodes)
  return [...nodes.values()].filter(node => node.id !== id).flatMap((node) => {
    const inputs = nodeInputs(node, summaryContext)
    const title = nodeTitle(node, summaryContext)
    const named = node.kind === 'function' || inputs.length > 1
    return inputs
      .filter(input => scopeOf({ id: node.id, handle: input.id }, 'target', nodes) === scope)
      .map(input => ({ nodeId: node.id, handleId: input.id, label: named ? `${title}: ${input.label}` : title }))
  })
}

export function applyEdit(editor: SpaceEditor, edit: GraphEdit) {
  switch (edit.type) {
    case 'field':
      return editor.update(edit.id, 'Edit node', node => setPath(node, edit.path, edit.value), {
        mergeKey: edit.typing ? `field:${edit.id}:${edit.path}` : undefined
      })
    case 'fields':
      return editor.update(edit.id, 'Edit node', node => edit.values.reduce((changed, { path, value }) => setPath(changed, path, value), node))
    case 'rename':
      return editor.rename(edit.id, edit.label, { mergeKey: `rename:${edit.id}` })
    case 'convert':
      return editor.update(edit.id, 'Convert', node => converted(node) ?? node)
    case 'toggle':
      return editor.toggleEnabled(edit.ids)
    case 'leaveGroup':
      return editor.leaveGroup(edit.ids)
    case 'addPoint':
      return editor.addPoint(edit.id, edit.direction)
    case 'point':
      return editor.updatePoint(edit.id, edit.pointId, edit.change, {
        mergeKey: edit.typing ? `point:${edit.pointId}:${Object.keys(edit.change).join()}` : undefined
      })
    case 'removePoint':
      return editor.removePoint(edit.id, edit.pointId)
    case 'setFunction':
      return editor.setFunction(edit.id, edit.functionId)
    case 'addScreenshot':
      return editor.addScreenshot(edit.id, edit.screenshot, edit.index)
    case 'pickPosition':
      return editor.pickPosition(edit.id, edit.path, edit.value, edit)
    case 'addVariable':
      return editor.addVariable(edit.functionId)
    case 'variable':
      return editor.updateVariable(edit.id, edit.change, {
        mergeKey: edit.typing ? `variable:${edit.id}:${Object.keys(edit.change).join()}` : undefined
      })
    case 'removeVariable':
      return editor.removeVariable(edit.id)
    case 'createVariable': {
      const node = editor.nodes.get(edit.id)
      if (!node) return
      const variable = {
        ...newVariable([]),
        name: edit.name,
        type: edit.valueType,
        initial: emptyValue(edit.valueType)
      }
      return editor.commit('Create variable', [
        { target: 'variable', id: variable.id, after: variable },
        { target: 'node', id: node.id, before: node, after: setPath(node, edit.path, variable.id) }
      ])
    }
    case 'seal':
      return editor.seal()
    case 'undo':
      return editor.undo()
    case 'redo':
      return editor.redo()
  }
}
