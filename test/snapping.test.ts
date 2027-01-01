import { describe, expect, it } from 'vitest'
import { around, snap } from '~/lib/editor/snapping'

const box = (x: number, y: number, width = 200, height = 60) => ({ x, y, width, height })
const both = { grid: true, lineUp: true, reach: 6 }

describe('snapping', () => {
  it('lands on the grid by the corner, also below zero', () => {
    expect(snap(box(13, -18), [], both)).toEqual({ x: -3, y: -2, guides: [] })
    expect(snap(box(13, -18), [], { ...both, grid: false })).toEqual({ x: 0, y: 0, guides: [] })
  })

  it('lines up edges, which wins over the grid in that direction only', () => {
    const { x, y, guides } = snap(box(104, 303), [box(103, 0)], both)
    expect([x, y]).toEqual([-1, -3])
    expect(guides).toEqual([{ axis: 'x', at: 103, from: 0, to: 360 }])
  })

  it('lines up centers of different sizes, and an edge with the opposite one', () => {
    expect(snap(box(52, 300, 100), [box(0, 0)], { ...both, grid: false }).x).toBe(-2)
    expect(snap(box(203, 300, 100), [box(0, 0)], { ...both, grid: false }).x).toBe(-3)
  })

  it('takes the closest line, and the nearest node of those', () => {
    const { x, guides } = snap(box(104, 300), [box(100, 0), box(103, 200), box(103, 100)], { ...both, grid: false })
    expect([x, guides[0]!.from]).toEqual([-1, 200])
  })

  it('leaves alone what is too far away', () => {
    expect(snap(box(107, 307), [box(100, 0)], { ...both, grid: false })).toEqual({ x: 0, y: 0, guides: [] })
  })

  it('moves several as one box', () => {
    expect(around([box(10, 50), box(-20, 80, 100, 100)])).toEqual({ x: -20, y: 50, width: 230, height: 130 })
  })
})
