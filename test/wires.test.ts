import { describe, expect, it } from 'vitest'
import { freeLane, wirePath } from '~/lib/editor/wires'

const box = (x: number, y: number, height = 100) => ({ x, y, width: 200, height })
// The heights of the level parts of a path with square turns.
const points = (path: string) => [...path.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(match => [Number(match[1]), Number(match[2])] as const)

describe('free lanes', () => {
  it('stays when nothing is there', () => expect(freeLane(50, [])).toBe(50))
  it('takes the nearest side', () => {
    expect(freeLane(20, [box(0, 0)])).toBe(-14)
    expect(freeLane(80, [box(0, 0)])).toBe(114)
  })
  it('uses the room between two nodes', () => expect(freeLane(130, [box(0, 0), box(0, 160)])).toBe(130))
  it('treats nodes without room between them as one', () => {
    expect(freeLane(150, [box(0, 0), box(0, 100), box(0, 210)])).toBe(-14)
  })
})

describe('paths', () => {
  it('is a curve going forward', () => {
    expect(wirePath({ sourceX: 200, sourceY: 20, targetX: 300, targetY: 20 }, () => [])).toContain('C')
  })

  it('goes around its nodes on the way back', () => {
    const nodes = [box(0, 0), box(300, 0, 130), box(2000, 0, 900)]
    const path = wirePath({ sourceX: 500, sourceY: 100, targetX: 0, targetY: 20 }, () => nodes)
    expect(path).not.toContain('C')
    expect(points(path).some(([, y]) => y === -14)).toBe(true)
    expect(Math.max(...points(path).map(([x]) => x))).toBe(520)
    expect(Math.min(...points(path).map(([x]) => x))).toBe(-20)
  })

  it('goes around a node wired to itself', () => {
    const path = wirePath({ sourceX: 200, sourceY: 90, targetX: 0, targetY: 20 }, () => [box(0, 0)])
    expect(points(path).some(([, y]) => y === 114)).toBe(true)
  })
})
