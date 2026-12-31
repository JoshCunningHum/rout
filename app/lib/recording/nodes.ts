import type { RecordOptions } from '~/composables/use-record-options'
import { toNotation } from '~/lib/keys'
import { positionText, toOrigin } from '~/lib/nodes/coordinates'
import { createNode } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import type { CanvasNode, KeyModifier, KeyTiming, MouseButton, NodeKind, NodeOf } from '~/types/space'
import { pathOf, type MousePath, type PathPoint, type ScreenArea } from './paths'

// Turns what was recorded into nodes. See docs/design/actions.md, Recording.

// The same as in src-tauri/src/recording.rs. Times are in ms, and places in real pixels on the desktop.

type Held = Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>

export type RecordedEvent = Held & PathPoint & (
  | { kind: 'move' }
  | { kind: 'button', button: MouseButton, down: boolean }
  // In notches.
  | { kind: 'wheel', up: number, right: number }
  | { kind: 'key', key: string, code: string, down: boolean }
)

export interface Recording {
  events: RecordedEvent[]
  // Which window had the focus from that time on.
  windows: { time: number, area: { left: number, top: number, right: number, bottom: number } | null }[]
  screens: ScreenArea[]
  // With the button instead of the key, so the mouse went to the bar.
  stoppedOnBar: boolean
}

type Keeps = Pick<RecordOptions, 'mousePaths' | 'keyHoldTimes' | 'keyDelays' | 'pauses'>

// All in ms, except the distance.
const SAME_PLACE = 4 // pixels
const DOUBLE_CLICK = 500
const LONG_PRESS = 200
// Fast typing presses the next key before the last one is up.
const OVERLAP = 150
// Shorter movement while a key is down is by accident.
const HELD_WHILE_MOVING = 300
const KEY_PAUSE = 1000
const SAME_SCROLL = 500
// The mouse stopped, and what comes after is another movement.
const REST = 200
const SHORTEST_WAIT = 50

// From going down to going up.
interface Press<Event> {
  down: Event
  start: number
  end: number
  // Where it went up.
  to: PathPoint
}
type KeyEvent = Extract<RecordedEvent, { kind: 'key' }>
type ButtonEvent = Extract<RecordedEvent, { kind: 'button' }>
type WheelEvent = Extract<RecordedEvent, { kind: 'wheel' }>

type Item = { start: number, end: number } & (
  | { kind: 'keys', keys: string[], timings: Required<KeyTiming>[] }
  | { kind: 'holdKey', keys: string, mode: 'down' | 'up' }
  | { kind: 'click', event: ButtonEvent, count: number }
  | { kind: 'holdButton', event: ButtonEvent, mode: 'down' | 'up', at: PathPoint }
  | { kind: 'drag', event: ButtonEvent, points: PathPoint[] }
  | { kind: 'scroll', event: WheelEvent, direction: 'up' | 'down' | 'left' | 'right', amount: number }
  | { kind: 'move', points: PathPoint[] }
)

const distance = (one: PathPoint, other: PathPoint) => Math.hypot(one.x - other.x, one.y - other.y)
const isModifier = ({ key }: KeyEvent) => ['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(key)

function modifiersOf({ ctrlKey, altKey, shiftKey, metaKey }: Held): KeyModifier[] {
  const held: Record<KeyModifier, boolean> = { ctrl: ctrlKey, alt: altKey, shift: shiftKey, win: metaKey }
  return (Object.keys(held) as KeyModifier[]).filter(name => held[name])
}

// One that is still down counts until the end. One that only goes up was pressed before the recording.
function pressesOf<Event extends KeyEvent | ButtonEvent>(events: Event[], nameOf: (event: Event) => string, end: PathPoint): Press<Event>[] {
  const open = new Map<string, Press<Event>>()
  const presses: Press<Event>[] = []
  for (const event of events) {
    const name = nameOf(event)
    if (event.down) {
      if (open.has(name)) continue
      const press = { down: event, start: event.time, end: end.time, to: end }
      open.set(name, press)
      presses.push(press)
    } else {
      const press = open.get(name)
      if (press) Object.assign(press, { end: event.time, to: event })
      open.delete(name)
    }
  }
  return presses
}

export interface RecordedNodes {
  // From first to last, each after the one before.
  nodes: CanvasNode[]
  paths: MousePath[]
  // Keys without a name, such as a modifier on its own.
  skipped: number
}

export function recordedNodes(recording: Recording, keeps: Keeps): RecordedNodes {
  const events = withoutEnd(recording)
  const { items, skipped } = itemsOf(events, keeps)
  const paths: MousePath[] = []

  // The window that had the focus then, when the point is in it.
  function measuredFrom({ time, x, y }: PathPoint) {
    const area = recording.windows.findLast(window => window.time <= time)?.area
    const isInside = area && x >= area.left && x < area.right && y >= area.top && y < area.bottom
    return isInside ? { x: area.left, y: area.top, from: '' } : { x: 0, y: 0, from: 'desktop' }
  }
  function placeOf(point: PathPoint, corner = measuredFrom(point)) {
    return draft(positionText(Math.round(point.x - corner.x), Math.round(point.y - corner.y), corner.from))
  }
  function motionOf(points: PathPoint[]) {
    if (!keeps.mousePaths) return { motion: 'jump' as const }
    const corner = measuredFrom(points[0]!)
    const path = pathOf(points, corner, toOrigin(corner.from), recording.screens)
    paths.push(path)
    return { motion: 'path' as const, pathId: path.id }
  }

  function nodeOf(item: Item): CanvasNode {
    switch (item.kind) {
      case 'keys': return make('pressKeys', { keys: item.keys.join(''), ...timingsOf(item.timings, keeps) })
      case 'holdKey': return make('pressKeys', { keys: item.keys, mode: item.mode })
      case 'click': return make('click', {
        button: item.event.button,
        count: draft(String(item.count)),
        at: placeOf(item.event),
        modifiers: modifiersOf(item.event),
        ...(item.count === 1 && item.end - item.start >= LONG_PRESS && { holdMs: draft(String(Math.round(item.end - item.start))) })
      })
      case 'holdButton': return make('click', {
        button: item.event.button,
        at: placeOf(item.at),
        modifiers: modifiersOf(item.event),
        mode: item.mode
      })
      case 'drag': return make('drag', {
        button: item.event.button,
        from: placeOf(item.points[0]!),
        to: placeOf(item.points.at(-1)!),
        modifiers: modifiersOf(item.event),
        ...motionOf(item.points)
      })
      case 'scroll': return make('scroll', {
        direction: item.direction,
        amount: draft(String(Math.max(1, Math.round(item.amount)))),
        at: placeOf(item.event),
        modifiers: modifiersOf(item.event)
      })
      case 'move': return make('moveMouse', { to: placeOf(item.points.at(-1)!), ...motionOf(item.points) })
    }
  }

  const nodes: CanvasNode[] = []
  let clock = items[0]?.start ?? 0
  for (const item of items) {
    const pause = Math.round(item.start - clock)
    if (keeps.pauses && pause >= SHORTEST_WAIT) nodes.push(make('wait', { ms: draft(String(pause)) }))
    nodes.push(nodeOf(item))
    clock = Math.max(clock, item.end)
  }
  return { nodes, paths, skipped }
}

const make = <Kind extends NodeKind>(kind: Kind, values: Partial<NodeOf<Kind>>) =>
  ({ ...createNode(kind, { x: 0, y: 0 }), ...values }) as CanvasNode

function timingsOf(timings: Required<KeyTiming>[], { keyHoldTimes, keyDelays }: Keeps) {
  if (!keyHoldTimes && !keyDelays) return {}
  return { timings: timings.map(({ holdMs, gapMs }): KeyTiming => ({ ...(keyHoldTimes && { holdMs }), ...(keyDelays && { gapMs }) })) }
}

// Nobody wants the way to the Stop button in their recording.
function withoutEnd({ events, stoppedOnBar }: Recording): RecordedEvent[] {
  return stoppedOnBar ? events.slice(0, events.findLastIndex(({ kind }) => kind !== 'move') + 1) : events
}

function itemsOf(events: RecordedEvent[], keeps: Keeps): { items: Item[], skipped: number } {
  const last = events.at(-1)
  if (!last) return { items: [], skipped: 0 }

  const moves = events.filter(event => event.kind === 'move')
  const wheels = events.filter(event => event.kind === 'wheel' && (event.up || event.right)) as WheelEvent[]
  const buttons = pressesOf(events.filter(event => event.kind === 'button'), ({ button }) => button, last)
  // By its place, since the character changes when Shift is let go first.
  const pressed = pressesOf(events.filter(event => event.kind === 'key'), ({ code, key }) => code || key.toLowerCase(), last)

  // Modifiers show in the keys and clicks they're held for. Any other use of one can't be written down.
  const isUsed = ({ start, end }: Press<KeyEvent>) => [...pressed.filter(({ down }) => !isModifier(down)), ...buttons, ...wheels.map(({ time }) => ({ start: time }))]
    .some(other => other.start >= start && other.start <= end)
  const named = pressed.flatMap(press => isModifier(press.down) ? [] : { ...press, keys: toNotation(press.down) })
  const keys = named.filter((press): press is typeof press & { keys: string } => !!press.keys)
  const skipped = named.length - keys.length + pressed.filter(press => isModifier(press.down) && !isUsed(press)).length

  const within = (press: { start: number, end: number }, time: number) => time > press.start && time < press.end
  const travelled = (press: { start: number, end: number }) => {
    const inside = moves.filter(({ time }) => within(press, time))
    return inside.length ? Math.max(...inside.map(point => distance(inside[0]!, point))) : 0
  }

  const isHeldKey = (press: Press<KeyEvent>) =>
    buttons.some(({ start }) => within(press, start))
    || wheels.some(({ time }) => within(press, time))
    || keys.some(other => within(press, other.start) && (press.end - other.start > OVERLAP || other.end < press.end))
    || (keeps.mousePaths && press.end - press.start >= HELD_WHILE_MOVING && travelled(press) > SAME_PLACE)
  const isHeldButton = (press: Press<ButtonEvent>) =>
    keys.some(({ start }) => within(press, start))
    || wheels.some(({ time }) => within(press, time))
    || buttons.some(({ start }) => within(press, start))

  const items: Item[] = []
  // The mouse moves as part of these.
  const covered: { start: number, end: number }[] = []

  for (const press of keys) {
    const { start, end, keys } = press
    if (isHeldKey(press)) {
      items.push({ kind: 'holdKey', keys, mode: 'down', start, end: start }, { kind: 'holdKey', keys, mode: 'up', start: end, end })
    } else {
      items.push({ kind: 'keys', keys: [keys], timings: [{ holdMs: Math.round(end - start), gapMs: 0 }], start, end })
    }
  }
  for (const press of buttons) {
    const { start, end, down, to } = press
    if (isHeldButton(press)) {
      items.push(
        { kind: 'holdButton', event: down, mode: 'down', at: down, start, end: start },
        { kind: 'holdButton', event: down, mode: 'up', at: to, start: end, end }
      )
      continue
    }
    covered.push({ start, end })
    if (Math.max(distance(down, to), travelled(press)) > SAME_PLACE) {
      items.push({ kind: 'drag', event: down, points: [down, ...moves.filter(({ time }) => within(press, time)), to], start, end })
    } else {
      items.push({ kind: 'click', event: down, count: 1, start, end })
    }
  }
  for (const event of wheels) {
    const { up, right, time } = event
    const isSideways = Math.abs(right) > Math.abs(up)
    const amount = isSideways ? right : up
    const direction = isSideways ? (amount > 0 ? 'right' : 'left') : (amount > 0 ? 'up' : 'down')
    items.push({ kind: 'scroll', event, direction, amount: Math.abs(amount), start: time, end: time })
  }
  items.sort((a, b) => a.start - b.start)

  if (keeps.mousePaths) items.push(...movesBetween(items, moves.filter(({ time }) => !covered.some(({ start, end }) => time >= start && time <= end))))
  return { items: joined(items.sort((a, b) => a.start - b.start)), skipped }
}

// Movement ends where the mouse rests, and where something else happens.
function movesBetween(items: Item[], moves: PathPoint[]): Item[] {
  const starts = items.map(({ start }) => start)
  const runs: PathPoint[][] = []
  let next = 0
  for (const point of moves) {
    const before = runs.at(-1)?.at(-1)
    let isCut = !before || point.time - before.time > REST
    while (next < starts.length && starts[next]! <= point.time) {
      next++
      isCut = true
    }
    if (isCut) runs.push([point])
    else runs.at(-1)!.push(point)
  }
  return runs
    .filter(points => points.some(point => distance(points[0]!, point) > SAME_PLACE))
    .map(points => ({ kind: 'move', points, start: points[0]!.time, end: points.at(-1)!.time }))
}

// Keys after each other become one node, and so do clicks of a double-click and turns of the wheel.
function joined(items: Item[]): Item[] {
  const result: Item[] = []
  for (const item of items) {
    const before = result.at(-1)
    if (before?.kind === 'keys' && item.kind === 'keys' && item.start - before.end <= KEY_PAUSE) {
      const timing = before.timings.at(-1)!
      const pressed = before.end - timing.holdMs
      timing.holdMs = Math.max(0, Math.min(timing.holdMs, Math.round(item.start - pressed)))
      timing.gapMs = Math.max(0, Math.round(item.start - before.end))
      before.keys.push(...item.keys)
      before.timings.push(...item.timings)
      before.end = item.end
    } else if (before?.kind === 'click' && item.kind === 'click' && before.event.button === item.event.button
      && item.start - before.end <= DOUBLE_CLICK && distance(before.event, item.event) <= SAME_PLACE
      && modifiersOf(before.event).join() === modifiersOf(item.event).join()) {
      before.count++
      before.end = item.end
    } else if (before?.kind === 'scroll' && item.kind === 'scroll' && before.direction === item.direction
      && item.start - before.end <= SAME_SCROLL && modifiersOf(before.event).join() === modifiersOf(item.event).join()) {
      before.amount += item.amount
      before.end = item.end
    } else {
      result.push(item)
    }
  }
  return result
}
