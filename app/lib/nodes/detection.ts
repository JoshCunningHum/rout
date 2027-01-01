import { clamp, findBox, originOn, shiftBox, type PickBox, type Shot } from '~/lib/picker/geometry'
import { toValue, valuesIn } from '~/lib/analyzer/values'
import { EvaluateError, evaluate, hasCurrent, textOf, valueOf, type Values, type Vector } from '~/lib/formula/evaluate'
import { FormulaError } from '~/lib/formula/parse'
import type { DetectImageNode, DetectTextNode, ImageToFind, ScreenshotSetup, Value, Variable } from '~/types/space'
import { readRegion, regionText } from './coordinates'
import { formulaText } from './values'
import type { ReadVariable } from './variables'

// Setting up image and text detection on a screenshot. See docs/design/detection.md.

// The picture itself is a file. See src-tauri/src/screenshots.rs.
export interface Screenshot {
  id: string
  shot: Shot
  // The name of a screen, or the app of a window.
  source: string
}

export type DetectionNode = DetectImageNode | DetectTextNode

export const isDetection = (node: { kind: string }): node is DetectionNode => node.kind === 'detectImage' || node.kind === 'detectText'

// What its screenshots are for: each image has one, while all texts share one.
export const setupsOf = (node: DetectionNode): ScreenshotSetup[] => node.kind === 'detectImage' ? node.images : [node]

// With others, in the same order.
export function withSetups(node: DetectionNode, setups: readonly ScreenshotSetup[]): DetectionNode {
  const change = <Item extends ScreenshotSetup>({ screenshotId: _, target: __, ...rest }: Item, next: ScreenshotSetup = {}) =>
    ({ ...rest, ...(next.screenshotId && { screenshotId: next.screenshotId }), ...(next.target && { target: next.target }) }) as Item
  return node.kind === 'detectImage'
    ? { ...node, images: node.images.map((image, index) => change(image, setups[index])) }
    : change(node, setups[0])
}

// Every image starts as different as the last one may be, on the same screenshot.
export function newImage({ images }: DetectImageNode): ImageToFind {
  const { screenshotId, tolerance } = images.at(-1)!
  return { id: crypto.randomUUID(), ...(screenshotId && { screenshotId }), tolerance }
}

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

export type DetectionTest
  = | { kind: 'detectImage', images: { screenshotId: string, target: PickBox, tolerance: number }[], region: TestRegion | null }
    | { kind: 'detectText', patterns: string[], matchCase: boolean, region: TestRegion | null }

export interface DetectionAnswer {
  found: boolean
  values: Partial<Record<'x' | 'y' | 'score' | 'text' | 'match' | 'which' | 'ms', string>>
}

// A formula gets the `current` values of the variables, or else what they start with. These throw an Error that says why
// the result can't be used.

function work(what: string, formula: Value | undefined, wanted: 'region' | 'number', variables: readonly Variable[], current: Values) {
  try {
    return evaluate(formulaText(formula), variables, wanted, current)
  } catch (error) {
    if (error instanceof EvaluateError || error instanceof FormulaError) throw new Error(`${what}: ${error.message}`, { cause: error })
    throw error
  }
}

// Null is everywhere.
export function regionOf({ region }: DetectionNode, variables: readonly Variable[], current: Values = {}): TestRegion | null {
  const written = formulaText(region).trim()
  if (!written) return null
  const { numbers, from } = work('Where to look', region, 'region', variables, current) as Vector
  const [left, top, right, bottom] = numbers.map(Math.round) as [number, number, number, number]
  if (right <= left || bottom <= top) throw new Error(`Where to look is empty: ${written} is (${numbers.join(', ')})`)
  return { box: { left, top, right, bottom }, from: from === 'window' ? '' : from }
}

export const isDrawn = ({ screenshotId, target }: ScreenshotSetup) => !!(screenshotId && target)
export const isReady = (node: DetectionNode) => node.kind === 'detectText' || node.images.every(isDrawn)

export function testOf(node: DetectionNode, variables: readonly Variable[], current: Values = {}): DetectionTest {
  const region = regionOf(node, variables, current)
  if (node.kind === 'detectText') {
    return { kind: node.kind, patterns: node.texts.map(({ text }) => formulaText(text)), matchCase: node.matchCase, region }
  }
  const images = node.images.map(({ screenshotId, target, tolerance: written }) => {
    if (!screenshotId || !target) throw new Error('Draw what to find first')
    const tolerance = work('Tolerance', written, 'number', variables, current) as number
    if (!(tolerance >= 0 && tolerance <= 100)) throw new Error(`The tolerance has to be from 0 to 100, and ${formulaText(written)} is ${tolerance}`)
    return { screenshotId, target, tolerance }
  })
  return { kind: node.kind, images, region }
}

// What the variables in it were for a test. Without `current`, the space wasn't running.
export function usedValues(node: DetectionNode, variables: readonly ReadVariable[], current: Values | null): string[] {
  const formulas = [node.region, ...(node.kind === 'detectImage' ? node.images.map(({ tolerance }) => tolerance) : [])].map(formulaText).filter(text => text.trim())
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
  return `(${left}, ${top}, ${right}, ${bottom}) ${from === '' ? 'in the focused window' : from === 'desktop' ? 'on the desktop' : `on the screen ${from}`}`
}

// The smallest whole tolerance that a score passes.
export const toleranceFor = (score: number) => clamp(Math.ceil(100 - score), 0, 100)
