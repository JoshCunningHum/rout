import type { Compare, Condition, TextMatch, Value, WindowMatch } from '~/types/space'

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

const OPERATOR_TEXT: Partial<Record<Compare['operator'], string>> = {
  notContains: 'doesn\'t contain',
  startsWith: 'starts with',
  endsWith: 'ends with'
}

export function operatorText(operator: Compare['operator']): string {
  return OPERATOR_TEXT[operator] ?? operator
}

// A condition as one line to type in. Older spaces have a comparison in three parts, which turns into
// a line here and is saved as one on the next edit.
export function conditionText(condition: Condition): string {
  if (condition.kind === 'formula') return formulaText(condition.value)
  if (condition.kind !== 'compare') return ''
  const [left, right] = [valueText(condition.left), valueText(condition.right)]
  if (!left && !right) return ''
  return condition.operator === 'notContains'
    ? `!(${left} contains ${right})`
    : `${left} ${condition.operator} ${right}`
}

export const screenText = (name: string) => name === 'main' ? 'Main screen' : name

export function windowText(match: WindowMatch | undefined): string {
  return [match?.title, match?.exe, match?.class]
    .filter((part): part is TextMatch => !!part?.text)
    .map(part => part.text)
    .join(', ')
}
