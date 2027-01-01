import type { ValueType, Variable } from '~/types/space'
import { FUNCTIONS, paramAt, type FormulaType } from './functions'
import { FormulaError, isNumbers, isOpen, parseFormula, type Expression, type Span } from './parse'

// Finds mistakes before the flow runs. rout never converts types by itself, except when `+` joins text.
// See docs/design/values.md, Operators.

export interface FormulaCheck {
  // Missing when there is a mistake.
  type?: FormulaType
  error?: { message: string } & Span
}

export const TYPE_NAMES: Record<FormulaType, string> = {
  text: 'text',
  number: 'a number',
  boolean: 'true or false',
  position: 'a position',
  region: 'a region',
  color: 'a color',
  list: 'a list',
  dictionary: 'a dictionary',
  any: 'anything'
}

// Positions and regions can be written as their numbers in [ ], and calculated with. A list is in { }.
type VectorType = 'position' | 'region'
const VECTORS: Record<VectorType, { size: number, text: string }> = {
  position: { size: 2, text: '[x, y]' },
  region: { size: 4, text: '[left, top, right, bottom]' }
}
const VECTOR_TYPES = Object.keys(VECTORS) as VectorType[]

const LIST_HINT = '. A list is written in { }'
const PAIRS_HINT = '. Give each value a key, such as {\'hp\': 50}'

const KEY_TYPES: FormulaType[] = ['text', 'number']

const isVector = (type: FormulaType): type is VectorType => type in VECTORS

export const either = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]!

const fits = (type: FormulaType, wanted: FormulaType) => type === wanted || type === 'any' || wanted === 'any'

// What each [ ] is, and which open { } are dictionaries.
type Made = Map<Expression, VectorType | 'dictionary'>

type Known = Pick<Variable, 'type' | 'values'>

const unique = <Item>(items: Item[]) => [...new Set(items)]

// One type is known, and of several, only the script finds out which one it is.
const only = (types: FormulaType[]): FormulaType => types.length === 1 ? types[0]! : 'any'

function createChecker(variables: ReadonlyMap<string, Known>, made: Made) {
  // Each part is asked for its type several times.
  const types = new Map<Expression, FormulaType>()

  function visit(expression: Expression): FormulaType {
    const type = types.get(expression) ?? typeOf(expression)
    types.set(expression, type)
    return type
  }

  // All types it can have. `any` is one that isn't known.
  function typesOf(expression: Expression): FormulaType[] {
    const type = visit(expression)
    if (type !== 'any') return [type]
    if (expression.kind === 'index' && visit(expression.list) === 'dictionary') return orAny(valuesOf(expression.list))
    if (expression.kind === 'call' && expression.name === 'get_key') return valuesOrFallback(expression.args)
    return ['any']
  }
  const orAny = (types: FormulaType[]): FormulaType[] => types.length ? types : ['any']
  const valuesOrFallback = ([dictionary, , fallback]: Expression[]) => unique([...valuesOf(dictionary!), ...typesOf(fallback!)])

  // What the values of a dictionary can be. Nothing when it's empty.
  function valuesOf(expression: Expression): FormulaType[] {
    switch (expression.kind) {
      case 'variable': return orAny(variables.get(expression.name)?.values ?? [])
      case 'list':
      case 'dictionary':
        return unique(expression.items.flatMap(item => item.kind === 'pair' ? typesOf(item.value) : item.kind === 'spread' ? valuesOf(item.value) : ['any']))
      case 'call': {
        const [dictionary, ...rest] = expression.args
        if (expression.name === 'remove_key') return valuesOf(dictionary!)
        if (expression.name === 'set_key') return unique([...valuesOf(dictionary!), ...rest.filter((_, index) => index % 2).flatMap(typesOf)])
      }
    }
    return ['any']
  }

  function asDictionary(open: Expression & { kind: 'list' }): FormulaType {
    for (const item of open.items) if (item.kind === 'spread') need(item.value, ['dictionary'], '...')
    made.set(open, 'dictionary')
    types.set(open, 'dictionary')
    return 'dictionary'
  }

  // How many numbers an item adds to a position or region.
  function sizeOf(item: Expression): number {
    if (item.kind !== 'spread') return 1
    const type = need(item.value, VECTOR_TYPES, '... in a position or region')
    if (!isVector(type)) throw new FormulaError('It isn\'t known how many numbers this has', item)
    return VECTORS[type].size
  }

  // Numbers in [ ], which have to be one of these types.
  function vector(list: Expression & { kind: 'list' }, wanted: VectorType[] = VECTOR_TYPES, hint = ''): VectorType {
    const count = list.items.reduce((sum, item) => sum + sizeOf(item), 0)
    const type = wanted.find(one => VECTORS[one].size === count)
    if (!type) {
      const forms = wanted.map(one => `${TYPE_NAMES[one]} is ${VECTORS[one].text}`).join(', and ')
      throw new FormulaError(`${forms[0]!.toUpperCase()}${forms.slice(1)}, not ${count} ${count === 1 ? 'value' : 'values'}${hint}`, list)
    }
    for (const item of list.items) if (item.kind !== 'spread') need(item, ['number'], VECTORS[type].text)
    made.set(list, type)
    return type
  }

  // One side of a calculation.
  const operand = (inner: Expression, operator: string) => isNumbers(inner)
    ? vector(inner)
    : need(inner, ['number', ...VECTOR_TYPES], operator)

  function need(inner: Expression, wanted: FormulaType[], what: string): FormulaType {
    const vectors = wanted.filter(isVector)
    if (isNumbers(inner) && vectors.length) return vector(inner, vectors)
    if (isOpen(inner) && wanted.includes('dictionary') && !wanted.includes('list')) return asDictionary(inner)
    const types = typesOf(inner)
    if (!types.some(type => wanted.some(one => fits(type, one)))) {
      const hint = types.includes('text') && wanted.includes('number') ? '. Use to_number()' : isNumbers(inner) && wanted.includes('list') ? LIST_HINT : ''
      throw new FormulaError(`${what} needs ${either(wanted.map(one => TYPE_NAMES[one]))}, not ${either(types.map(type => TYPE_NAMES[type]))}${hint}`, inner)
    }
    return visit(inner)
  }

  // Whether a dictionary can only have these values.
  function allow(expression: Expression, values: ValueType[]) {
    const isSet = expression.kind === 'call' && expression.name === 'set_key'
    if (isSet || (expression.kind === 'call' && expression.name === 'remove_key')) {
      allow(expression.args[0]!, values)
      if (isSet) for (const [index, arg] of expression.args.entries()) if (index && index % 2 === 0) need(arg, values, 'A value')
    } else if (expression.kind === 'dictionary' || expression.kind === 'list') {
      for (const item of expression.items) {
        if (item.kind === 'pair') need(item.value, values, 'A value')
        if (item.kind === 'spread') allow(item.value, values)
      }
    } else {
      const types = valuesOf(expression)
      if (types.length && !types.some(type => values.some(one => fits(type, one)))) {
        throw new FormulaError(`A value needs ${either(values.map(one => TYPE_NAMES[one]))}, not ${either(types.map(type => TYPE_NAMES[type]))}`, expression)
      }
    }
  }

  // `wanted` only decides what the mistake is when [ ] has the wrong number of values.
  function typeOf(expression: Expression, wanted: FormulaType = 'any'): FormulaType {
    switch (expression.kind) {
      case 'literal':
        return expression.type

      case 'list':
        if (isNumbers(expression)) return isVector(wanted) ? vector(expression, [wanted]) : vector(expression, VECTOR_TYPES, LIST_HINT)
        // `{...$stats}` is what it has in it.
        if (isOpen(expression) && expression.items.some(item => visit(item) === 'dictionary')) return asDictionary(expression)
        for (const item of expression.items) {
          if (item.kind === 'spread') need(item.value, ['list', ...VECTOR_TYPES], '...')
          else visit(item)
        }
        return 'list'

      case 'dictionary':
        for (const item of expression.items) {
          if (item.kind === 'spread') need(item.value, ['dictionary'], '... next to a key')
          else visit(item)
        }
        return 'dictionary'

      // Only in a dictionary.
      case 'pair':
        need(expression.key, KEY_TYPES, 'A key')
        visit(expression.value)
        return 'any'

      // Only in a list, which looks at what is in it.
      case 'spread':
        return visit(expression.value)

      case 'variable': {
        const type = variables.get(expression.name)?.type
        if (!type) throw new FormulaError(`There is no variable $${expression.name}`, expression)
        return type
      }

      case 'call': {
        const definition = Object.hasOwn(FUNCTIONS, expression.name) ? FUNCTIONS[expression.name] : undefined
        if (!definition) throw new FormulaError(`There is no function ${expression.name}()`, expression)
        const { params, repeats, result } = definition
        const required = params.filter(param => !param.optional).length
        const extra = expression.args.length - params.length
        if (expression.args.length < required || (extra > 0 && (!repeats || extra % repeats))) {
          throw new FormulaError(`Write it as ${signature(expression.name)}`, expression)
        }
        const [first] = expression.args.map((arg, index) => {
          const { name, types } = paramAt(definition, index)!
          return need(arg, types, `${name} in ${expression.name}()`)
        })
        if (expression.name === 'set_from') return first!
        return expression.name === 'get_key' ? only(valuesOrFallback(expression.args)) : result
      }

      // One of the numbers of a position or region, an item of a list, or the value of a key.
      case 'index': {
        const type = expression.isDot
          ? need(expression.list, ['dictionary'], 'A dot')
          : need(expression.list, ['list', 'dictionary', ...VECTOR_TYPES], '[ ]')
        if (type === 'dictionary' || type === 'any') {
          need(expression.index, KEY_TYPES, type === 'any' ? '[ ]' : 'A key')
          return type === 'any' ? 'any' : only(valuesOf(expression.list))
        }
        need(expression.index, ['number'], 'The place in [ ]')
        if (!isVector(type)) return 'any'
        const { size, text } = VECTORS[type]
        if (expression.index.kind === 'literal' && Number(expression.index.value) >= size) {
          throw new FormulaError(`${TYPE_NAMES[type]} is ${text}, counted from 0 to ${size - 1}`.replace(/^a/, 'A'), expression.index)
        }
        return 'number'
      }

      case 'unary': {
        if (expression.operator === '!') {
          need(expression.operand, ['boolean'], '!')
          return 'boolean'
        }
        const type = operand(expression.operand, '-')
        return type === 'any' ? 'number' : type
      }

      case 'binary': {
        const { operator, left, right } = expression
        const sameSize = (a: FormulaType, b: FormulaType) => {
          if (!fits(a, b)) throw new FormulaError(`${operator} needs the same size on both sides, not ${TYPE_NAMES[a]} and ${TYPE_NAMES[b]}`, expression)
          return a === 'any' ? b : a
        }
        switch (operator) {
          case '&&':
          case '||':
            need(left, ['boolean'], operator)
            need(right, ['boolean'], operator)
            return 'boolean'

          case '==':
          case '!=': {
            const a = isOpen(left) && visit(right) === 'dictionary' ? asDictionary(left) : visit(left)
            const b = isVector(a) && isNumbers(right) ? vector(right, [a]) : a === 'dictionary' && isOpen(right) ? asDictionary(right) : visit(right)
            if (!typesOf(left).some(one => typesOf(right).some(other => fits(one, other)))) {
              const hint = [a, b].includes('text') && [a, b].includes('number') ? '. Use to_number()' : ''
              throw new FormulaError(`${operator} can't compare ${TYPE_NAMES[a]} with ${TYPE_NAMES[b]}${hint}`, expression)
            }
            return 'boolean'
          }

          case '<':
          case '<=':
          case '>':
          case '>=':
            need(left, ['number'], operator)
            need(right, ['number'], operator)
            return 'boolean'

          case 'contains':
          case 'startsWith':
          case 'endsWith':
            need(left, ['text'], operator)
            need(right, ['text'], operator)
            return 'boolean'

          case '+': {
            const [a, b] = [left, right].map(side => isNumbers(side) ? vector(side) : visit(side)) as [FormulaType, FormulaType]
            if (a === 'text' || b === 'text') return 'text'
            if (a === 'any' || b === 'any') return 'any'
            return sameSize(operand(left, '+'), operand(right, '+'))
          }

          case '-':
            return sameSize(operand(left, '-'), operand(right, '-'))

          case '*': {
            const [a, b] = [operand(left, '*'), operand(right, '*')]
            if (isVector(a) && isVector(b)) {
              throw new FormulaError(`* can't multiply ${TYPE_NAMES[a]} by ${TYPE_NAMES[b]}. One side has to be a number`, expression)
            }
            return isVector(a) ? a : isVector(b) ? b : 'number'
          }

          case '/': {
            const type = operand(left, '/')
            need(right, ['number'], 'The right side of /')
            return type === 'any' ? 'number' : type
          }

          default:
            need(left, ['number'], operator)
            need(right, ['number'], operator)
            return 'number'
        }
      }
    }
  }

  return { typeOf, typesOf, asDictionary, allow }
}

// `min(a, b)`
export function signature(name: string): string {
  const { params, repeats } = FUNCTIONS[name]!
  const names = params.map(param => param.optional ? `${param.name}?` : param.name)
  return `${name}(${[...names, ...(repeats ? ['...'] : [])].join(', ')})`
}

// `slice(text: text, start: number, end?: number)`
export function typedSignature(name: string): string {
  const { params, repeats } = FUNCTIONS[name]!
  const typed = params.map(({ name, types, optional }) => `${name}${optional ? '?' : ''}: ${types.join(' or ')}`)
  return `${name}(${[...typed, ...(repeats ? ['...'] : [])].join(', ')})`
}

type NamedVariables = Iterable<Pick<Variable, 'name' | 'type' | 'values'>>

// Throws a FormulaError when there is a mistake. `values` is what the values of a dictionary have to be.
export function readFormula(source: string | Expression, variables: NamedVariables, wanted: FormulaType = 'any', values?: ValueType[]) {
  const expression = typeof source === 'string' ? parseFormula(source) : source
  const made: Made = new Map()
  const { typeOf, typesOf, asDictionary, allow } = createChecker(new Map([...variables].map(variable => [variable.name, variable])), made)
  const type = wanted === 'dictionary' && isOpen(expression) ? asDictionary(expression) : typeOf(expression, wanted)
  const types = type === 'any' ? typesOf(expression) : [type]
  if (!types.some(one => fits(one, wanted))) {
    const hint = wanted === 'boolean'
      ? '. Compare it with something, such as == 1'
      : wanted === 'list' && isNumbers(expression) ? LIST_HINT : wanted === 'dictionary' && expression.kind === 'list' ? PAIRS_HINT : ''
    throw new FormulaError(`This gives ${either(types.map(one => TYPE_NAMES[one]))}, not ${TYPE_NAMES[wanted]}${hint}`, expression)
  }
  if (wanted === 'dictionary' && values?.length) allow(expression, values)
  return { expression, type, made }
}

export function checkFormula(text: string, variables: NamedVariables, wanted: FormulaType = 'any', values?: ValueType[]): FormulaCheck {
  try {
    return { type: readFormula(text, variables, wanted, values).type }
  } catch (error) {
    if (error instanceof FormulaError) return { error: { message: error.message, start: error.span.start, end: error.span.end } }
    throw error
  }
}
