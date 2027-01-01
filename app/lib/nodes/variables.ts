import type { LiteralValue, ValueType, Variable } from '~/types/space'
import { fromOrigin, positionText, regionText } from './coordinates'

// What a formula can read: the variables of the space, and the parameters of the function around it.
export interface ReadVariable extends Variable {
  isParameter?: boolean
}

export const VALUE_TYPES: { value: ValueType, label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'True or false' },
  { value: 'position', label: 'Position' },
  { value: 'region', label: 'Region' },
  { value: 'color', label: 'Color' },
  { value: 'list', label: 'List' }
]

export function emptyValue(type: ValueType): LiteralValue {
  switch (type) {
    case 'number': return 0
    case 'boolean': return false
    case 'position': return { x: 0, y: 0, origin: { kind: 'desktop' } }
    case 'region': return { left: 0, top: 0, right: 0, bottom: 0, origin: { kind: 'desktop' } }
    case 'color': return '#ffffff'
    case 'list': return []
    default: return ''
  }
}

// As it would be typed in a formula.
export function literalText(value: LiteralValue, type?: string): string {
  if (Array.isArray(value)) return `{${value.map(item => literalText(item)).join(', ')}}`
  if (typeof value === 'object') {
    const from = fromOrigin(value.origin)
    return 'x' in value ? positionText(value.x, value.y, from) : regionText(value, from)
  }
  if (typeof value !== 'string' || type === 'color') return String(value)
  return value.includes('\'') ? `"${value}"` : `'${value}'`
}

// Named `variable1`, `variable2`, and so on, skipping names in use.
export function newVariable(existing: Iterable<Variable>, base = 'variable'): Variable {
  const names = new Set([...existing].map(variable => variable.name))
  let number = 1
  while (names.has(`${base}${number}`)) number++
  return { id: crypto.randomUUID(), name: `${base}${number}`, type: 'text', initial: '' }
}
