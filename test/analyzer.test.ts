import { describe, expect, it } from 'vitest'
import { analyze } from '~/lib/analyzer/analyze'
import { renameInFormula, toValue } from '~/lib/analyzer/values'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { bareKey, normalKey, splitKeys } from '~/lib/keys'
import { createNode } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { emptyGraph } from '~/lib/spaces/store'
import type { CanvasNode, Condition, GraphEdge, NodeKind, SpaceGraph, Variable, WindowMatch } from '~/types/space'

const variables: Variable[] = [
  { id: 'v1', name: 'health', type: 'number', initial: 100 },
  { id: 'v2', name: 'name', type: 'text', initial: '' },
  { id: 'v3', name: 'spot', type: 'position', initial: { x: 0, y: 0, origin: { kind: 'desktop' } } }
]

// Filled in, so a test only shows the problem it is about.
const FILLED: Partial<Record<NodeKind, object>> = {
  triggerKey: { keys: '<F5>' },
  wait: { ms: draft('100') },
  log: { message: draft('\'hi\'') },
  if: { branches: [{ id: 'a', condition: emptyCondition('$health < 30') }] },
  pressKeys: { keys: 'w' },
  runCommand: { command: draft('\'dir\'') },
  detectImage: { images: [{ id: 'found', screenshotId: 's', target: { left: 0, top: 0, right: 9, bottom: 9 }, tolerance: draft('10') }], region: draft('region(0, 0, 9, 9)') },
  function: { points: [{ id: 'in', label: 'in', direction: 'in', offset: 50 }, { id: 'out', label: 'out', direction: 'out', offset: 50 }] }
}

type Spec = [id: string, kind: NodeKind, change?: object]

// `a > b` is a wire. `a.found > b.point` names the points.
function space(specs: Spec[], wires: string[] = [], rest: Partial<SpaceGraph> = {}): SpaceGraph {
  const nodes = specs.map(([id, kind, change], index) =>
    ({ ...createNode(kind, { x: 0, y: index }), ...FILLED[kind], ...change, id }) as CanvasNode)
  const edges = wires.map((wire): GraphEdge => {
    const [[source, sourceHandle = 'out'], [target, targetHandle = 'in']] = wire.split(' > ').map(end => end.split('.')) as [string[], string[]]
    return { id: wire, source: source!, sourceHandle, target: target!, targetHandle }
  })
  return { ...emptyGraph(), variables, nodes, edges, ...rest }
}

// The problems that matter, as `node code`.
const found = (graph: SpaceGraph) => analyze(graph).problems.filter(({ counts }) => counts).map(({ nodeId, code }) => `${nodeId ?? '-'} ${code}`)
const reached = (graph: SpaceGraph) => [...analyze(graph).reached].sort().join(' ')
const cutOff = (graph: SpaceGraph) => [...analyze(graph).cutOff].sort().join(' ')
const when = (text: string): object => ({ branches: [{ id: 'a', condition: emptyCondition(text) }] })
const inApp = (...exe: string[]): object => ({ branches: [{ id: 'a', condition: { kind: 'activeWindow', windows: exe.map(app) } }] })
const app = (text: string): WindowMatch => ({ exe: { compare: 'equals', text, matchCase: false } })
const title = (text: string): object => ({ branches: [{ id: 'a', condition: { kind: 'activeWindow', windows: [{ title: { compare: 'contains', text, matchCase: false } }] } }] })
const goTo = (nodeId: string, handleId = 'in'): object => ({ target: { nodeId, handleId } })

describe('what can be reached', () => {
  it('follows wires and Go to, and stops at what is off', () => {
    const wires = ['k > w', 'w > g', 'l > e']
    const specs = (off: object): Spec[] => [['k', 'triggerKey'], ['w', 'wait', off], ['g', 'goTo', goTo('l')], ['l', 'log'], ['e', 'end']]
    expect(reached(space(specs({}), wires))).toBe('e g k l w')
    expect(reached(space(specs({ enabled: false }), wires))).toBe('k')
    expect(cutOff(space(specs({ enabled: false }), wires))).toBe('e g l w')
    // Turning it off was a choice, so there is no warning.
    expect(found(space(specs({ enabled: false }), wires))).toEqual([])
  })

  it('doesn\'t count a Go to that nothing reaches', () => {
    expect(reached(space([['k', 'triggerKey'], ['g', 'goTo', goTo('l')], ['l', 'log']]))).toBe('k')
  })

  it('keeps a node that has another way in', () => {
    const graph = space([['k', 'triggerKey'], ['k2', 'triggerKey', { keys: 'x', enabled: false }], ['w', 'wait']], ['k > w', 'k2 > w'])
    expect(reached(graph)).toBe('k w')
  })

  it('needs a guard that is on', () => {
    const specs = (off: object): Spec[] => [['i1', 'if'], ['i2', 'if', off], ['k', 'triggerKey']]
    expect(reached(space(specs({}), ['i1.a > i2', 'i2.a > k']))).toBe('i1 i2 k')
    const cut = space(specs({ enabled: false }), ['i1.a > i2', 'i2.a > k'])
    expect(reached(cut)).toBe('')
    expect(found(cut)).toEqual([])
    // Another one still leads there.
    expect(reached(space(specs({ enabled: false }), ['i1.a > k', 'i2.a > k']))).toBe('i1 k')
  })

  it('counts guards in a circle that something leads into', () => {
    const specs: Spec[] = [['i1', 'if'], ['i2', 'if'], ['i3', 'if'], ['k', 'triggerKey']]
    expect(reached(space(specs, ['i3.a > i1', 'i1.a > i2', 'i2.a > i1', 'i2.else > k']))).toBe('i1 i2 i3 k')
    expect(reached(space(specs.filter(([id]) => id !== 'i3'), ['i1.a > i2', 'i2.a > i1', 'i2.else > k']))).toBe('')
  })

  // `f` holds `w`, and `out` is only reached through it.
  const inside: Spec[] = [['f', 'function'], ['w', 'wait', { parentId: 'f' }]]
  const body = ['f.in > w', 'w > f.out']

  it('goes on after the call that entered a function', () => {
    const graph = space([...inside, ['k', 'triggerKey'], ['c', 'functionCall', { functionId: 'f' }], ['c2', 'functionCall', { functionId: 'f' }], ['l', 'log'], ['l2', 'log']],
      [...body, 'k > c.in', 'c.out > l', 'c2.out > l2'])
    expect(reached(graph)).toBe('c f k l w')
  })

  it('runs a function in place', () => {
    expect(reached(space([...inside, ['k', 'triggerKey'], ['l', 'log']], [...body, 'k > f.in', 'f.out > l']))).toBe('f k l w')
    // Nothing leaves it.
    expect(reached(space([...inside, ['k', 'triggerKey'], ['l', 'log']], ['f.in > w', 'k > f.in', 'f.out > l']))).toBe('f k w')
  })

  it('knows which input leaves by which output', () => {
    const points = ['a', 'b'].flatMap(name => [
      { id: `${name}In`, label: name, direction: 'in', offset: 50 },
      { id: `${name}Out`, label: name, direction: 'out', offset: 50 }
    ])
    const graph = space([['f', 'function', { points }], ['wa', 'wait', { parentId: 'f' }], ['wb', 'wait', { parentId: 'f' }],
      ['k', 'triggerKey'], ['c', 'functionCall', { functionId: 'f' }], ['la', 'log'], ['lb', 'log']],
    ['f.aIn > wa', 'wa > f.aOut', 'f.bIn > wb', 'wb > f.bOut', 'k > c.aIn', 'c.aOut > la', 'c.bOut > lb'])
    expect(reached(graph)).toBe('c f k la wa')
  })

  it('ends a flow that started inside of a function and leaves it', () => {
    const graph = space([['f', 'function'], ['k', 'triggerKey', { parentId: 'f' }], ['l', 'log']], ['k > f.out', 'f.out > l'])
    expect(reached(graph)).not.toContain('l')
  })

  it('ends when a function calls itself', () => {
    const graph = space([['f', 'function'], ['c', 'functionCall', { functionId: 'f', parentId: 'f' }], ['k', 'triggerKey']], ['f.in > c.in', 'c.out > f.out', 'k > f.in'])
    expect(found(graph)).toContain('c link')
    expect(analyze(graph).program).toBeUndefined()
  })
})

describe('errors', () => {
  const one = (kind: NodeKind, change: object = {}) => found(space([['k', 'triggerKey'], ['n', kind, change]], ['k > n']))

  it('needs what a node can\'t do without', () => {
    expect(one('wait', { ms: draft(' ') })).toEqual(['n empty'])
    expect(one('setVariable')).toEqual(['n empty', 'n empty'])
    expect(one('setVariable', { variableId: 'v1', value: draft('1') })).toEqual([])
    expect(one('goTo')).toEqual(['n empty'])
    expect(one('focusScreen')).toEqual(['n empty'])
    expect(one('focusWindow')).toEqual(['n empty'])
    expect(one('openProgram')).toEqual(['n empty'])
    expect(one('pressKeys', { keys: '' })).toEqual(['n empty'])
    expect(one('deletePath')).toEqual(['n mistake'])
    // A click without a place is at the cursor.
    expect(one('click')).toEqual([])
    expect(one('detectText')).toEqual([])
  })

  it('only needs what is used', () => {
    expect(one('loop', { repeat: { kind: 'count', count: draft('3'), condition: emptyCondition() } })).toEqual([])
    expect(one('loop', { repeat: { kind: 'while', count: draft('3'), condition: emptyCondition() } })).toEqual(['n empty'])
    expect(found(space([['k', 'triggerMouse', { where: 'inside' }]]))).toEqual(['k empty'])
    expect(found(space([['k', 'triggerMouse', { where: 'anywhere' }]]))).toEqual([])
  })

  it('looks into conditions and cases', () => {
    const check = (condition: Condition) => one('if', { branches: [{ id: 'a', condition }] })
    expect(check(emptyCondition())).toEqual(['n empty'])
    expect(check({ kind: 'group', match: 'all', conditions: [] })).toEqual(['n empty'])
    expect(check({ kind: 'group', match: 'all', conditions: [emptyCondition('$health < 1'), { kind: 'group', match: 'any', conditions: [] }] })).toEqual(['n empty'])
    expect(check({ kind: 'activeWindow', windows: [{}] })).toEqual(['n empty'])
    expect(check({ kind: 'activeWindow', windows: [app('a.exe')] })).toEqual([])
    expect(one('switch', { value: draft('$health'), cases: [{ id: 'a', comparand: draft(), matchCase: false }] })).toEqual(['n empty'])
  })

  it('finds what was deleted', () => {
    expect(one('goTo', goTo('gone'))).toEqual(['n link'])
    expect(found(space([['k', 'triggerKey'], ['n', 'goTo', goTo('w', 'gone')], ['w', 'wait']], ['k > n']))).toContain('n link')
    expect(one('functionCall', { functionId: 'gone' })).toEqual(['n link'])
    expect(one('setVariable', { variableId: 'gone', value: draft('1') })).toEqual(['n mistake'])
  })

  it('checks variables and settings', () => {
    const graph = (rest: Partial<SpaceGraph>) => found(space([['k', 'triggerKey']], [], rest))
    expect(graph({ variables: [{ ...variables[0]!, name: 'a b' }] })).toEqual(['- variable'])
    expect(graph({ onlyIn: [{ title: { compare: 'regex', text: '(', matchCase: false } }] })).toEqual(['- settings'])
    expect(graph({ overrides: { clickRegion: draft('5') } })).toEqual(['- settings'])
    expect(graph({ overrides: { clickRegion: draft('[0, 0, 5, 5]') } })).toEqual([])
  })

  it('only counts where a flow gets to', () => {
    const { problems, program } = analyze(space([['k', 'triggerKey'], ['w', 'wait', { ms: draft('$gone') }]]))
    expect(problems.map(({ code, counts }) => [code, counts])).toEqual([['notReachable', true], ['mistake', false]])
    expect(program).toBeDefined()
  })
})

describe('not reachable', () => {
  it('names the start of a loose flow', () => {
    expect(found(space([['w', 'wait'], ['l', 'log'], ['c', 'comment']], ['w > l']))).toEqual(['w notReachable'])
    expect(found(space([['i', 'if']]))).toEqual(['i notReachable'])
    expect(found(space([['w', 'wait'], ['l', 'log']], ['w > l', 'l > w']))).toEqual(['w notReachable'])
    expect(found(space([['g', 'goTo', goTo('l')], ['l', 'log']]))).toEqual(['g notReachable'])
  })

  it('names the trigger when a flow only leads back into it', () => {
    const { problems } = analyze(space([['w', 'wait'], ['k', 'triggerKey'], ['g', 'goTo', goTo('k')]], ['k > w', 'w > g']))
    expect(problems).toMatchObject([{ nodeId: 'k', code: 'notReachable', message: expect.stringContaining('starts nothing') }])
  })

  it('names a function that nothing uses, and not what is in it', () => {
    expect(found(space([['f', 'function'], ['w', 'wait', { parentId: 'f' }]], ['f.in > w']))).toEqual(['f notReachable'])
    expect(found(space([['f', 'function'], ['k', 'triggerKey', { parentId: 'f' }]]))).toEqual([])
  })

  it('names what comes after the other output of a guard', () => {
    expect(found(space([['i', 'if'], ['k', 'triggerKey'], ['w', 'wait']], ['i.a > k', 'i.else > w']))).toEqual(['w notReachable'])
  })
})

describe('trigger conflicts', () => {
  const two = (a: object, b: object, wires: string[] = [], more: Spec[] = [], kind: NodeKind = 'triggerKey') =>
    found(space([...more, ['a', kind, a], ['b', kind, b]], wires))
  const clash = ['a sameInput', 'b sameInput']

  it('compares the keys', () => {
    expect(two({ keys: '<C-s>' }, { keys: '<c-S>' })).toEqual(clash)
    expect(two({ keys: 'g' }, { keys: 'G' })).toEqual([])
    expect(two({ keys: 'g' }, { keys: 'gd' })).toEqual(['a startsAnother', 'b startsAnother'])
    expect(two({ keys: 'gd' }, { keys: 'gr' })).toEqual([])
    expect(two({}, { enabled: false })).toEqual([])
  })

  it('needs both to be able to fire', () => {
    const guards = (one: object, other: object) => two({}, {}, ['i > a', 'j > b'].map(wire => wire.replace(' >', '.a >')), [['i', 'if', one], ['j', 'if', other]])
    expect(guards(inApp('a.exe'), inApp('b.exe'))).toEqual([])
    expect(guards(inApp('a.exe', 'b.exe'), inApp('B.exe'))).toEqual(clash)
    expect(guards(title('a'), title('b'))).toEqual(clash)
    expect(guards(when('$health < 3'), when('$health > 5'))).toEqual(clash)
    expect(two({}, {}, ['i.a > a'], [['i', 'if', inApp('a.exe')]])).toEqual(clash)
    expect(two({}, {}, ['i.a > a', 'i.else > b'], [['i', 'if']])).toEqual([])
    expect(two({}, {}, ['i.a > a', 'i.a > b'], [['i', 'if']])).toEqual(clash)
    // Through one of its guards, it can.
    expect(two({}, {}, ['i.a > a', 'i.else > b', 'j.a > b'], [['i', 'if'], ['j', 'if']])).toEqual(clash)
  })

  it('compares the areas of the mouse', () => {
    const mouse = (where: string, range: string) => ({ where, range: draft(range) })
    const areas = (a: object, b: object) => two(a, b, [], [], 'triggerMouse')
    expect(areas({}, {})).toEqual(clash)
    expect(areas({}, { button: 'right' })).toEqual([])
    expect(areas(mouse('inside', 'region(0, 0, 5, 5)'), mouse('inside', 'region(5, 0, 9, 9)'))).toEqual([])
    expect(areas(mouse('inside', 'region(0, 0, 5, 5)'), mouse('inside', 'region(4, 0, 9, 9)'))).toEqual(clash)
    expect(areas(mouse('inside', 'region(0, 0, 5, 5)'), mouse('inside', 'region(5, 0, 9, 9, \'main\')'))).toEqual(clash)
    expect(areas(mouse('inside', 'region(1, 1, 5, 5)'), mouse('outside', 'region(0, 0, 5, 5)'))).toEqual([])
    expect(areas(mouse('inside', 'region(1, 1, 6, 5)'), mouse('outside', 'region(0, 0, 5, 5)'))).toEqual(clash)
  })

  it('leaves out triggers in the middle of a flow, and time', () => {
    expect(found(space([['a', 'triggerKey'], ['b', 'triggerKey']], ['a > b']))).toEqual([])
    expect(two({}, {}, [], [], 'triggerTime')).toEqual([])
  })
})

describe('other warnings', () => {
  const rows = (...texts: string[]) => found(space([['k', 'triggerKey'], ['n', 'if', {
    branches: texts.map((text, index) => ({ id: String(index), condition: emptyCondition(text) }))
  }]], ['k > n']))

  it('finds branches that never match', () => {
    expect(rows('true', '$health < 3', '$health < 5')).toEqual(['n neverMatches', 'n neverMatches'])
    expect(rows('false', '$health < 3')).toEqual(['n neverMatches'])
    expect(rows('$health<3', '($health < 3)')).toEqual(['n neverMatches'])
    expect(rows('$name == \'a b\'', '$name == \'ab\'')).toEqual([])
    expect(rows('random(1, 9) < 3', 'random(1, 9) < 3')).toEqual([])
    const cases = (matchCase: boolean) => found(space([['k', 'triggerKey'], ['n', 'switch', {
      value: draft('$health'),
      cases: ['1', '1'].map((text, index) => ({ id: String(index), comparand: draft(text), matchCase }))
    }]], ['k > n']))
    expect(cases(false)).toEqual(['n neverMatches'])
    expect(cases(true)).toEqual(['n neverMatches'])
  })

  it('finds loops that never wait', () => {
    const forever = { repeat: { kind: 'forever', count: draft('1'), condition: emptyCondition() } }
    const loop = (kind: NodeKind, change: object = {}, repeat: object = forever) =>
      found(space([['k', 'triggerKey'], ['n', 'loop', repeat], ['x', kind, change]], ['k > n', 'n.body > x', 'x > n']))
    expect(loop('click')).toEqual(['n noWait'])
    expect(loop('wait')).toEqual([])
    expect(loop('wait', { ms: draft('0') })).toEqual(['n noWait'])
    expect(loop('click', {}, { repeat: { ...forever.repeat, kind: 'count' } })).toEqual([])
    // The body never gets back to it.
    expect(found(space([['k', 'triggerKey'], ['n', 'loop', forever], ['x', 'click']], ['k > n', 'n.body > x']))).toEqual([])
    // Only one of the two ways around waits.
    expect(found(space([['k', 'triggerKey'], ['n', 'loop', forever], ['i', 'if'], ['w', 'wait']], ['k > n', 'n.body > i', 'i.a > w', 'w > n', 'i.else > n']))).toEqual(['n noWait'])
    // The wait is in a function.
    expect(found(space([['k', 'triggerKey'], ['n', 'loop', forever], ['f', 'function'], ['w', 'wait', { parentId: 'f' }]],
      ['k > n', 'n.body > f.in', 'f.in > w', 'w > f.out', 'f.out > n']))).toEqual([])
  })

  it('finds a sequence that can\'t be held', () => {
    const wait = (keys: string, waitTimeoutMS: number) => found(space([['k', 'triggerKey'], ['n', 'triggerKey', { keys, waitTimeoutMS }]], ['k > n']))
    expect(wait('gd', 0)).toEqual(['n cannotHold'])
    expect(wait('<C-s>', 0)).toEqual([])
    expect(wait('gd', 500)).toEqual([])
    expect(found(space([['k', 'triggerKey', { keys: 'gd', waitTimeoutMS: 0 }]]))).toEqual([])
  })

  it('finds what stays down', () => {
    const press = (...presses: [NodeKind, object][]) => {
      const specs = presses.map(([kind, change], index): Spec => [`n${index}`, kind, change])
      return found(space([['k', 'triggerKey'], ...specs], ['k', ...specs.map(([id]) => id)].slice(0, -1).map((id, index) => `${id} > n${index}`)))
    }
    expect(press(['pressKeys', { mode: 'down' }])).toEqual(['n0 staysDown'])
    expect(press(['pressKeys', { mode: 'down' }], ['pressKeys', { mode: 'up' }])).toEqual([])
    expect(press(['pressKeys', { mode: 'down' }], ['pressKeys', { mode: 'up', keys: 's' }])).toEqual(['n0 staysDown'])
    expect(press(['click', { mode: 'down' }], ['click', { mode: 'up', button: 'right' }])).toEqual(['n0 staysDown'])
    expect(press(['click', { mode: 'down' }], ['click', { mode: 'up' }])).toEqual([])
  })

  it('warns about slow searches and commands with variables', () => {
    const one = (kind: NodeKind, change: object) => found(space([['k', 'triggerKey'], ['n', kind, change]], ['k > n']))
    expect(one('detectImage', { region: undefined })).toEqual(['n wholeScreen'])
    expect(one('detectImage', {})).toEqual([])
    expect(one('detectText', {})).toEqual([])
    const before = (change: object) => found(space([['n', 'detectText', change], ['k', 'triggerKey'], ['l', 'log']], ['n.found > k', 'k > l']))
    expect(before({})).toEqual(['n wholeScreen'])
    expect(before({ region: draft('region(0, 0, 9, 9)') })).toEqual([])
    expect(one('runCommand', { command: draft('\'del \' + $name') })).toEqual(['n variableInCommand'])
    expect(one('runCommand', { command: draft('\'echo $name\'') })).toEqual([])
  })
})

describe('the program', () => {
  it('links steps, without Go to', () => {
    const { program } = analyze(space([['k', 'triggerKey'], ['w', 'wait'], ['g', 'goTo', goTo('l')], ['l', 'log'], ['m', 'triggerMouse']], ['k > w', 'w > g', 'l > m']))
    expect(program!.entries).toMatchObject([{ nodeIds: ['k'], first: { step: 'w' } }])
    expect(program!.entries[0]!.guard).toBeUndefined()
    const steps = Object.fromEntries(program!.steps.map(step => [step.id, step]))
    expect(Object.keys(steps).sort()).toEqual(['l', 'm', 'w'])
    expect(steps.w).toMatchObject({ nodeIds: ['w'], action: { kind: 'wait', ms: { kind: 'literal', value: 100 } }, next: { out: { step: 'l' } } })
    // It waits there.
    expect(steps.l!.next).toEqual({ out: { step: 'm' } })
  })

  it('works out the value of a Switch once', () => {
    const graph = (value: string) => space([['k', 'triggerKey'], ['s', 'switch', {
      value: draft(value), cases: ['1', '2'].map(text => ({ id: text, comparand: draft(text), matchCase: false }))
    }]], ['k > s'])
    const changing = analyze(graph('random(1, 2)')).program!.steps[0]!.action
    expect(changing).toMatchObject({
      kind: 'if',
      shared: [{ id: 'value:s', value: { kind: 'call', function: 'random' } }],
      branches: [{ condition: { left: { kind: 'variable', variableId: 'value:s' }, right: { value: 1 } } }, { id: '2' }]
    })
    expect(analyze(graph('$health')).program!.steps[0]!.action).toMatchObject({ shared: [], branches: [{ condition: { left: { variableId: 'v1' } } }, {}] })
  })

  it('checks the rows above a guard\'s output too', () => {
    const guard = (output: string) => analyze(space([['i', 'if', {
      branches: ['$health < 1', '$health < 2'].map((text, index) => ({ id: `r${index}`, condition: emptyCondition(text) }))
    }], ['k', 'triggerKey']], [`i.${output} > k`])).program!.entries[0]!.guard!
    expect(guard('r0')).toMatchObject({ nodeIds: ['i'], condition: { kind: 'formula' } })
    expect(guard('r1').condition).toMatchObject({ match: 'all', conditions: [{ match: 'none', conditions: [{}] }, { kind: 'formula' }] })
    expect(guard('else').condition).toMatchObject({ match: 'none', conditions: [{}, {}] })
  })

  it('needs one of several guards, and all in a row', () => {
    const specs: Spec[] = [['i', 'if'], ['j', 'if'], ['k', 'triggerKey']]
    expect(analyze(space(specs, ['i.a > k', 'j.a > k'])).program!.entries[0]!.guard!.condition).toMatchObject({ match: 'any', conditions: [{}, {}] })
    expect(analyze(space(specs, ['i.a > j', 'j.a > k'])).program!.entries[0]!.guard!.condition).toMatchObject({ match: 'all', conditions: [{}, {}] })
  })

  it('has functions with calls into them', () => {
    const { program } = analyze(space([['f', 'function', { label: 'Heal' }], ['w', 'wait', { parentId: 'f' }], ['k', 'triggerKey'], ['c', 'functionCall', { functionId: 'f' }], ['l', 'log']],
      ['f.in > w', 'w > f.out', 'k > c.in', 'c.out > f.in', 'f.out > l']))
    expect(program!.functions).toEqual([{ id: 'f', name: 'Heal', entries: { in: { step: 'w' } } }])
    const steps = Object.fromEntries(program!.steps.map(step => [step.id, step]))
    expect(steps['c:in']).toMatchObject({ nodeIds: ['c'], action: { kind: 'call', functionId: 'f', entry: 'in' }, next: { out: { step: 'f:in' } } })
    expect(steps['f:in']!.next).toEqual({ out: { step: 'l' } })
    expect(steps.w).toMatchObject({ functionId: 'f', next: { out: { exit: 'out' } } })
  })

  it('has no formulas as text, and none that aren\'t used', () => {
    const { program } = analyze(space([['k', 'triggerKey'], ['n', 'loop', { repeat: { kind: 'forever', count: draft('$gone'), condition: emptyCondition('oops') } }], ['c', 'click', { at: draft('[4, 5]') }]],
      ['k > n', 'n.body > c'], { overrides: { clickRegion: draft('[0, 0, 5, 5]') } }))
    expect(JSON.stringify(program)).not.toContain('draft')
    expect(program!.overrides!.clickRegion).toMatchObject({ kind: 'call', function: 'region' })
    expect(program!.steps.find(({ id }) => id === 'c')!.action).toMatchObject({ at: { kind: 'call', function: 'position' } })
  })

  it('isn\'t there without a trigger or with an error', () => {
    expect(analyze(space([['w', 'wait']])).program).toBeUndefined()
    expect(analyze(space([['k', 'triggerKey', { keys: '' }]])).program).toBeUndefined()
  })
})

describe('formulas as trees', () => {
  it('keeps the order of the operators', () => {
    expect(toValue('$health < 2 * 3', variables)).toEqual({
      kind: 'operation',
      operator: '<',
      operands: [{ kind: 'variable', variableId: 'v1' }, { kind: 'operation', operator: '*', operands: [
        { kind: 'literal', type: 'number', value: 2 }, { kind: 'literal', type: 'number', value: 3 }
      ] }]
    })
  })

  it('says what a list stands for', () => {
    expect(toValue('$spot + [1, 2]', variables)).toMatchObject({ operands: [{}, { kind: 'call', function: 'position' }] })
    expect(toValue('[1, 2]', variables, 'position')).toMatchObject({ function: 'position' })
    expect(toValue('[1, 2]', variables)).toMatchObject({ function: 'position' })
    expect(toValue('{[1, 2, 3, 4]}', variables)).toMatchObject({ function: 'list', args: [{ function: 'region' }] })
  })
})

describe('renaming a variable', () => {
  it('only changes its name', () => {
    expect(renameInFormula('$old + $older + \'$old\' + old($old', 'old', 'new')).toBe('$new + $older + \'$old\' + old($new')
    expect(renameInFormula('"$old" = & $old  ', 'old', 'new')).toBe('"$old" = & $new  ')
  })

  function makeEditor() {
    const specs: Spec[] = [
      ['w', 'wait', { ms: draft('$health * 2') }], ['l', 'log', { message: draft('\'$health\'') }],
      ['i', 'if', { branches: [{ id: 'a', condition: { kind: 'group', match: 'any', conditions: [emptyCondition('$health <')] } }] }],
      ['s', 'switch', { value: draft('$health'), cases: [{ id: 'a', comparand: draft('$health'), matchCase: false }] }],
      ['c', 'comment', { text: '$health' }]
    ]
    return useSpaceEditor(space(specs, [], { overrides: { clickRegion: draft('[0, 0, $health, 5]') } }), { save: async () => {} })
  }

  it('changes every formula of the space as one step', () => {
    const editor = makeEditor()
    const before = JSON.stringify(editor.toGraph())
    const [log, comment] = [editor.nodes.get('l'), editor.nodes.get('c')]
    editor.updateVariable('v1', { name: 'hp' })
    const { nodes, overrides } = editor.toGraph()
    expect(JSON.stringify([nodes.filter(({ id }) => 'wis'.includes(id)), overrides])).not.toContain('$health')
    expect(editor.nodes.get('w')).toMatchObject({ ms: draft('$hp * 2') })
    expect(overrides!.clickRegion).toEqual(draft('[0, 0, $hp, 5]'))
    // Text and comments stay.
    expect(editor.nodes.get('l')).toBe(log)
    expect(editor.nodes.get('c')).toBe(comment)
    editor.undo()
    expect(JSON.stringify(editor.toGraph())).toBe(before)
  })

  it('leaves formulas alone for a name that is taken or can\'t be used', () => {
    for (const name of ['name', '1hp', '']) {
      const editor = makeEditor()
      editor.updateVariable('v1', { name })
      expect(editor.nodes.get('w')).toMatchObject({ ms: draft('$health * 2') })
    }
  })
})

describe('keys', () => {
  it('splits and compares them', () => {
    expect(splitKeys('g<C-s><lt>>')).toEqual(['g', '<C-s>', '<lt>', '>'])
    expect(normalKey('<C-A-x>')).toBe(normalKey('<A-C-X>'))
    expect(normalKey('<C-->')).toBe('C--')
    expect(normalKey('-')).toBe('-')
    expect(bareKey('<S-w>')).toBe(bareKey('W'))
  })
})

it('stays fast with many nodes', () => {
  const count = 1000
  const kinds: NodeKind[] = ['wait', 'click', 'log', 'if', 'pressKeys']
  const specs: Spec[] = [['k', 'triggerKey'], ['f', 'function'], ...Array.from({ length: count }, (_, index): Spec =>
    index % 20 === 0 ? [`t${index}`, 'triggerKey', { keys: `<F${index}>` }] : [`t${index}`, kinds[index % 5]!, index % 7 ? {} : { parentId: 'f' }])]
  const wires = specs.slice(2, -1).map(([id], index) => `${id}${specs[index + 2]![1] === 'if' ? '.a' : ''} > ${specs[index + 3]![0]}`)
  const graph = space(specs, wires)
  analyze(graph)
  const start = performance.now()
  analyze(graph)
  const took = performance.now() - start
  console.log(`analyze: ${took.toFixed(1)} ms`)
  expect(took).toBeLessThan(500)
})
