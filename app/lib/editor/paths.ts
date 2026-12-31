// Reads and changes a value by its path, such as `repeat.count` or `branches.0.label`.

type Container = Record<string, unknown>

export function getPath(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value as Container | undefined)?.[key], source)
}

// Returns a changed copy, since graph items are never changed in place. Undefined removes the value.
export function setPath<Source extends object>(source: Source, path: string, value: unknown): Source {
  const [key, ...rest] = path.split('.') as [string, ...string[]]
  const copy = (Array.isArray(source) ? [...source] : { ...source }) as Container
  if (rest.length) copy[key] = setPath((copy[key] ?? {}) as object, rest.join('.'), value)
  else if (value === undefined) Reflect.deleteProperty(copy, key)
  else copy[key] = value
  return copy as Source
}
