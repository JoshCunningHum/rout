import { describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { applyEdit } from '~/lib/details'
import { checkFormula } from '~/lib/formula/check'
import { fromOrigin, positionText, readRegion, regionText, toOrigin } from '~/lib/nodes/coordinates'
import { definitionOf } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import { boxBetween, findBox, moveBox, originAt, resizeBox, viewOf, windowAt, type Shot } from '~/lib/picker/geometry'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeOf } from '~/types/space'

const front = { left: 100, top: 100, width: 300, height: 200 }
const back = { left: 0, top: 50, width: 800, height: 500 }
const main: Shot = { name: 'main', left: 0, top: 0, width: 1000, height: 600, windows: [front, back] }
const side: Shot = { name: 'DELL', left: -500, top: 20, width: 500, height: 400, windows: [] }
const box = { left: 100, top: 100, right: 200, bottom: 150 }

describe('measuring', () => {
  it('finds the window in front', () => {
    expect(windowAt(main, { x: 150, y: 150 })).toBe(front)
    expect(windowAt(main, { x: 400, y: 150 })).toBe(back)
    expect(windowAt(main, { x: 900, y: 10 })).toBeUndefined()
  })

  it('measures from the window, the screen or the desktop', () => {
    expect(originAt(main, 'window', { x: 150, y: 150 })).toEqual({ x: 100, y: 100, from: '' })
    expect(originAt(main, 'window', { x: 900, y: 10 })).toEqual({ x: 0, y: 0, from: 'main' })
    expect(originAt(side, 'screen', { x: 5, y: 5 })).toEqual({ x: 0, y: 0, from: 'DELL' })
    expect(originAt(side, 'desktop', { x: 5, y: 5 })).toEqual({ x: 500, y: -20, from: 'desktop' })
  })

  it('shows an app at its real size, or smaller when it doesn\'t fit', () => {
    const page = { width: 1000, height: 800 }
    expect(viewOf({ ...front }, page, true, 2)).toEqual({ x: 425, y: 350, scale: 0.5 })
    expect(viewOf({ left: 0, top: 0, width: 1840, height: 100 }, page, true, 1).scale).toBe(0.5)
    expect(viewOf({ left: 0, top: 0, width: 2000, height: 1600 }, page, false, 2)).toEqual({ x: 0, y: 0, scale: 0.5 })
  })
})

describe('areas', () => {
  it('are drawn in any direction and stay on the picture', () => {
    expect(boxBetween({ x: 200, y: 150 }, { x: 100, y: 100 }, main)).toEqual(box)
    expect(boxBetween({ x: 990, y: 590 }, { x: 2000, y: 2000 }, main)).toEqual({ left: 990, top: 590, right: 1000, bottom: 600 })
    expect(boxBetween({ x: 5, y: 5 }, { x: 5, y: 5 }, main)).toEqual({ left: 5, top: 5, right: 6, bottom: 6 })
  })

  it('keep their size when moved against an edge', () => {
    expect(moveBox(box, { x: -500, y: 10 }, main)).toEqual({ left: 0, top: 110, right: 100, bottom: 160 })
  })

  it('stop at the opposite side when resized', () => {
    expect(resizeBox(box, ['left'], { x: 500, y: 0 }, main).left).toBe(199)
    expect(resizeBox(box, ['right', 'bottom'], { x: 10, y: 5000 }, main)).toEqual({ ...box, right: 210, bottom: 600 })
  })

  it('are found again where they were picked', () => {
    expect(findBox([side, main], { left: 0, top: 0, right: 10, bottom: 10 }, '')).toEqual({ shot: 1, box: { left: 100, top: 100, right: 110, bottom: 110 } })
    expect(findBox([side, main], { left: -400, top: 30, right: -390, bottom: 40 }, 'desktop')).toEqual({ shot: 0, box: { left: 100, top: 10, right: 110, bottom: 20 } })
    expect(findBox([side, main], box, 'LG')).toBeNull()
    expect(findBox([side], { ...box, right: 5000 }, 'DELL')).toBeNull()
    expect(findBox([main], { left: 0, top: 0, right: 0, bottom: 0 }, 'main')).toBeNull()
  })
})

describe('coordinates as formulas', () => {
  it('leaves out the focused window', () => {
    expect(positionText(40, 80, '')).toBe('position(40, 80)')
    expect(positionText(-5, 0, 'desktop')).toBe('position(-5, 0, \'desktop\')')
    expect(regionText(box, 'Studio\'s TV')).toBe('region(100, 100, 200, 150, "Studio\'s TV")')
  })

  it('reads back what it wrote', () => {
    for (const from of ['', 'main', 'desktop', 'Studio\'s TV']) expect(readRegion(regionText(box, from))).toEqual({ box, from })
    expect(readRegion('region(-5, 0, 1, 1, \'window\')')).toEqual({ box: { left: -5, top: 0, right: 1, bottom: 1 }, from: '' })
  })

  it('leaves calculated ones alone', () => {
    for (const text of ['', 'region(1, 2', 'region($a, 0, 1, 1)', '$area', 'position(1, 2)', 'region(0, 0, 1, 1, $name)']) {
      expect(readRegion(text)).toBeUndefined()
    }
  })

  it('accepts an origin in the check', () => {
    expect(checkFormula('position(1, 2, \'main\')', []).type).toBe('position')
    expect(checkFormula('region(1, 2, 3, 4, \'desktop\')', []).type).toBe('region')
    expect(checkFormula('position(1, 2, 3)', []).error?.message).toBe('from in position() needs text, not a number')
  })

  it('goes to a variable and back', () => {
    for (const from of ['', 'main', 'desktop']) expect(fromOrigin(toOrigin(from))).toBe(from)
  })
})

describe('fields', () => {
  it('sets the point and color of a pixel as one step', () => {
    const editor = useSpaceEditor(emptyGraph(), { save: vi.fn().mockResolvedValue(undefined) })
    const id = editor.add('detectPixel', { x: 0, y: 0 })
    applyEdit(editor, { type: 'fields', id, values: [{ path: 'at', value: draft('position(1, 2)') }, { path: 'pixels.0.color', value: draft('#ff0000') }] })
    const node = () => editor.nodes.get(id) as NodeOf<'detectPixel'>
    expect(node()).toMatchObject({ at: draft('position(1, 2)'), pixels: [{ color: draft('#ff0000') }] })
    editor.undo()
    expect(node()).toMatchObject({ at: draft(), pixels: [{ color: draft() }] })
  })

  it('shows the area of a mouse trigger only when it has one', () => {
    const { fields } = definitionOf('triggerMouse')
    const area = fields.find(field => field.path === 'range')!
    const node = { kind: 'triggerMouse' } as NodeOf<'triggerMouse'>
    // Older spaces have no `where`.
    expect([undefined, 'anywhere', 'inside', 'outside'].map(where => area.when!({ ...node, where } as never))).toEqual([false, false, true, true])
  })
})
