import type { DetectImageNode, DetectPixelNode, DetectTextNode, ImageToFind, PixelToFind, Sought, TextToFind, TriggerScreenNode } from '~/types/space'

// What the nodes that look at the screen look for. See docs/design/detection.md.

export type FindNode = DetectImageNode | DetectTextNode | DetectPixelNode
export type DetectionNode = FindNode | TriggerScreenNode

export const isFind = (node: { kind: string }): node is FindNode => ['detectImage', 'detectText', 'detectPixel'].includes(node.kind)
export const isDetection = (node: { kind: string }): node is DetectionNode => isFind(node) || node.kind === 'triggerScreen'

const KINDS: Record<FindNode['kind'], Sought> = { detectImage: 'image', detectText: 'text', detectPixel: 'pixel' }
export const soughtIn = (node: DetectionNode): Sought => node.kind === 'triggerScreen' ? node.look : KINDS[node.kind]

// The trigger as the node that looks once for the same. Anything else stays what it is.
export function findOf(node: DetectionNode): FindNode {
  if (node.kind !== 'triggerScreen') return node
  const { kind: _, look, every: __, images, texts, pixels, where, at, region, matchCase, screenshotId, target, pictures, saveTextTo, ...base } = node
  const setup = { ...(screenshotId && { screenshotId }), ...(target && { target }) }
  if (look === 'image') return { ...base, kind: 'detectImage', images, ...(region && { region }) }
  if (look === 'text') return { ...base, ...setup, kind: 'detectText', texts, matchCase, ...(region && { region }), ...(saveTextTo && { saveTextTo }) }
  return { ...base, ...setup, kind: 'detectPixel', pixels, where, at, ...(region && { region }), ...(pictures && { pictures }) }
}

// The list, and where it is in the node.
export function soughtList(node: DetectionNode): { path: 'images' | 'texts' | 'pixels', items: (ImageToFind | TextToFind | PixelToFind)[] } {
  const find = findOf(node)
  if (find.kind === 'detectImage') return { path: 'images', items: find.images }
  return find.kind === 'detectText' ? { path: 'texts', items: find.texts } : { path: 'pixels', items: find.pixels }
}

// A pixel at one place, instead of anywhere in an area.
export const isAtPoint = (node: DetectionNode): boolean => soughtIn(node) === 'pixel' && 'where' in node && node.where === 'point'
