import type { LiteralValue, ValueType, Variable } from '~/types/space'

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

// Named `variable1`, `variable2`, and so on, skipping names in use.
export function newVariable(existing: Iterable<Variable>): Variable {
  const names = new Set([...existing].map(variable => variable.name))
  let number = 1
  while (names.has(`variable${number}`)) number++
  return { id: crypto.randomUUID(), name: `variable${number}`, type: 'text', initial: '' }
}
