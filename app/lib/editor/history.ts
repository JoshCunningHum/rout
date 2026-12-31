import type { CanvasNode, GraphEdge, SpaceOverrides, Variable, WindowMatch } from '~/types/space'

// Undo and redo as a list of small changes. See docs/design/undo-redo.md.

export const HISTORY_LIMIT = 100

interface ChangeOf<Target extends string, Item> {
  target: Target
  id: string
  // Missing when the change adds the item.
  before?: Item
  // Missing when the change removes it.
  after?: Item
}

export type Change
  = | ChangeOf<'node', CanvasNode>
    | ChangeOf<'edge', GraphEdge>
    | ChangeOf<'variable', Variable>
    // A space has one of each, so their id is always the same.
    | ChangeOf<'onlyIn', WindowMatch[]>
    | ChangeOf<'overrides', SpaceOverrides>

export interface HistoryEntry {
  label: string
  changes: Change[]
  // Commits with the same key join the previous entry, for typing and nudging.
  mergeKey?: string
  at: number
}

// Later changes to an item replace its `after`, so an entry has one change per item.
export function mergeChanges(first: Change[], second: Change[]): Change[] {
  const merged = [...first]
  for (const change of second) {
    const index = merged.findIndex(item => item.target === change.target && item.id === change.id)
    if (index === -1) merged.push(change)
    else merged[index] = { ...merged[index], after: change.after } as Change
  }
  return merged
}

// The opposite of an entry: last change first, with `before` and `after` swapped.
export function invert(changes: Change[]): Change[] {
  return changes
    .map(change => ({ ...change, before: change.after, after: change.before }) as Change)
    .reverse()
}
