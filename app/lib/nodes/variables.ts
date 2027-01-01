import type { ValueType, Variable } from '~/types/space'
import { fromOrigin, positionText, regionText } from './coordinates'

// What a formula can read: the variables of the space, and the parameters of the function around it.
export interface ReadVariable extends Variable {
  isParameter?: boolean
}

export const VALUE_TYPES: { value: ValueType, label: string, icon: string }[] = [
  { value: 'text', label: 'Text', icon: 'i-lucide-type' },
  { value: 'number', label: 'Number', icon: 'i-lucide-hash' },
  { value: 'boolean', label: 'Boolean', icon: 'i-lucide-toggle-left' },
  { value: 'position', label: 'Position', icon: 'i-lucide-crosshair' },
  { value: 'region', label: 'Region', icon: 'i-lucide-scan' },
  { value: 'color', label: 'Color', icon: 'i-lucide-palette' },
  { value: 'list', label: 'List', icon: 'i-lucide-list' },
  { value: 'dictionary', label: 'Dictionary', icon: 'i-lucide-braces' }
]

// `Dictionary<number, text>`, or only its name.
export function typeLabel({ type, values }: Pick<Variable, 'type' | 'values'>, label = VALUE_TYPES.find(({ value }) => value === type)!.label): string {
  return type === 'dictionary' && values?.length ? `${label}<${values.join(', ')}>` : label
}

export function emptyValue(type: ValueType): Variable['initial'] {
  switch (type) {
    case 'number': return 0
    case 'boolean': return false
    case 'position': return { x: 0, y: 0, origin: { kind: 'desktop' } }
    case 'region': return { left: 0, top: 0, right: 0, bottom: 0, origin: { kind: 'desktop' } }
    case 'color': return '#ffffff'
    case 'list': return []
    case 'dictionary': return { kind: 'draft', text: '' }
    default: return ''
  }
}

// As it would be typed in a formula.
export function literalText(value: Variable['initial'], type?: string): string {
  if (Array.isArray(value)) return `{${value.map(item => literalText(item)).join(', ')}}`
  if (typeof value === 'object') {
    if ('kind' in value) return `{${value.text.split('\n').map(line => line.trim()).filter(Boolean).join(', ')}}`
    if ('entries' in value) return `{${value.entries.map(([key, item]) => `${literalText(key)}: ${literalText(item)}`).join(', ')}}`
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
