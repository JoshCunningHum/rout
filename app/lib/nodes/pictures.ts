import type { CanvasNode, PositionPictures } from '~/types/space'
import { setupsOf } from './detection'
import { isDetection } from './sought'

// The screenshots that nodes point at: what detection is set up on, and the apps that positions were picked on.

const entriesOf = (pictures: PositionPictures) =>
  Object.entries(pictures).filter((entry): entry is [keyof PositionPictures, string] => !!entry[1])

// By the path of the field.
export const picturesOf = (node: CanvasNode): PositionPictures => 'pictures' in node && node.pictures ? node.pictures : {}

export function screenshotIdsOf(node: CanvasNode): string[] {
  const ids = entriesOf(picturesOf(node)).map(([, id]) => id)
  return isDetection(node) ? [...ids, ...setupsOf(node).flatMap(({ screenshotId }) => screenshotId ?? [])] : ids
}

// With other ids. Nothing takes one away.
export function withPictures(node: CanvasNode, idOf: (id: string, path: keyof PositionPictures) => string | undefined): CanvasNode {
  if (!('pictures' in node)) return node
  const { pictures, ...rest } = node
  const kept = entriesOf(pictures ?? {}).flatMap(([path, id]) => {
    const next = idOf(id, path)
    return next ? [[path, next] as const] : []
  })
  return (kept.length ? { ...rest, pictures: Object.fromEntries(kept) } : rest) as CanvasNode
}
