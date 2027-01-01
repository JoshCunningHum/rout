import { tryParse, WORD_OPERATORS } from '~/lib/formula/parse'
import type { Condition, TextMatch, Value, WindowMatch } from '~/types/space'

// A formula as typed. Everything is a draft until there is a parser.
export function draft(text = ''): Value {
  return { kind: 'draft', text }
}

export function emptyCondition(text = ''): Condition {
  return { kind: 'formula', value: draft(text) }
}

// The text to edit in a field, exactly as typed.
export function formulaText(value: Value | undefined): string {
  if (value?.kind === 'draft') return value.text
  return value?.kind === 'literal' && typeof value.value === 'string' ? value.value : valueText(value)
}

// One line for the canvas. Empty when there is nothing to show yet.
export function valueText(value: Value | undefined): string {
  if (value?.kind === 'draft') return value.text.trim()
  if (value?.kind === 'literal' && typeof value.value !== 'object') return String(value.value)
  return ''
}

// Without the brackets around the whole of it. Those in `($a) == ($b)` stay.
export function stripBrackets(text: string): string {
  const inner = text.trim()
  if (!inner.startsWith('(') || !inner.endsWith(')') || !tryParse(inner.slice(1, -1))) return inner
  return stripBrackets(inner.slice(1, -1))
}

const LOOSE = ['||', '&&', '==', '!=', '<', '<=', '>', '>=', ...WORD_OPERATORS]

// One side of a comparison. `$a || $b` needs brackets there, or it would mean something else.
function sideText(value: Value): string {
  const text = valueText(value)
  const expression = tryParse(text)
  return expression?.kind === 'binary' && LOOSE.includes(expression.operator) && stripBrackets(text) === text ? `(${text})` : text
}

// A condition as one line to type in. Older spaces have a comparison in three parts, which turns into
// a line here and is saved as one on the next edit.
export function conditionText(condition: Condition): string {
  if (condition.kind === 'formula') return formulaText(condition.value)
  if (condition.kind !== 'compare') return ''
  const [left, right] = [sideText(condition.left), sideText(condition.right)]
  if (!left && !right) return ''
  return condition.operator === 'notContains'
    ? `!(${left} contains ${right})`
    : `${left} ${condition.operator} ${right}`
}

// What to call a condition where there is little room. Empty for a block, which is too long for that.
export function conditionLabel(condition: Condition): string {
  if (condition.kind === 'onScreen') return condition.label
  if (condition.kind !== 'activeWindow') return conditionText(condition).trim()
  const windows = condition.windows.map(windowText).filter(Boolean)
  return windows.length ? `${windows.join(' or ')} is active` : ''
}

// The same in the forms, where there is always something to show.
export function conditionSummary(condition: Condition): string {
  if (condition.kind === 'activeWindow') return conditionLabel(condition) || 'Active window'
  if (condition.kind !== 'group') return conditionText(condition)
  const { match, conditions } = condition
  return `${match[0]!.toUpperCase()}${match.slice(1)} of ${conditions.length === 1 ? '1 condition' : `${conditions.length} conditions`}`
}

export const screenText = (name: string) => name === 'main' ? 'Main screen' : name

export function windowText(match: WindowMatch | undefined): string {
  return [match?.title, match?.exe, match?.class]
    .filter((part): part is TextMatch => !!part?.text)
    .map(part => part.text)
    .join(', ')
}
