import { tokenAt, type Expression } from '~/lib/formula/parse'
import { readFormula } from '~/lib/formula/check'
import type { FormulaType } from '~/lib/formula/functions'
import { conditionText, formulaText } from '~/lib/nodes/values'
import type { Condition, Value, ValueType, Variable, WorkedVariable } from '~/types/space'

// Formulas as trees, for the program. The graph keeps them as they were typed. See docs/design/values.md.

type Variables = readonly Variable[]

export const literal = (type: Extract<Value, { kind: 'literal' }>['type'], value: string | number | boolean): Value => ({ kind: 'literal', type, value })
// What a variable or a parameter starts with.
export const startingValue = ({ type, initial }: WorkedVariable): Value => ({ kind: 'literal', type, value: initial })
export const operation = (operator: string, ...operands: Value[]): Value => ({ kind: 'operation', operator, operands })

// `...value` in a list, dictionary, position or region.
export const isSpread = (value: Value) => value.kind === 'call' && value.function === 'spread'

// Throws a FormulaError when there is a mistake in it. The analyzer only gets here without any.
export function toValue(source: string | Expression, variables: Variables, wanted: FormulaType = 'any', values?: ValueType[]): Value {
  const { expression, made } = readFormula(source, variables, wanted, values)
  const ids = new Map(variables.map(({ name, id }) => [name, id]))

  function visit(inner: Expression): Value {
    switch (inner.kind) {
      case 'literal': return literal(inner.type, inner.value)
      case 'variable': return { kind: 'variable', variableId: ids.get(inner.name)! }
      case 'call': return { kind: 'call', function: inner.name, args: inner.args.map(visit) }
      // `[40, 80]` is a position and `{40, 80}` a list, so translators never have to guess.
      case 'list': return { kind: 'call', function: made.get(inner) ?? 'list', args: inner.items.map(visit) }
      case 'dictionary': return { kind: 'call', function: 'dictionary', args: inner.items.map(visit) }
      // Only in a dictionary, next to spreads.
      case 'pair': return { kind: 'call', function: 'pair', args: [visit(inner.key), visit(inner.value)] }
      case 'spread': return { kind: 'call', function: 'spread', args: [visit(inner.value)] }
      case 'index': return operation('[]', visit(inner.list), visit(inner.index))
      case 'unary': return operation(inner.operator, visit(inner.operand))
      case 'binary': return operation(inner.operator, visit(inner.left), visit(inner.right))
    }
  }
  return visit(expression)
}

// The same for a condition. `left` stands in for the left side of a comparison.
export function toCondition(condition: Condition, variables: Variables, left?: Value): Condition {
  switch (condition.kind) {
    case 'activeWindow':
    case 'onScreen': return condition
    case 'group': return { ...condition, conditions: condition.conditions.map(inner => toCondition(inner, variables)) }
    case 'formula': return { kind: 'formula', value: toValue(conditionText(condition), variables, 'boolean') }
    case 'compare':
      if (!left && !condition.matchCase) return { kind: 'formula', value: toValue(conditionText(condition), variables, 'boolean') }
      return {
        ...condition,
        left: left ?? toValue(formulaText(condition.left), variables),
        // The type of the other side decides what `[0, 0]` is.
        right: toValue(formulaText(condition.right), variables, readFormula(formulaText(condition.left), variables).type)
      }
  }
}

// Every value in a node or condition, also those inside other values.
export function* valuesIn(source: unknown): Generator<Value> {
  if (typeof source !== 'object' || source === null) return
  if ('kind' in source && ['literal', 'variable', 'operation', 'call', 'draft'].includes(String(source.kind))) yield source as Value
  for (const inner of Object.values(source)) yield* valuesIn(inner)
}

// The same object when `change` changes nothing directly in it.
export function mapInside<Source extends object>(source: Source, change: (inner: unknown) => unknown): Source {
  const entries = Object.entries(source).map(([key, value]) => [key, change(value)] as const)
  if (entries.every(([key, value]) => value === (source as Record<string, unknown>)[key])) return source
  return (Array.isArray(source) ? entries.map(([, value]) => value) : Object.fromEntries(entries)) as Source
}

export const variablesIn = (source: unknown) =>
  new Set([...valuesIn(source)].flatMap(value => value.kind === 'variable' ? [value.variableId] : []))

// With these values in place of the variables. The same object when there are none.
export function fill<Source>(source: Source, values: ReadonlyMap<string, Value>): Source {
  if (typeof source !== 'object' || source === null) return source
  const value = 'variableId' in source && 'kind' in source && source.kind === 'variable' && values.get(String(source.variableId))
  return (value || mapInside(source, inner => fill(inner, values))) as Source
}

// Renaming

// Goes by tokens, so text in quotes stays, and a formula that isn't finished is changed too.
export function renameInFormula(text: string, from: string, to: string): string {
  let result = ''
  for (let at = 0; at < text.length;) {
    const token = tokenAt(text, at)
    const part = token?.text ?? text[at]!
    result += token?.kind === 'variable' && part === `$${from}` ? `$${to}` : part
    at += part.length
  }
  return result
}

// Every formula in this, wherever it is. The same object when nothing changes.
export function renameInFormulas<Source>(source: Source, from: string, to: string): Source {
  if (typeof source !== 'object' || source === null) return source
  if ('kind' in source && source.kind === 'draft' && 'text' in source) {
    const text = renameInFormula(String(source.text), from, to)
    return text === source.text ? source : { ...source, text }
  }
  return mapInside(source, inner => renameInFormulas(inner, from, to))
}
