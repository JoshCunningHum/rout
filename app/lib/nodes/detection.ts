import { clamp, findBox, originOn, shiftBox, type PickBox, type Point, type Shot } from '~/lib/picker/geometry'
import { toValue, valuesIn } from '~/lib/analyzer/values'
import { EvaluateError, evaluate, hasCurrent, textOf, valueOf, type Values, type Vector } from '~/lib/formula/evaluate'
import { FormulaError } from '~/lib/formula/parse'
import type { ImageToFind, PixelToFind, ScreenshotSetup, Value, Variable } from '~/types/space'
import { positionText, readPosition, readRegion, regionText } from './coordinates'
import { findOf, soughtIn, type DetectionNode } from './sought'
import { draft, formulaText } from './values'
import type { ReadVariable } from './variables'

// Setting up what to look for on a screenshot. See docs/design/detection.md.

// The picture itself is a file. See src-tauri/src/screenshots.rs.
export interface Screenshot {
  id: string
  shot: Shot
  // The name of a screen, or the app of a window.
  source: string
}

// What its screenshots are for: each image has one, while all texts or pixels share one. A trigger has both, the shared one last.
export function setupsOf(node: DetectionNode): ScreenshotSetup[] {
  if (node.kind === 'detectImage') return node.images
  return node.kind === 'triggerScreen' ? [...node.images, node] : [node]
}

// Which of them it is for the item with this place in the list.
export const setupIndex = (node: DetectionNode, item: number) => soughtIn(node) === 'image' ? item : setupsOf(node).length - 1

// With others, in the same order.
export function withSetups<Node extends DetectionNode>(node: Node, setups: readonly ScreenshotSetup[]): Node {
  const change = <Item extends ScreenshotSetup>({ screenshotId: _, target: __, ...rest }: Item, next: ScreenshotSetup = {}) =>
    ({ ...rest, ...(next.screenshotId && { screenshotId: next.screenshotId }), ...(next.target && { target: next.target }) }) as Item
  const images = 'images' in node ? { images: node.images.map((image, index) => change(image, setups[index])) } : {}
  return { ...(node.kind === 'detectImage' ? node : change(node as Node & ScreenshotSetup, setups.at(-1))), ...images }
}

// Every image starts as different as the last one may be, on the same screenshot.
export function newImage({ images }: { images: ImageToFind[] }): ImageToFind {
  const { screenshotId, tolerance } = images.at(-1)!
  return { id: crypto.randomUUID(), ...(screenshotId && { screenshotId }), tolerance }
}

// A pixel only copies how different it may be.
export const newPixel = ({ pixels }: { pixels: PixelToFind[] }): PixelToFind =>
  ({ id: crypto.randomUUID(), color: draft(), tolerance: pixels.at(-1)!.tolerance })

// Where to look, on the screenshot. Null when it's somewhere else, or not known.
export function regionOn(shot: Shot, region: TestRegion | null | undefined): PickBox | null {
  return region ? findBox([shot], region.box, region.from)?.box ?? null : null
}

// Variables with a place, which can be shown on the screenshot while the space runs.

export const PLACE_COLORS = ['#f472b6', '#facc15', '#4ade80', '#38bdf8', '#fb923c', '#c084fc', '#2dd4bf', '#f87171']

export interface PlaceOnShot {
  id: string
  name: string
  color: string
  // A position is a box without a size.
  box: PickBox
  isPoint: boolean
}

export interface PlaceVariable {
  id: string
  name: string
  color: string
  // Nothing when the running space doesn't have it.
  value?: string
  // It's a parameter, which only has another value while its function runs.
  isStarting?: boolean
  // Nothing when it's somewhere else.
  place?: PlaceOnShot
}

export function placeVariables(shot: Shot, variables: readonly ReadVariable[], current: Values): PlaceVariable[] {
  return variables.filter(({ type }) => type === 'position' || type === 'region').map((variable, index) => {
    const { id, name } = variable
    const color = PLACE_COLORS[index % PLACE_COLORS.length]!
    const isStarting = !!variable.isParameter
    if (!isStarting && !hasCurrent(variable, current)) return { id, name, color }
    const { type, numbers, from } = valueOf(variable, current, variables) as Vector
    const [left, top, right, bottom] = (type === 'position' ? [...numbers, ...numbers] : numbers) as [number, number, number, number]
    const origin = originOn(shot, from === 'window' ? '' : from)
    const box = origin && shiftBox({ left, top, right, bottom }, origin)
    // A region can be partly on it.
    const isPoint = type === 'position'
    const isOn = box && (isPoint || (box.left < box.right && box.top < box.bottom))
      && box.left < shot.width && box.top < shot.height && (isPoint ? box.left >= 0 && box.top >= 0 : box.right > 0 && box.bottom > 0)
    return { id, name, color, ...(isStarting && { isStarting }), value: textOf({ type, numbers: numbers.map(Math.round), from }), place: isOn ? { id, name, color, box, isPoint } : undefined }
  })
}

// Measured from the same point as before if that is known here, and otherwise from what was captured.
export function regionFrom(shot: Shot, box: PickBox, before: string): string {
  const known = readRegion(before)
  const found = known && findBox([shot], known.box, known.from)
  if (!found) return regionText(box, shot.name)
  return regionText(shiftBox(box, { x: known.box.left - found.box.left, y: known.box.top - found.box.top }), known.from)
}

// The same for a point.
export function positionFrom(shot: Shot, { x, y }: Point, before: string): string {
  const known = readPosition(before)
  const origin = known && originOn(shot, known.from)
  return origin ? positionText(x - origin.x, y - origin.y, known.from) : positionText(x, y, shot.name)
}

export function isInside(box: PickBox, around: PickBox): boolean {
  return box.left >= around.left && box.top >= around.top && box.right <= around.right && box.bottom <= around.bottom
}

// A pattern that finds exactly this text.
export function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('\n', '\\n')
}

// Testing. The same as `Test` and `Answer` in src-tauri/src/detection.rs.

export interface TestRegion {
  box: PickBox
  // Empty for the focused window.
  from: string
}

export type DetectionTest = { region: TestRegion | null, capture?: 'duplication' } & (
  | { kind: 'image', images: { screenshotId: string, target: PickBox, tolerance: number }[] }
  | { kind: 'text', patterns: string[], matchCase: boolean }
  | { kind: 'pixel', pixels: { color: string, tolerance: number }[] }
)

export interface DetectionAnswer {
  found: boolean
  values: Partial<Record<'x' | 'y' | 'score' | 'text' | 'match' | 'which' | 'ms' | 'each' | 'capture' | 'capturems' | 'instead', string>>
}

// How one of the things to look for did, in `each`. The same as `Each` in routd's search.rs.
export interface ItemAnswer {
  found: boolean
  score?: number
  at?: [number, number]
  text?: string
}

export const eachOf = ({ values: { each } }: DetectionAnswer): ItemAnswer[] => each ? JSON.parse(each) as ItemAnswer[] : []

// A formula gets the `current` values of the variables, or else what they start with. These throw an Error that says why
// the result can't be used.

function work(what: string, formula: Value | undefined, wanted: 'region' | 'number' | 'position' | 'color', variables: readonly Variable[], current: Values) {
  try {
    return evaluate(formulaText(formula), variables, wanted, current)
  } catch (error) {
    if (error instanceof EvaluateError || error instanceof FormulaError) throw new Error(`${what}: ${error.message}`, { cause: error })
    throw error
  }
}

// Null is everywhere.
export function regionOf(node: DetectionNode, variables: readonly Variable[], current: Values = {}): TestRegion | null {
  const find = findOf(node)
  if (find.kind === 'detectPixel' && find.where === 'point') {
    if (!formulaText(find.at).trim()) throw new Error('Pick where the pixel is first')
    const { numbers, from } = work('At', find.at, 'position', variables, current) as Vector
    const [x, y] = numbers.map(Math.round) as [number, number]
    return { box: { left: x, top: y, right: x + 1, bottom: y + 1 }, from: from === 'window' ? '' : from }
  }
  const { region } = find
  const written = formulaText(region).trim()
  if (!written) return null
  const { numbers, from } = work('Where to look', region, 'region', variables, current) as Vector
  const [left, top, right, bottom] = numbers.map(Math.round) as [number, number, number, number]
  if (right <= left || bottom <= top) throw new Error(`Where to look is empty: ${written} is (${numbers.join(', ')})`)
  return { box: { left, top, right, bottom }, from: from === 'window' ? '' : from }
}

export const isDrawn = ({ screenshotId, target }: ScreenshotSetup) => !!(screenshotId && target)
// What is missing before it can be tested.
export function missingIn(node: DetectionNode): string | undefined {
  const find = findOf(node)
  if (find.kind === 'detectImage') return find.images.every(isDrawn) ? undefined : 'Draw what to find first'
  return find.kind === 'detectPixel' && find.pixels.some(({ color }) => !formulaText(color).trim()) ? 'Pick a color first' : undefined
}

export function testOf(node: DetectionNode, variables: readonly Variable[], current: Values = {}, way?: 'duplication'): DetectionTest {
  const missing = missingIn(node)
  if (missing) throw new Error(missing)
  const find = findOf(node)
  const shared = { region: regionOf(node, variables, current), ...(way && { capture: way }) }
  const toleranceOf = (written: Value) => {
    const tolerance = work('Tolerance', written, 'number', variables, current) as number
    if (!(tolerance >= 0 && tolerance <= 100)) throw new Error(`The tolerance has to be from 0 to 100, and ${formulaText(written)} is ${tolerance}`)
    return tolerance
  }
  switch (find.kind) {
    case 'detectText': return { kind: 'text', patterns: find.texts.map(({ text }) => formulaText(text)), matchCase: find.matchCase, ...shared }
    case 'detectImage': return {
      kind: 'image',
      images: find.images.map(({ screenshotId, target, tolerance }) => ({ screenshotId: screenshotId!, target: target!, tolerance: toleranceOf(tolerance) })),
      ...shared
    }
    case 'detectPixel': return {
      kind: 'pixel',
      pixels: find.pixels.map(({ color, tolerance }) => ({ color: work('Color', color, 'color', variables, current) as string, tolerance: toleranceOf(tolerance) })),
      ...shared
    }
  }
}

// What the variables in it were for a test. Without `current`, the space wasn't running.
export function usedValues(node: DetectionNode, variables: readonly ReadVariable[], current: Values | null): string[] {
  const find = findOf(node)
  const values = find.kind === 'detectPixel'
    ? [find.where === 'point' ? find.at : find.region, ...find.pixels.flatMap(({ color, tolerance }) => [color, tolerance])]
    : [find.region, ...(find.kind === 'detectImage' ? find.images.map(({ tolerance }) => tolerance) : [])]
  const formulas = values.map(formulaText).filter(text => text.trim())
  const ids = new Set(formulas.flatMap((text) => {
    try {
      return [...valuesIn(toValue(text, variables))]
    } catch (error) {
      if (error instanceof FormulaError) return []
      throw error
    }
  }).flatMap(value => value.kind === 'variable' ? [value.variableId] : []))
  const used = variables.filter(({ id }) => ids.has(id))
  const say = (title: string, some: Variable[]) =>
    some.length ? [`${title}: ${some.map(variable => `$${variable.name} is ${textOf(valueOf(variable, current ?? {}, variables)).slice(0, 80)}`).join(', ')}`] : []
  if (!current) return say('With starting values, since the space isn\'t running', used)
  return [
    ...say('With the values it has now', used.filter(variable => hasCurrent(variable, current))),
    ...say('With starting values, until the space restarts', used.filter(variable => !variable.isParameter && !hasCurrent(variable, current))),
    ...say('With the starting values of parameters', used.filter(({ isParameter }) => isParameter))
  ]
}

export function placeText({ box: { left, top, right, bottom }, from }: TestRegion): string {
  const numbers = right - left === 1 && bottom - top === 1 ? [left, top] : [left, top, right, bottom]
  return `(${numbers.join(', ')}) ${from === '' ? 'in the focused window' : from === 'desktop' ? 'on the desktop' : `on the screen ${from}`}`
}

// The smallest whole tolerance that a score passes.
export const toleranceFor = (score: number) => clamp(Math.ceil(100 - score), 0, 100)
