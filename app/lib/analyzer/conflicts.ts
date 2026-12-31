import type { TriggerNode } from '~/lib/editor/triggers'
import { normalKey, splitKeys } from '~/lib/keys'
import { readRegion } from '~/lib/nodes/coordinates'
import { formulaText } from '~/lib/nodes/values'
import type { PickBox } from '~/lib/picker/geometry'
import type { Condition, NodeOf } from '~/types/space'
import type { Flow, Reach } from './reach'

// Two triggers on the same input, when both could really fire. See docs/design/pipeline.md, Trigger conflicts.

export interface Conflict {
  // The one with the shorter keys comes first.
  triggers: [TriggerNode, TriggerNode]
  // Whether the keys of the first are only the start of the second's.
  isStart: boolean
}

// One way to get to a trigger: the output taken of each guard.
type Way = Map<string, string>

// Beyond this, two triggers count as able to fire together.
const MOST_WAYS = 50

function waysTo(id: string, flow: Flow, leads: Reach['leads']): Way[] | undefined {
  let tooMany = false
  function before(id: string, way: Way): Way[] {
    const wires = flow.into(id).filter(({ source }) => leads(source) && !way.has(source))
    if (!wires.length || tooMany) return [way]
    const ways = wires.flatMap(({ source, sourceHandle }) => before(source, new Map([...way, [source, sourceHandle]])))
    tooMany ||= ways.length > MOST_WAYS
    return ways
  }
  const ways = before(id, new Map())
  return tooMany ? undefined : ways
}

// The programs that a condition needs one of. Nothing when it can hold in any.
function programsIn(condition: Condition): Set<string> | undefined {
  if (condition.kind === 'activeWindow') {
    const names = condition.windows.map(({ exe }) => exe?.compare === 'equals' && exe.text ? exe.text.toLowerCase() : undefined)
    return names.length && names.every(name => name !== undefined) ? new Set(names) : undefined
  }
  if (condition.kind !== 'group' || condition.match === 'none') return
  const inner = condition.conditions.map(programsIn)
  if (condition.match === 'any') return inner.length && inner.every(names => names) ? new Set(inner.flatMap(names => [...names!])) : undefined
  return inner.filter(names => names).reduce((both, names) => both && names ? both.intersection(names) : names, undefined)
}

function canHoldTogether(a: Way, b: Way, flow: Flow): boolean {
  const both = [...a, ...b]
  if ([...a].some(([guard, output]) => b.has(guard) && b.get(guard) !== output)) return false
  const programs = both.flatMap(([guard, output]) => {
    const node = flow.nodes.get(guard)
    const branch = node?.kind === 'if' ? node.branches.find(({ id }) => id === output) : undefined
    return (branch && programsIn(branch.condition)) ?? []
  })
  return !programs.length || programs.reduce((shared, names) => shared.intersection(names)).size > 0
}

const isInside = (inner: PickBox, outer: PickBox) =>
  inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom

function placesOverlap(a: NodeOf<'triggerMouse'>, b: NodeOf<'triggerMouse'>): boolean {
  const [first, second] = [a, b].map(({ where = 'anywhere', range }) => ({ where, area: readRegion(formulaText(range)) }))
  if (first!.where === 'anywhere' || second!.where === 'anywhere') return true
  // Only known for plain numbers that are measured from the same place.
  if (!first!.area || !second!.area || first!.area.from !== second!.area.from) return true
  const [x, y] = [first!.area.box, second!.area.box]
  if (first!.where === 'inside' && second!.where === 'inside') {
    return x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom
  }
  if (first!.where === 'outside' && second!.where === 'outside') return true
  return first!.where === 'inside' ? !isInside(x, y) : !isInside(y, x)
}

// The presses that set it off, one after another. Nothing for time, which has no input.
function inputOf(trigger: TriggerNode): string[] {
  if (trigger.kind === 'triggerKey') return splitKeys(trigger.keys).map(normalKey)
  return trigger.kind === 'triggerMouse' ? [`mouse ${[...trigger.modifiers].sort().join(' ')} ${trigger.button}`] : []
}

export function conflictsOf(flow: Flow, { triggers, leads }: Reach): Conflict[] {
  const inputs = triggers.map(trigger => ({ trigger, input: inputOf(trigger), ways: waysTo(trigger.id, flow, leads) }))
    .filter(({ input }) => input.length)
  // Only those with the same first press can clash.
  return [...Map.groupBy(inputs, ({ input }) => input[0]).values()].flatMap(group => group.flatMap((one, index) =>
    group.slice(index + 1).flatMap((other): Conflict[] => {
      const [short, long] = one.input.length <= other.input.length ? [one, other] : [other, one]
      if (!short.input.every((press, at) => press === long.input[at])) return []
      if (short.trigger.kind === 'triggerMouse' && long.trigger.kind === 'triggerMouse' && !placesOverlap(short.trigger, long.trigger)) return []
      if (short.ways && long.ways && !short.ways.some(a => long.ways!.some(b => canHoldTogether(a, b, flow)))) return []
      return [{ triggers: [short.trigger, long.trigger], isStart: short.input.length < long.input.length }]
    })))
}
