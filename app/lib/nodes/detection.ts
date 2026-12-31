import { clamp, findBox, shiftBox, type PickBox, type Shot } from '~/lib/picker/geometry'
import type { DetectImageNode, DetectTextNode } from '~/types/space'
import { readRegion, regionText } from './coordinates'
import { formulaText } from './values'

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

// Where to look, on the screenshot. Null when it's somewhere else, or only known when the script runs.
export function regionOn(shot: Shot, region: string): PickBox | null {
  const known = readRegion(region)
  return known ? findBox([shot], known.box, known.from)?.box ?? null : null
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

interface TestRegion {
  box: PickBox
  from: string
}

export type DetectionTest
  = | { kind: 'detectImage', screenshotId: string, target: PickBox, tolerance: number, region: TestRegion | null }
    | { kind: 'detectText', pattern: string, matchCase: boolean, region: TestRegion | null }

export interface DetectionAnswer {
  found: boolean
  values: Partial<Record<'x' | 'y' | 'score' | 'text' | 'match' | 'ms', string>>
}

// Or why it can't be tested.
export function testOf(node: DetectionNode): DetectionTest | string {
  const written = formulaText(node.region)
  const region = written.trim() ? readRegion(written) : null
  if (region === undefined) return 'The region is only known while the script runs'
  if (node.kind === 'detectText') {
    return { kind: node.kind, pattern: formulaText(node.text), matchCase: node.matchCase, region }
  }
  if (!node.screenshotId || !node.target) return 'Draw what to find first'
  const text = formulaText(node.tolerance).trim()
  const tolerance = Number(text)
  if (!text || Number.isNaN(tolerance)) return 'The tolerance is only known while the script runs'
  return { kind: node.kind, screenshotId: node.screenshotId, target: node.target, tolerance, region }
}

// The smallest whole tolerance that a score passes.
export const toleranceFor = (score: number) => clamp(Math.ceil(100 - score), 0, 100)
