import { tryParse, type Expression } from '~/lib/formula/parse'
import type { Branch, CanvasNode, Case, Compare, Condition, ConditionOperator, IfNode, SwitchNode, Value } from '~/types/space'
import { conditionText, draft, emptyCondition, formulaText, stripBrackets } from './values'

// Conditions as blocks of All, Any or None, and turning If and Switch into each other. See
// docs/design/conditions.md.

export type ConditionGroup = Extract<Condition, { kind: 'group' }>

export const newGroup = (match: ConditionGroup['match'], conditions: Condition[]): ConditionGroup => ({ kind: 'group', match, conditions })

// Fits in one text field.
export const isLine = (condition: Condition) => condition.kind === 'formula' || condition.kind === 'compare'

// Splitting

type Join = Extract<Expression, { kind: 'binary' }>

function joinOf(text: string): Join | undefined {
  const expression = tryParse(text)
  return expression?.kind === 'binary' && (expression.operator === '&&' || expression.operator === '||') ? expression : undefined
}

// What is behind a `!`, when that is a whole combination.
function negated(text: string): string | undefined {
  const expression = tryParse(text)
  if (expression?.kind !== 'unary' || expression.operator !== '!') return
  const inner = stripBrackets(text.slice(expression.operand.start, expression.operand.end))
  return joinOf(inner) && inner
}

// `a && (b && c)` is three parts. They are cut out of the text, so each stays as it was typed.
function partsOf(text: string, { operator, left, right }: Join): string[] {
  return [left, right].flatMap(({ start, end }) => {
    const part = stripBrackets(text.slice(start, end))
    const inner = joinOf(part)
    return inner?.operator === operator ? partsOf(part, inner) : [part]
  })
}

export function canSplit(text: string): boolean {
  const line = stripBrackets(text)
  return !!joinOf(line) || !!negated(line)
}

// A line as blocks, cut at its `&&` and `||`. One without them stays a line.
export function splitIntoBlocks(text: string): Condition {
  const line = stripBrackets(text)
  const join = joinOf(line)
  if (join) return newGroup(join.operator === '&&' ? 'all' : 'any', partsOf(line, join).map(splitIntoBlocks))
  const inner = negated(line)
  if (!inner) return emptyCondition(line)
  const innerJoin = joinOf(inner)!
  return newGroup('none', innerJoin.operator === '||' ? partsOf(inner, innerJoin).map(splitIntoBlocks) : [splitIntoBlocks(inner)])
}

// Changing blocks

// All of what is in an Any reads best, and the other way around.
export function newBlockIn(match?: ConditionGroup['match']): ConditionGroup {
  return newGroup(match === 'all' ? 'any' : 'all', [emptyCondition()])
}

// Puts another condition next to this one.
export function withAnother(condition: Condition, added: Condition): Condition {
  if (condition.kind === 'group') return { ...condition, conditions: [...condition.conditions, added] }
  const isBlank = isLine(condition) && !conditionText(condition).trim()
  // Nothing to combine it with yet.
  if (isBlank && added.kind !== 'formula') return added
  return newGroup('all', [condition, added])
}

// The condition in a block, when the block adds nothing. With None it does.
export function unwrapped(group: ConditionGroup): Condition | undefined {
  return group.conditions.length === 1 && group.match !== 'none' ? group.conditions[0] : undefined
}

// Converting

const isBlank = (condition: Condition) => condition.kind === 'formula' && !conditionText(condition).trim()

// The two sides of a condition that only checks if they are equal.
function equalityOf(condition: Condition): Pick<Compare, 'left' | 'right' | 'matchCase'> | undefined {
  if (condition.kind === 'compare') return condition.operator === '==' ? condition : undefined
  if (condition.kind !== 'formula') return
  const text = stripBrackets(formulaText(condition.value))
  const expression = tryParse(text)
  if (expression?.kind !== 'binary' || expression.operator !== '==') return
  const side = ({ start, end }: Expression) => draft(stripBrackets(text.slice(start, end)))
  return { left: side(expression.left), right: side(expression.right), matchCase: false }
}

// A condition as one line, also for blocks. Nothing for the active window, which can't be typed, and for
// blocks with something unfinished in them.
function lineOf(condition: Condition): string | undefined {
  if (isLine(condition)) return conditionText(condition)
  if (condition.kind !== 'group') return
  const parts: string[] = []
  for (const inner of condition.conditions) {
    const line = lineOf(inner)
    if (!line || !tryParse(line)) return
    parts.push(joinOf(line) && condition.conditions.length > 1 ? `(${line})` : line)
  }
  if (condition.match === 'none') return `!(${parts.join(' || ')})`
  return parts.join(condition.match === 'all' ? ' && ' : ' || ')
}

const labelOf = ({ label }: Branch | Case) => label === undefined ? {} : { label }

function toIf({ value, cases, ...node }: SwitchNode): IfNode {
  const isTrue = formulaText(value).trim() === 'true'
  return {
    ...node,
    kind: 'if',
    branches: cases.map((item): Branch => ({
      id: item.id,
      ...labelOf(item),
      condition: isTrue
        ? { kind: 'formula', value: item.comparand }
        : { kind: 'compare', left: value, operator: '==', right: item.comparand, matchCase: item.matchCase }
    }))
  }
}

function toSwitch({ branches, ...node }: IfNode): SwitchNode | undefined {
  const makeSwitch = (value: Value, caseOf: (condition: Condition, index: number) => Omit<Case, 'id' | 'label'>): SwitchNode => ({
    ...node,
    kind: 'switch',
    value,
    cases: branches.map((branch, index) => ({ id: branch.id, ...labelOf(branch), ...caseOf(branch.condition, index) }))
  })

  // A branch without a condition yet becomes a case without a value.
  const equalities = branches.map(({ condition }) => isBlank(condition) ? null : equalityOf(condition))
  const value = equalities.find(Boolean)?.left ?? draft()
  if (equalities.every(one => one === null || (one && formulaText(one.left).trim() === formulaText(value).trim()))) {
    return makeSwitch(value, (_, index) => ({ comparand: equalities[index]?.right ?? draft(), matchCase: equalities[index]?.matchCase ?? false }))
  }

  // Otherwise the first one that is true.
  const lines = branches.map(({ condition }) => lineOf(condition))
  if (lines.includes(undefined)) return
  return makeSwitch(draft('true'), (_, index) => ({ comparand: draft(lines[index]), matchCase: false }))
}

// The outputs keep their ids, so the wires stay. Nothing when a Switch can't hold the conditions.
export function converted(node: CanvasNode): CanvasNode | undefined {
  if (node.kind === 'if') return toSwitch(node)
  if (node.kind === 'switch') return toIf(node)
}

export const canConvert = (node: CanvasNode) => !!converted(node)

// Cases could have an operator or a whole condition before, and are only values now. A Switch with such
// cases becomes one that does the same, or an If when that isn't possible.
type OldCase = Case & { operator?: ConditionOperator }

export function withPlainCases(node: CanvasNode): CanvasNode {
  if (node.kind !== 'switch' || !node.cases.some(item => 'operator' in item)) return node
  const { value, cases, ...rest } = node
  const old = cases as OldCase[]
  if (old.every(({ operator, comparand }) => operator === '==' && comparand.kind !== 'condition')) {
    return { ...node, cases: old.map(({ operator: _, ...item }) => item) }
  }
  const asIf: IfNode = {
    ...rest,
    kind: 'if',
    branches: old.map(({ operator = '==', comparand, matchCase, ...item }): Branch => ({
      ...item,
      condition: comparand.kind === 'condition' ? comparand.condition : { kind: 'compare', left: value, operator, right: comparand, matchCase }
    }))
  }
  return toSwitch(asIf) ?? asIf
}
