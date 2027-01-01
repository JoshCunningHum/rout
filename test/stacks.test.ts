import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { findSeam, stackOf, type Seam } from '~/lib/editor/stacks'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeKind } from '~/types/space'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

// Names stand for nodes: `add('a')` makes one, and wires read as 'a>b', or 'a=b' when stacked.
function setup() {
  const editor = useSpaceEditor(emptyGraph(), { save: async () => {} })
  const ids: Record<string, string> = {}
  const nameOf = (id: string) => Object.keys(ids).find(name => ids[name] === id)!
  let x = 0

  return {
    editor,
    ids,
    add(names: string, kind: NodeKind = 'click') {
      for (const name of names) ids[name] = editor.add(kind, { x: x += 300, y: 100 })
    },
    wire(...pairs: string[]) {
      for (const [from, , to] of pairs) {
        const source = editor.nodes.get(ids[from!]!)!
        const sourceHandle = source.kind === 'if' ? 'else' : 'out'
        editor.connect({ source: source.id, sourceHandle, target: ids[to!]!, targetHandle: 'in' })
      }
    },
    drop: (name: string, { upper, lower }: Seam) =>
      editor.stack(ids[name]!, { upper: upper && ids[upper], lower: lower && ids[lower] }),
    breakAbove: (name: string) => editor.breakStack(editor.links.above.get(ids[name]!)!.id),
    wires: () => [...editor.edges.values()].map(({ source, target, stacked }) => `${nameOf(source)}${stacked ? '=' : '>'}${nameOf(target)}`).sort(),
    stack: (name: string) => stackOf(ids[name]!, editor.links).map(nameOf).join(''),
    at: (name: string) => editor.positions.get(ids[name]!)!
  }
}

describe('wires when dropping on top', () => {
  it('takes over the wires into the target, which replace its own', () => {
    const { add, wire, drop, wires } = setup()
    add('abcdxy')
    wire('a>x', 'b>x', 'c>y', 'y>d')
    drop('y', { lower: 'x' })
    expect(wires()).toEqual(['a>y', 'b>y', 'y=x'])
  })

  it('keeps its own input when the target has none', () => {
    const { add, wire, drop, wires } = setup()
    add('cdxyz')
    wire('c>y', 'y>d', 'x>z')
    drop('y', { lower: 'x' })
    expect(wires()).toEqual(['c>y', 'x>z', 'y=x'])
  })

  it('gives them to a trigger too, which has an input for guards', () => {
    const { add, wire, drop, wires } = setup()
    add('ax')
    add('t', 'triggerKey')
    wire('a>x')
    drop('t', { lower: 'x' })
    expect(wires()).toEqual(['a>t', 't=x'])
  })
})

describe('wires when dropping at the bottom', () => {
  it('takes over the output of the target, which replaces its own', () => {
    const { add, wire, drop, wires } = setup()
    add('acdxy')
    wire('x>a', 'c>y', 'y>d')
    drop('y', { upper: 'x' })
    expect(wires()).toEqual(['x=y', 'y>a'])
  })

  it('keeps its own output when the target has none', () => {
    const { add, wire, drop, wires } = setup()
    add('acdxy')
    wire('a>x', 'c>y', 'y>d')
    drop('y', { upper: 'x' })
    expect(wires()).toEqual(['a>x', 'x=y', 'y>d'])
  })

  it('removes the output of the target for an End', () => {
    const { add, wire, drop, wires } = setup()
    add('ax')
    add('e', 'end')
    wire('x>a')
    drop('e', { upper: 'x' })
    expect(wires()).toEqual(['x=e'])
  })
})

describe('dropping in between', () => {
  it('removes all of its own wires, and keeps those of the stack', () => {
    const { add, wire, drop, wires, stack } = setup()
    add('abcdxyz')
    drop('z', { upper: 'x' })
    wire('a>x', 'z>b', 'c>y', 'y>d')
    drop('y', { upper: 'x', lower: 'z' })
    expect(wires()).toEqual(['a>x', 'x=y', 'y=z', 'z>b'])
    expect(stack('z')).toBe('xyz')
  })

  it('takes a whole stack as one piece', () => {
    const { add, drop, stack } = setup()
    add('abxy')
    drop('b', { upper: 'a' })
    drop('y', { upper: 'x' })
    drop('y', { upper: 'a', lower: 'b' })
    expect(stack('a')).toBe('axyb')
  })
})

describe('whole stacks and existing wires', () => {
  it('uses the first input and the last output of a dropped stack', () => {
    const { add, wire, drop, wires } = setup()
    add('abxyz')
    drop('z', { upper: 'y' })
    wire('a>x', 'z>b')
    drop('z', { lower: 'x' })
    expect(wires()).toEqual(['a>y', 'y=z', 'z=x'])
  })

  it('turns a wire between the two into the stacked one', () => {
    const { add, wire, drop, wires, editor } = setup()
    add('xy')
    wire('x>y')
    const [wired] = editor.edges.keys()
    drop('y', { upper: 'x' })
    expect(wires()).toEqual(['x=y'])
    expect([...editor.edges.keys()]).toEqual([wired])
  })
})

describe('what can be stacked', () => {
  it('allows triggers first, and Go to and End last', () => {
    const { add, drop, wires } = setup()
    add('xy')
    add('t', 'triggerMouse')
    add('g', 'goTo')
    drop('y', { upper: 'x' })
    drop('t', { upper: 'y' })
    drop('t', { upper: 'x', lower: 'y' })
    drop('g', { lower: 'x' })
    drop('g', { upper: 'x', lower: 'y' })
    expect(wires()).toEqual(['x=y'])
    drop('t', { lower: 'x' })
    drop('g', { upper: 'y' })
    expect(wires()).toEqual(['t=x', 'x=y', 'y=g'])
  })

  it('never stacks a comment', () => {
    const { add, drop, wires } = setup()
    add('x')
    add('n', 'comment')
    drop('n', { upper: 'x' })
    drop('x', { lower: 'n' })
    expect(wires()).toEqual([])
  })

  it('only has a Loop first, since its body comes back to its input', () => {
    const { add, drop, wires } = setup()
    add('xy')
    add('n', 'loop')
    drop('n', { upper: 'x' })
    drop('x', { lower: 'n' })
    drop('y', { upper: 'x' })
    drop('n', { upper: 'x', lower: 'y' })
    expect(wires()).toEqual(['x=y'])
    drop('n', { lower: 'x' })
    expect(wires()).toEqual(['n=x', 'x=y'])
  })

  it('never drops a stack on itself', () => {
    const { add, drop, wires } = setup()
    add('xy')
    drop('y', { upper: 'x' })
    drop('x', { upper: 'y' })
    drop('x', { upper: 'x', lower: 'y' })
    expect(wires()).toEqual(['x=y'])
  })

  it('has no points to wire inside a stack', () => {
    const { add, wire, drop, wires } = setup()
    add('axy')
    drop('y', { upper: 'x' })
    wire('a>y', 'x>a')
    expect(wires()).toEqual(['x=y'])
  })
})

describe('several points on one side', () => {
  const FOUND = { found: 'f', notFound: 'n' } as Record<string, string>
  function image() {
    const all = setup()
    all.add('abxy')
    all.add('i', 'detectImage')
    const points = () => [...all.editor.edges.values()].map(({ source, sourceHandle, target, stacked }) =>
      `${nameOf(source)}${FOUND[sourceHandle] ? `.${FOUND[sourceHandle]}` : ''}${stacked ? '=' : '>'}${nameOf(target)}`).sort()
    const nameOf = (id: string) => Object.keys(all.ids).find(name => all.ids[name] === id)!
    const wireOut = (output: string, to: string) => all.editor.connect({ source: all.ids.i!, sourceHandle: output, target: all.ids[to]!, targetHandle: 'in' })
    const move = (from: string, sourceHandle: string, target: string) =>
      all.editor.connect({ source: all.ids[from]!, sourceHandle, target: all.ids[target]!, targetHandle: 'in' }, [...all.editor.edges.values()].find(edge => edge.stacked)!.id)
    return { ...all, points, wireOut, move }
  }

  it('joins at the first output, and leaves the wires of the others', () => {
    const { drop, points, wireOut } = image()
    wireOut('found', 'a')
    wireOut('notFound', 'b')
    drop('x', { upper: 'i' })
    expect(points()).toEqual(['i.f=x', 'i.n>b', 'x>a'])
  })

  it('takes over the first output only at the bottom of a stack', () => {
    const { drop, points, wireOut, wire } = image()
    wireOut('notFound', 'b')
    wire('x>a')
    drop('i', { upper: 'x' })
    expect(points()).toEqual(['i.f>a', 'i.n>b', 'x=i'])
  })

  it('changes places with the wire on the other output, in one step', () => {
    const { drop, points, wireOut, move, editor, stack } = image()
    wireOut('notFound', 'b')
    drop('x', { upper: 'i' })
    move('i', 'notFound', 'x')
    expect(points()).toEqual(['i.f>b', 'i.n=x'])
    expect(stack('i')).toBe('ix')
    editor.undo()
    expect(points()).toEqual(['i.f=x', 'i.n>b'])
  })

  it('keeps the chosen output when something is dropped in between', () => {
    const { drop, points, move } = image()
    drop('x', { upper: 'i' })
    move('i', 'notFound', 'x')
    drop('y', { upper: 'i', lower: 'x' })
    expect(points()).toEqual(['i.n=y', 'y=x'])
  })

  it('splits the stack when the line goes to another node', () => {
    const { drop, points, move, at } = image()
    drop('x', { upper: 'i' })
    const place = at('x')
    move('a', 'out', 'x')
    expect(points()).toEqual(['a>x'])
    expect(at('x')).toEqual(place)
  })

  it('still takes wires on the other outputs, and never on a hidden input', () => {
    const { drop, points, wireOut, wire, ids } = image()
    drop('i', { upper: 'a' })
    drop('x', { upper: 'i' })
    wireOut('notFound', 'b')
    wire('y>i', 'y>x')
    expect(points()).toEqual(['a=i', 'i.f=x', 'i.n>b'])
    expect(ids.i).toBeDefined()
  })

  it('splits when its branch is deleted, and both parts stay in place', () => {
    const { add, editor, ids, drop, stack, at } = setup()
    add('x')
    add('i', 'if')
    editor.update(ids.i!, 'Edit', node => node.kind === 'if' ? { ...node, branches: [{ ...node.branches[0]!, id: 'one' }, { ...node.branches[0]!, id: 'two' }] } : node)
    drop('x', { upper: 'i' })
    const place = at('x')
    editor.update(ids.i!, 'Edit', node => node.kind === 'if' ? { ...node, branches: node.branches.slice(1) } : node)
    expect(stack('i')).toBe('i')
    expect(at('x')).toEqual(place)
    editor.undo()
    expect(stack('i')).toBe('ix')
  })
})

describe('positions', () => {
  it('draws the others below the first, and leaves the target in place', () => {
    const { add, drop, at } = setup()
    add('xyz')
    const { x } = at('x')
    drop('y', { upper: 'x' })
    drop('z', { lower: 'x' })
    // A Click has a summary, so it's 70 high.
    expect([at('z'), at('x'), at('y')]).toEqual([{ x, y: 30 }, { x, y: 100 }, { x, y: 170 }])
  })

  it('closes up when a summary disappears', () => {
    const { add, drop, at, editor, ids } = setup()
    add('x', 'log')
    add('y')
    editor.update(ids.x!, 'Edit', node => node.kind === 'log' ? { ...node, message: { kind: 'draft', text: 'hi' } } : node)
    drop('y', { upper: 'x' })
    expect(at('y').y).toBe(170)
    editor.update(ids.x!, 'Edit', node => node.kind === 'log' ? { ...node, message: { kind: 'draft', text: '' } } : node)
    expect(at('y').y).toBe(140)
  })

  it('moves the whole stack once, whichever nodes are moved', () => {
    const { add, drop, at, editor, ids } = setup()
    add('xy')
    drop('y', { upper: 'x' })
    const before = at('x')
    editor.nudge([ids.x!, ids.y!], { x: 10, y: 0 })
    editor.nudge([ids.y!], { x: 0, y: 10 })
    expect(at('x')).toEqual({ x: before.x + 10, y: before.y + 10 })
    expect(at('y')).toEqual({ x: before.x + 10, y: before.y + 80 })
  })
})

describe('taking apart', () => {
  function three() {
    const all = setup()
    all.add('xyz')
    all.drop('y', { upper: 'x' })
    all.drop('z', { upper: 'y' })
    return all
  }

  it('breaks at one place, and moves the lower part down a little', () => {
    const { breakAbove, stack, at } = three()
    breakAbove('y')
    expect([stack('x'), stack('y')]).toEqual(['x', 'yz'])
    expect([at('y').y, at('z').y]).toEqual([190, 260])
  })

  it('splits in two when the middle is deleted, and both stay in place', () => {
    const { editor, ids, wires, at } = three()
    editor.remove([ids.y!])
    expect(wires()).toEqual([])
    expect([at('x').y, at('z').y]).toEqual([100, 240])
  })

  it('keeps the rest in place when the first or last is deleted', () => {
    const { editor, ids, stack, at } = three()
    editor.remove([ids.x!])
    expect([stack('y'), at('y').y, at('z').y]).toEqual(['yz', 170, 240])
    editor.remove([ids.z!])
    expect(at('y').y).toBe(170)
  })
})

describe('undo and copies', () => {
  it('undoes a drop or a break in one step', () => {
    const { add, wire, drop, breakAbove, wires, at, editor } = setup()
    add('abxy')
    wire('a>x', 'y>b')
    const before = [wires(), at('x'), at('y')]
    drop('y', { lower: 'x' })
    const stacked = [wires(), at('x'), at('y')]
    breakAbove('x')
    editor.undo()
    expect([wires(), at('x'), at('y')]).toEqual(stacked)
    editor.undo()
    expect([wires(), at('x'), at('y')]).toEqual(before)
    editor.redo()
    expect([wires(), at('x'), at('y')]).toEqual(stacked)
  })

  it('duplicates part of a stack where it is drawn', () => {
    const { add, drop, at, editor, ids } = setup()
    add('xyz')
    drop('y', { upper: 'x' })
    drop('z', { upper: 'y' })
    const copies = editor.duplicate([ids.y!, ids.z!], { x: 500, y: 0 })
    expect(stackOf(copies[0]!, editor.links)).toEqual(copies)
    expect(copies.map(id => editor.positions.get(id)!.y)).toEqual([at('y').y, at('z').y])
  })
})

describe('finding the place', () => {
  const stacks = [[{ id: 'a', x: 0, y: 0, width: 200, height: 70 }, { id: 'b', x: 0, y: 70, width: 200, height: 70 }]]
  // Held 10 px below its top.
  const at = (x: number, y: number, allowed: (seam: Seam) => boolean = () => true, height = 70) =>
    findSeam({ x, y, width: 200, height }, y + 10, stacks, allowed)

  it('uses the place nearest to the mouse', () => {
    expect(at(20, -40)).toEqual({ lower: 'a' })
    expect(at(20, 50)).toEqual({ upper: 'a', lower: 'b' })
    expect(at(20, 100)).toEqual({ upper: 'b' })
  })

  it('finds the same place for a tall stack as for one node', () => {
    for (const y of [-40, 0, 20, 50, 80, 100, 120]) expect(at(0, y, undefined, 500)).toEqual(at(0, y))
  })

  it('waits until it\'s over the stack, not just close', () => {
    expect(at(0, -72)).toBeNull()
    expect(at(0, -65)).toBeNull()
    expect(at(0, 142)).toBeNull()
    expect(at(0, -58)).toEqual({ lower: 'a' })
  })

  it('finds nothing far away, or where it can\'t go', () => {
    expect(at(150, 60)).toBeNull()
    expect(at(0, 300)).toBeNull()
    expect(at(0, 60, () => false)).toBeNull()
  })
})
