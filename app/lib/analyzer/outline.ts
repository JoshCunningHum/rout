import { COMPARISONS, LEVELS } from '~/lib/formula/parse'
import { definitionOf, nodeOutputs, nodeTitle, type SummaryContext } from '~/lib/nodes/registry'
import { literalText } from '~/lib/nodes/variables'
import { conditionLabel, draft, emptyCondition } from '~/lib/nodes/values'
import type { CanvasNode, Condition, NodeKind, Value } from '~/types/space'
import type { Link, Program, Shared, Step } from './program'
import { isSpread, mapInside } from './values'

// A program to read: numbered lines for each trigger and function. See docs/design/pipeline.md, Reading it.

export interface OutlineWay {
  // Empty for a step that only goes on somewhere else.
  label: string
  // Whether the label is a condition, and not a name.
  isFormula: boolean
  // Such as `5` or `end`.
  to: string
}

export interface OutlineLine {
  id: string
  number: number
  nodeId: string
  icon: string
  title: string
  text: string
  // Whether the text has formulas in it. Keys, windows and code only look like them.
  isFormula: boolean
  ways: OutlineWay[]
}

export interface OutlineBlock {
  id: string
  nodeId: string
  icon: string
  title: string
  text: string
  // Whether the text has formulas in it. Keys, windows and code only look like them.
  isFormula: boolean
  // What has to hold for a trigger. Empty when it always works.
  condition: string
  // Where it goes on, when that isn't its own first line.
  ways: OutlineWay[]
  lines: OutlineLine[]
}

// Formulas

type NameOf = (id: string) => string | undefined

const BINDS_ALL = LEVELS.length + 1

// As it would be typed. Shared values are written out.
export function writtenValue(value: Value, nameOf: NameOf, shared: readonly Shared[] = []): string {
  const resolve = (inner: Value) => inner.kind === 'variable' ? shared.find(({ id }) => id === inner.variableId)?.value ?? inner : inner

  // How tightly it holds together, as in lib/formula/parse.ts.
  function levelOf(inner: Value): number {
    if (inner.kind === 'literal') return typeof inner.value === 'number' && inner.value < 0 ? LEVELS.length : BINDS_ALL
    if (inner.kind !== 'operation' || inner.operator === '[]') return BINDS_ALL
    return inner.operands.length === 1 ? LEVELS.length : LEVELS.findIndex(operators => operators.includes(inner.operator))
  }

  function write(source: Value, least = 0): string {
    const inner = resolve(source)
    const text = writeOpen(inner)
    return levelOf(inner) < least ? `(${text})` : text
  }

  function writeOpen(inner: Value): string {
    switch (inner.kind) {
      case 'literal': return literalText(inner.value, inner.type)
      case 'variable': return `$${nameOf(inner.variableId) ?? '?'}`
      case 'call': {
        const args = inner.args.map(arg => write(arg)).join(', ')
        if (isSpread(inner)) return `...${args}`
        if (inner.function === 'pair') return `${write(inner.args[0]!)}: ${write(inner.args[1]!)}`
        if (inner.function === 'list' || inner.function === 'dictionary') return `{${args}}`
        const isNumbers = inner.args.some(isSpread) || (inner.function === 'position' && inner.args.length === 2) || (inner.function === 'region' && inner.args.length === 4)
        return isNumbers ? `[${args}]` : `${inner.function}(${args})`
      }
      case 'operation': {
        const { operator, operands: [left, right] } = inner
        if (operator === '[]' && right?.kind === 'literal' && right.type === 'text' && /^[a-z_]\w*$/i.test(String(right.value))) {
          return `${write(left!, BINDS_ALL)}.${right.value}`
        }
        if (operator === '[]') return `${write(left!, BINDS_ALL)}[${write(right!)}]`
        const level = levelOf(inner)
        if (!right) return `${operator}${write(left!, level)}`
        return `${write(left!, level === COMPARISONS ? level + 1 : level)} ${operator} ${write(right, level + 1)}`
      }
      default: return ''
    }
  }
  return write(value)
}

export function writtenCondition(condition: Condition, nameOf: NameOf, shared: readonly Shared[] = []): string {
  switch (condition.kind) {
    case 'formula': return writtenValue(condition.value, nameOf, shared)
    case 'activeWindow': return conditionLabel(condition)
    case 'onScreen': return condition.label
    case 'compare': {
      const [left, right] = [condition.left, condition.right].map(value => writtenValue(value, nameOf, shared))
      return `${left} ${condition.operator} ${right}${condition.matchCase ? ' (match case)' : ''}`
    }
    case 'group': {
      const parts = condition.conditions.map((inner) => {
        const text = writtenCondition(inner, nameOf, shared)
        const isLoose = (inner.kind === 'group' && inner.match !== 'none')
          || (inner.kind === 'formula' && inner.value.kind === 'operation' && ['&&', '||'].includes(inner.value.operator))
        return isLoose && condition.conditions.length > 1 ? `(${text})` : text
      })
      if (condition.match === 'none') return `!(${parts.join(' || ')})`
      return parts.join(condition.match === 'all' ? ' && ' : ' || ')
    }
  }
}

// With its formulas as text again, which is what the summaries of the registry read.
function asTyped<Source>(source: Source, nameOf: NameOf): Source {
  if (typeof source !== 'object' || source === null) return source
  const kind = 'kind' in source ? source.kind : undefined
  if (['literal', 'variable', 'operation'].includes(String(kind)) || (kind === 'call' && 'args' in source)) {
    return draft(writtenValue(source as unknown as Value, nameOf)) as Source
  }
  if (['formula', 'activeWindow', 'compare', 'onScreen'].includes(String(kind)) || (kind === 'group' && 'conditions' in source)) {
    return emptyCondition(writtenCondition(source as unknown as Condition, nameOf)) as Source
  }
  return mapInside(source, inner => asTyped(inner, nameOf))
}

// Lines

const NO_FORMULAS: NodeKind[] = ['triggerKey', 'pressKeys', 'focusWindow', 'focusScreen', 'killProcess', 'script']

type About = Pick<OutlineLine, 'icon' | 'title' | 'text' | 'isFormula'>

// The number is the place in the whole program, so any line can point to any other.
export function outlineOf(program: Program, nodes: ReadonlyMap<string, CanvasNode>, context: SummaryContext): OutlineBlock[] {
  const nameOf: NameOf = context.variableName
  const steps = new Map(program.steps.map(step => [step.id, step]))
  const called = new Set(program.functions.map(({ id }) => id))
  const numbers = new Map<string, number>()

  // The steps of a function are in its own block.
  const functionOf = ({ functionId }: Step) => functionId && called.has(functionId) ? functionId : undefined

  // Straight on first, so what follows is on the next line.
  function walk(starts: Link[], belongs: (step: Step) => boolean): Step[] {
    const found = new Set<Step>()
    const waiting = starts.toReversed()
    while (waiting.length) {
      const link = waiting.pop()
      const step = link && 'step' in link ? steps.get(link.step) : undefined
      if (!step || found.has(step) || !belongs(step)) continue
      found.add(step)
      waiting.push(...outputsOf(step).map(id => step.next[id]).reverse())
    }
    return [...found]
  }

  function collect(starts: Link[], belongs: (step: Step) => boolean): Step[] {
    const found = walk(starts, step => !numbers.has(step.id) && belongs(step))
    found.forEach(({ id }) => numbers.set(id, numbers.size + 1))
    return found
  }

  function outputsOf({ action, next }: Step): string[] {
    const known = action.kind === 'if' ? [...action.branches.map(({ id }) => id), 'else'] : Object.keys(next)
    return known.toSorted((a, b) => Number(a === 'done' || a === 'failed' || a === 'notFound') - Number(b === 'done' || b === 'failed' || b === 'notFound'))
  }

  const pointName = (functionId: string | undefined, id: string) =>
    context.functionOf(functionId ?? '')?.points.find(point => point.id === id)?.label || 'an output'

  function placeOf(link: Link, functionId?: string): string {
    if (!link) return 'end'
    return 'exit' in link ? `leave by ${pointName(functionId, link.exit)}` : String(numbers.get(link.step) ?? 'end')
  }

  // Nothing when it goes on at the next line.
  function straight(link: Link, number: number, functionId?: string): OutlineWay[] {
    const to = placeOf(link, functionId)
    return to === String(number) ? [] : [{ label: '', isFormula: false, to }]
  }

  function waysOf(step: Step, node: CanvasNode | undefined, number: number): OutlineWay[] {
    const { action, next, functionId } = step
    const way = (label: string, id: string, isFormula = false): OutlineWay => ({ label, isFormula, to: placeOf(next[id], functionId) })
    if (action.kind === 'if') {
      // A branch can have a name of its own, which says more than the condition.
      const rows: { id: string, label?: string }[] = node?.kind === 'if' ? node.branches : node?.kind === 'switch' ? node.cases : []
      return [
        ...action.branches.map(({ id, condition }) => {
          const name = rows.find(row => row.id === id)?.label
          return way(name || writtenCondition(condition, nameOf, action.shared), id, !name)
        }),
        way('else', 'else')
      ]
    }
    if (action.kind === 'end') return []
    if (action.kind === 'loop' || action.kind.startsWith('detect') || action.kind === 'triggerScreen') return nodeOutputs(action as CanvasNode, context).map(({ id, label }) => way(label, id))
    if (action.kind === 'call') {
      const ids = Object.keys(next)
      return ids.length > 1 ? ids.map(id => way(pointName(action.functionId, id), id)) : straight(next[ids[0] ?? ''], number + 1, functionId)
    }
    return [...straight(next.out, number + 1, functionId), ...(next.failed ? [way('Failed', 'failed')] : [])]
  }

  function describe(node: CanvasNode): About {
    const typed = asTyped(node, nameOf)
    return { icon: definitionOf(node.kind).icon, title: nodeTitle(typed, context), text: definitionOf(node.kind).summary(typed, context), isFormula: !NO_FORMULAS.includes(node.kind) }
  }

  function aboutStep({ action, nodeIds }: Step): About {
    const node = nodes.get(nodeIds[0]!)
    if (action.kind === 'if' || action.kind === 'call') {
      const kind = node?.kind ?? (action.kind === 'if' ? 'if' : 'functionCall')
      const inputs = action.kind === 'call' ? program.functions.find(({ id }) => id === action.functionId)?.entries : undefined
      const entry = action.kind === 'call' && Object.keys(inputs ?? {}).length > 1 ? `by ${pointName(action.functionId, action.entry)}` : ''
      const values = action.kind === 'call' ? Object.entries(action.values ?? {}).map(([id, value]) => `$${nameOf(id)}: ${writtenValue(value, nameOf)}`) : []
      return {
        icon: definitionOf(kind).icon,
        title: node ? nodeTitle(node, context) : definitionOf(kind).label,
        text: [entry, ...values].filter(Boolean).join(', '),
        isFormula: values.length > 0
      }
    }
    if (action.kind === 'seen') {
      const saved = [action.savePositionTo, action.saveTextTo].flatMap(id => id ? [`$${nameOf(id) ?? '?'}`] : [])
      return { icon: definitionOf(node!.kind).icon, title: nodeTitle(node!, context), text: `saves ${saved.join(' and ')}`, isFormula: false }
    }
    const about = describe(action)
    if (!action.kind.startsWith('trigger') || !('waitTimeoutMS' in action)) return about
    const limit = action.waitTimeoutMS
    return { ...about, text: `${about.text}${limit > 0 ? `, up to ${limit} ms` : limit === 0 ? ', if held already' : ''}` }
  }

  // What several triggers get to has a block of its own, or it would look like only the first one does.
  const users = new Map<Step, number[]>()
  program.entries.forEach(({ first }, index) =>
    walk([first], step => !functionOf(step)).forEach(step => users.set(step, [...users.get(step) ?? [], index])))
  const triggers = program.entries.map(entry => ({ entry, steps: collect([entry.first], step => users.get(step)?.length === 1) }))
  const shared = [...Map.groupBy([...users.keys()].filter(step => users.get(step)!.length > 1), step => users.get(step)!.join())]
    .map(([key, group]) => ({
      key,
      names: users.get(group[0]!)!.map((index) => {
        const { trigger } = program.entries[index]!
        return trigger.label || describe(trigger).text
      }),
      steps: collect(group.map(({ id }) => ({ step: id })), step => users.get(step)?.join() === key)
    }))
  // A trigger inside of a function can start in the middle of it.
  const functions = program.functions.map(item => ({
    item,
    steps: collect([...Object.values(item.entries), ...program.steps.filter(({ functionId }) => functionId === item.id).map(({ id }) => ({ step: id }))], step => functionOf(step) === item.id)
  }))

  const linesOf = (found: Step[]) => found.map((step): OutlineLine => {
    const number = numbers.get(step.id)!
    const nodeId = step.nodeIds[0]!
    return { id: step.id, number, nodeId, ...aboutStep(step), ways: waysOf(step, nodes.get(nodeId), number) }
  })

  return [
    ...triggers.map(({ entry: { nodeIds, trigger, guard, first }, steps }): OutlineBlock => ({
      id: nodeIds[0]!,
      nodeId: nodeIds[0]!,
      ...describe(trigger),
      condition: guard ? writtenCondition(guard.condition, nameOf, guard.shared) : '',
      ways: steps.length ? [] : [{ label: '', isFormula: false, to: placeOf(first, nodes.get(nodeIds[0]!)?.parentId) }],
      lines: linesOf(steps)
    })),
    ...shared.map(({ key, names, steps }): OutlineBlock => ({
      id: `shared ${key}`,
      nodeId: steps[0]!.nodeIds[0]!,
      icon: 'i-lucide-merge',
      title: 'Shared by',
      text: names.join(', '),
      isFormula: false,
      condition: '',
      ways: [],
      lines: linesOf(steps)
    })),
    ...functions.map(({ item: { id, name, entries }, steps }): OutlineBlock => {
      const starts = Object.entries(entries).map(([entry, link]) => ({ label: pointName(id, entry), isFormula: false, to: placeOf(link, id) }))
      return {
        id,
        nodeId: id,
        icon: definitionOf('function').icon,
        title: name,
        text: '',
        isFormula: false,
        condition: '',
        ways: starts.length > 1 || !steps.length ? starts : [],
        lines: linesOf(steps)
      }
    })
  ]
}
