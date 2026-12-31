import { describe, expect, it } from 'vitest'
import type { Box } from '~/lib/editor/stacks'
import { wirePath, wirePoints } from '~/lib/editor/wires'

const box = (x: number, y: number, height = 100): Box => ({ x, y, width: 200, height })
const from = ({ x, y, width }: Box, top = 20) => ({ sourceX: x + width, sourceY: y + top })
const to = ({ x, y }: Box, top = 20) => ({ targetX: x, targetY: y + top })
const text = (a: Box, b: Box, others: Box[] = []) => wirePoints({ ...from(a), ...to(b) }, [a, b, ...others]).map(({ x, y }) => `${x},${y}`).join(' ')

// How many parts of a wire run through the inside of a box.
function crossings(a: Box, b: Box, others: Box[]): number {
  const points = wirePoints({ ...from(a), ...to(b) }, [a, b, ...others])
  return [a, b, ...others].filter(({ x, y, width, height }) => points.slice(1).some((point, index) => {
    const last = points[index]!
    return Math.max(last.x, point.x) > x && Math.min(last.x, point.x) < x + width && Math.max(last.y, point.y) > y && Math.min(last.y, point.y) < y + height
  })).length
}

describe('wires', () => {
  it('is straight on the same height', () => expect(text(box(0, 0), box(300, 0))).toBe('200,20 300,20'))
  it('turns halfway', () => expect(text(box(0, 0), box(300, 80))).toBe('200,20 250,20 250,100 300,100'))
  it('turns somewhere else when a node is in the way', () => {
    expect(text(box(0, 0), box(700, 300), [box(350, 100)])).toBe('200,20 336,20 336,320 700,320')
  })
  it('goes around a node on the same height', () => {
    expect(text(box(0, 0), box(700, 0), [box(350, 0)])).toBe('200,20 220,20 220,-14 680,-14 680,20 700,20')
  })
  it('passes between nodes on the way back', () => {
    expect(text(box(300, 0), box(0, 200))).toBe('500,20 520,20 520,114 -20,114 -20,220 0,220')
  })
  it('goes around a node wired to itself', () => expect(text(box(0, 0), box(0, 0))).toBe('200,20 220,20 220,-14 -20,-14 -20,20 0,20'))
  it('is there without any nodes, as while it follows the mouse', () => {
    expect(wirePoints({ sourceX: 0, sourceY: 0, targetX: -100, targetY: 50 }, [])).toHaveLength(6)
    expect(wirePoints({ sourceX: 5, sourceY: 5, targetX: 5, targetY: 5 }, []).length).toBeGreaterThan(0)
  })

  it('crosses no node of a grid', () => {
    const cells = Array.from({ length: 20 }, (_, index) => box(index % 5 * 280, Math.floor(index / 5) * 160 + index % 3 * 10))
    for (const a of cells) {
      for (const b of cells) expect(crossings(a, b, cells.filter(cell => cell !== a && cell !== b)), `${a.x},${a.y} to ${b.x},${b.y}`).toBe(0)
    }
  })

  it('has round corners, and smaller ones without the room', () => {
    expect(wirePath({ ...from(box(0, 0)), ...to(box(300, 80)) }, [])).toBe('M200 20L240 20Q250 20 250 30L250 90Q250 100 260 100L300 100')
    expect(wirePath({ ...from(box(0, 0)), ...to(box(300, 4)) }, [])).toBe('M200 20L248 20Q250 20 250 22L250 22Q250 24 252 24L300 24')
  })
})
