import { FormulaError, isNumbers, parseFormula, type Expression } from '~/lib/formula/parse'
import type { PickBox } from '~/lib/picker/geometry'
import type { Origin } from '~/types/space'

// Positions and regions as formulas: `position(40, 80)` is measured from the window that is focused when
// the script runs, and a last text names something else. See docs/design/windows-and-screens.md.

function call(name: string, numbers: number[], from: string) {
  // Text in a formula has no escapes, so a name can hold only one kind of quote.
  const quote = from.includes('\'') ? '"' : '\''
  const origin = from ? [quote + from.replaceAll(quote, '') + quote] : []
  return `${name}(${[...numbers, ...origin].join(', ')})`
}

export const positionText = (x: number, y: number, from: string) => call('position', [x, y], from)

export const regionText = ({ left, top, right, bottom }: PickBox, from: string) =>
  call('region', [left, top, right, bottom], from)

function numberOf(expression: Expression): number | undefined {
  if (expression.kind === 'literal' && typeof expression.value === 'number') return expression.value
  if (expression.kind !== 'unary' || expression.operator !== '-') return
  const operand = numberOf(expression.operand)
  return operand === undefined ? undefined : -operand
}

// Only reads a region of plain numbers, also as `[0, 0, 400, 300]`. Anything calculated isn't known before the script runs.
export function readRegion(text: string): { box: PickBox, from: string } | undefined {
  try {
    const expression = parseFormula(text)
    const isList = isNumbers(expression)
    if (!isList && (expression.kind !== 'call' || expression.name !== 'region')) return
    const parts = isList ? expression.items : expression.args
    if (isList && parts.length !== 4) return
    const [left, top, right, bottom] = parts.slice(0, 4).map(numberOf)
    const origin = parts[4]
    if (left === undefined || top === undefined || right === undefined || bottom === undefined) return
    if (origin && (origin.kind !== 'literal' || origin.type !== 'text')) return
    const from = origin ? String(origin.value) : ''
    return { box: { left, top, right, bottom }, from: from === 'window' ? '' : from }
  } catch (error) {
    if (error instanceof FormulaError) return
    throw error
  }
}

// The same for `position(40, 80)`, also as `[40, 80]`.
export function readPosition(text: string): { x: number, y: number, from: string } | undefined {
  try {
    const expression = parseFormula(text)
    const isList = isNumbers(expression)
    if (!isList && (expression.kind !== 'call' || expression.name !== 'position')) return
    const parts = isList ? expression.items : expression.args
    if (isList && parts.length !== 2) return
    const [x, y] = parts.slice(0, 2).map(numberOf)
    const origin = parts[2]
    if (x === undefined || y === undefined) return
    if (origin && (origin.kind !== 'literal' || origin.type !== 'text')) return
    const from = origin ? String(origin.value) : ''
    return { x, y, from: from === 'window' ? '' : from }
  } catch (error) {
    if (error instanceof FormulaError) return
    throw error
  }
}

// The same for a variable's initial value, which isn't a formula.

export function toOrigin(from: string): Origin {
  if (!from) return { kind: 'window' }
  return from === 'desktop' ? { kind: 'desktop' } : { kind: 'screen', screenId: from }
}

export function fromOrigin(origin: Origin): string {
  if (origin.kind === 'window') return ''
  return origin.kind === 'desktop' ? 'desktop' : origin.screenId
}
