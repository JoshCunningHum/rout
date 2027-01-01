import type { Variable } from '~/types/space'
import { FUNCTIONS, paramAt, type FormulaType } from './functions'
import { FormulaError, isNumbers, parseFormula, type Expression, type Span } from './parse'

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

const isVector = (type: FormulaType): type is VectorType => type in VECTORS

const either = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]!

const fits = (type: FormulaType, wanted: FormulaType) => type === wanted || type === 'any' || wanted === 'any'

// Which of the two each [ ] is.
type Vectors = Map<Expression, VectorType>

// `wanted` only decides what the mistake is when [ ] has the wrong number of values.
function typeOf(expression: Expression, variables: Map<string, FormulaType>, vectors: Vectors, wanted: FormulaType = 'any'): FormulaType {
  const visit = (inner: Expression) => typeOf(inner, variables, vectors)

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
    vectors.set(list, type)
    return type
  }

  // One side of a calculation.
  const operand = (inner: Expression, operator: string) => isNumbers(inner)
    ? vector(inner)
    : need(inner, ['number', ...VECTOR_TYPES], operator)

  function need(inner: Expression, wanted: FormulaType[], what: string): FormulaType {
    const vectors = wanted.filter(isVector)
    if (isNumbers(inner) && vectors.length) return vector(inner, vectors)
    const type = visit(inner)
    if (!wanted.some(one => fits(type, one))) {
      const hint = type === 'text' && wanted.includes('number') ? '. Use to_number()' : isNumbers(inner) && wanted.includes('list') ? LIST_HINT : ''
      throw new FormulaError(`${what} needs ${either(wanted.map(one => TYPE_NAMES[one]))}, not ${TYPE_NAMES[type]}${hint}`, inner)
    }
    return type
  }

  switch (expression.kind) {
    case 'literal':
      return expression.type

    case 'list':
      if (isNumbers(expression)) return isVector(wanted) ? vector(expression, [wanted]) : vector(expression, VECTOR_TYPES, LIST_HINT)
      for (const item of expression.items) {
        if (item.kind === 'spread') need(item.value, ['list', ...VECTOR_TYPES], '...')
        else visit(item)
      }
      return 'list'

    // Only in a list, which looks at what is in it.
    case 'spread':
      return visit(expression.value)

    case 'variable': {
      const type = variables.get(expression.name)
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
      expression.args.forEach((arg, index) => {
        const { name, types } = paramAt(definition, index)!
        need(arg, types, `${name} in ${expression.name}()`)
      })
      return result
    }

    // One of the numbers of a position or region, or an item of a list.
    case 'index': {
      const type = need(expression.list, ['list', ...VECTOR_TYPES], '[ ]')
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
          const a = visit(left)
          const b = isVector(a) && isNumbers(right) ? vector(right, [a]) : visit(right)
          if (!fits(a, b)) {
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

type NamedVariables = Iterable<Pick<Variable, 'name' | 'type'>>

// Throws a FormulaError when there is a mistake.
export function readFormula(text: string, variables: NamedVariables, wanted: FormulaType = 'any') {
  const expression = parseFormula(text)
  const vectors: Vectors = new Map()
  const type = typeOf(expression, new Map([...variables].map(variable => [variable.name, variable.type])), vectors, wanted)
  if (!fits(type, wanted)) {
    const hint = wanted === 'boolean' ? '. Compare it with something, such as == 1' : wanted === 'list' && isNumbers(expression) ? LIST_HINT : ''
    throw new FormulaError(`This gives ${TYPE_NAMES[type]}, not ${TYPE_NAMES[wanted]}${hint}`, expression)
  }
  return { expression, type, vectors }
}

export function checkFormula(text: string, variables: NamedVariables, wanted: FormulaType = 'any'): FormulaCheck {
  try {
    return { type: readFormula(text, variables, wanted).type }
  } catch (error) {
    if (error instanceof FormulaError) return { error: { message: error.message, start: error.span.start, end: error.span.end } }
    throw error
  }
}
