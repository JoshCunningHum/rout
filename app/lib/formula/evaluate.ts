import { isSpread, toValue } from '~/lib/analyzer/values'
import { fromOrigin } from '~/lib/nodes/coordinates'
import type { LiteralValue, Value, Variable } from '~/types/space'
import { TYPE_NAMES } from './check'
import type { FormulaType } from './functions'

// Works a formula out in the app, for trying something before the flow runs. It gives the same as `RoutValue` in the
// scripts (translators/ahk/runtime/values.ahk), and test/formula-cases.ts checks both.

// Something that only shows with these values, or that only a script can know.
export class EvaluateError extends Error {}

// `from` is what it's measured from, as in lib/nodes/coordinates.ts. Empty takes over what it's calculated with.
export interface Vector {
  type: 'position' | 'region'
  numbers: number[]
  from: string
}
// A color is its text.
export type Result = number | string | boolean | Vector | Result[]

const isVector = (value: Result): value is Vector => typeof value === 'object' && !Array.isArray(value)

const isColor = (value: Result) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)

function typeOf(value: Result): FormulaType {
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'object') return value.type
  return typeof value === 'string' ? 'text' : typeof value as 'number' | 'boolean'
}

export function textOf(value: Result): string {
  if (Array.isArray(value)) return `[${value.map(textOf).join(', ')}]`
  return isVector(value) ? `(${value.numbers.join(', ')})` : String(value)
}

// What a variable has.
export function resultOf(value: LiteralValue): Result {
  if (Array.isArray(value)) return value.map(resultOf)
  if (typeof value !== 'object') return value
  const from = fromOrigin(value.origin) || 'window'
  return 'x' in value
    ? { type: 'position', numbers: [value.x, value.y], from }
    : { type: 'region', numbers: [value.left, value.top, value.right, value.bottom], from }
}

// What the variables of a running space have, by id.
export type Values = Readonly<Record<string, Result>>

// A running space can be older than the variable, or have it with another type.
export function hasCurrent({ id, type }: Variable, current: Values): boolean {
  const value = Object.hasOwn(current, id) ? current[id] : undefined
  return value !== undefined && (typeOf(value) === type || (type === 'color' && isColor(value)))
}
export const valueOf = (variable: Variable, current: Values): Result =>
  hasCurrent(variable, current) ? current[variable.id]! : resultOf(variable.initial)

function fail(message: string): never {
  throw new EvaluateError(message)
}

function need<Type extends Result>(value: Result, type: FormulaType): Type {
  if (type !== 'any' && typeOf(value) !== type && !(type === 'color' && isColor(value))) fail(`This needs ${TYPE_NAMES[type]}, not ${TYPE_NAMES[typeOf(value)]}`)
  return value as Type
}
const numberIn = (value: Result) => need<number>(value, 'number')
const textIn = (value: Result) => need<string>(value, 'text')
const listIn = (value: Result) => need<Result[]>(value, 'list')

function isEqual(a: Result, b: Result): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase()
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => isEqual(item, b[index]!))
  if (!isVector(a) || !isVector(b)) return a === b
  if (a.type !== b.type) return false
  sameOrigin([a, b])
  return a.numbers.every((number, index) => number === b.numbers[index])
}

// Only a script knows where the windows and screens are, which is needed to compare places that are measured differently.
function sameOrigin(vectors: Vector[]): string {
  const origins = [...new Set(vectors.map(({ from }) => from).filter(Boolean))]
  if (origins.length > 1) fail('These are measured from different places, which only a running flow can compare')
  return origins[0] ?? ''
}

// On its own, `[x, y]` is measured from the focused window.
const samePlace = (...vectors: Vector[]) => void sameOrigin(vectors.map(vector => ({ ...vector, from: vector.from || 'window' })))

function calculate(operator: string, a: Result, b: Result): Result {
  if (operator === '+' && (typeof a === 'string' || typeof b === 'string')) return textOf(a) + textOf(b)
  const ofNumbers = (x: number, y: number) => {
    if (operator === '/' && y === 0) fail('This divides by zero')
    return operator === '+' ? x + y : operator === '-' ? x - y : operator === '*' ? x * y : x / y
  }
  if (typeof a === 'number' && typeof b === 'number') return ofNumbers(a, b)
  const isScale = operator === '*' || operator === '/'
  if (isScale && isVector(a) && typeof b === 'number') return { ...a, numbers: a.numbers.map(number => ofNumbers(number, b)) }
  if (operator === '*' && isVector(b) && typeof a === 'number') return { ...b, numbers: b.numbers.map(number => a * number) }
  if (isScale || !isVector(a) || !isVector(b) || a.type !== b.type) return fail(`${operator} can't be used with ${TYPE_NAMES[typeOf(a)]} and ${TYPE_NAMES[typeOf(b)]}`)
  return { ...a, numbers: a.numbers.map((number, index) => ofNumbers(number, b.numbers[index]!)), from: a.from || b.from }
}

function placeIn(list: Result[], index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= list.length) fail(`There is no item ${index}`)
  return index
}

function toNumber(text: string, fallback?: number): number {
  const trimmed = text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed)) return Number(trimmed)
  return fallback ?? fail(`'${text}' is not a number`)
}

function matchIn(text: string, pattern: string) {
  try {
    return new RegExp(pattern).exec(text)
  } catch {
    return fail(`The pattern ${pattern} has a mistake in it`)
  }
}

const position = (numbers: number[], from: string): Vector => ({ type: 'position', numbers, from })
const region = (numbers: number[], from: string): Vector => ({ type: 'region', numbers, from })
const randomFrom = (min: number, max: number) => min + Math.random() * (max - min)
const partOfColor = (color: Result, place: number) => Number.parseInt(need<string>(color, 'color').slice(place, place + 2), 16)
const numbersOf = (value: Result) => (value as Vector).numbers as [number, number, number, number]

type Call = (...args: Result[]) => Result
// The types were checked, except for what comes out of a list.
const CALLS: Record<string, Call> = {
  round: n => Math.sign(numberIn(n)) * Math.round(Math.abs(numberIn(n))),
  floor: n => Math.floor(numberIn(n)),
  ceil: n => Math.ceil(numberIn(n)),
  abs: n => Math.abs(numberIn(n)),
  min: (a, b) => Math.min(numberIn(a!), numberIn(b!)),
  max: (a, b) => Math.max(numberIn(a!), numberIn(b!)),
  random: (min, max) => randomFrom(numberIn(min!), numberIn(max!)),
  length: value => Array.isArray(value) ? value.length : textIn(value!).length,
  upper: text => textIn(text!).toUpperCase(),
  lower: text => textIn(text!).toLowerCase(),
  trim: text => textIn(text!).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, ''),
  replace: (text, find, by) => textIn(find!) === '' ? text! : textIn(text!).replaceAll(textIn(find!), () => textIn(by!)),
  slice: (text, start, end) => textIn(text!).slice(numberIn(start!), end === undefined ? undefined : numberIn(end)),
  equals_exact: (a, b) => textIn(a!) === textIn(b!),
  regex_test: (text, pattern) => !!matchIn(textIn(text!), textIn(pattern!)),
  regex_match(text, pattern, group = 0) {
    const found = matchIn(textIn(text!), textIn(pattern!))
    if (!found) return ''
    if (!(numberIn(group) in found)) fail(`The pattern has no group ${textOf(group)}`)
    return found[numberIn(group)] ?? ''
  },
  to_text: value => textOf(value!),
  to_number: (text, fallback) => toNumber(textIn(text!), fallback as number | undefined),
  position: (x, y, from = '') => position([numberIn(x!), numberIn(y!)], textIn(from)),
  get_x: pos => numbersOf(need(pos!, 'position'))[0],
  get_y: pos => numbersOf(need(pos!, 'position'))[1],
  distance(a, b) {
    samePlace(need(a!, 'position'), need(b!, 'position'))
    const [from, to] = [numbersOf(a!), numbersOf(b!)]
    return Math.hypot(from[0] - to[0], from[1] - to[1])
  },
  region: (left, top, right, bottom, from = '') => region([left!, top!, right!, bottom!].map(numberIn), textIn(from)),
  area_around_point(pos, radius, radiusY = radius!) {
    const { numbers: [x, y], from } = need<Vector>(pos!, 'position') as Vector & { numbers: [number, number] }
    const [wide, high] = [numberIn(radius!), numberIn(radiusY)]
    return region([x - wide, y - high, x + wide, y + high], from)
  },
  set_sides(area, ...changes) {
    const numbers = [...numbersOf(need(area!, 'region'))]
    for (let at = 0; at < changes.length; at += 2) numbers[placeIn(numbers, numberIn(changes[at]!))] = numberIn(changes[at + 1]!)
    return region(numbers, (area as Vector).from)
  },
  center(area) {
    const [left, top, right, bottom] = numbersOf(need(area!, 'region'))
    return position([(left + right) / 2, (top + bottom) / 2], (area as Vector).from)
  },
  width: area => numbersOf(need(area!, 'region'))[2] - numbersOf(area!)[0],
  height: area => numbersOf(need(area!, 'region'))[3] - numbersOf(area!)[1],
  random_point(area) {
    const [left, top, right, bottom] = numbersOf(need(area!, 'region')).map(Math.ceil) as [number, number, number, number]
    const inside = (from: number, to: number) => from + Math.floor(Math.random() * Math.max(1, to - from))
    return position([inside(left, right), inside(top, bottom)], (area as Vector).from)
  },
  contains_point(area, pos) {
    samePlace(need(area!, 'region'), need(pos!, 'position'))
    const [left, top, right, bottom] = numbersOf(area!)
    const [x, y] = numbersOf(pos!)
    return x >= left && x < right && y >= top && y < bottom
  },
  red: color => partOfColor(color!, 1),
  green: color => partOfColor(color!, 3),
  blue: color => partOfColor(color!, 5),
  push: (list, item) => [...listIn(list!), item!],
  set_at: (list, index, item) => listIn(list!).with(placeIn(listIn(list!), numberIn(index!)), item!),
  remove_at: (list, index) => listIn(list!).toSpliced(placeIn(listIn(list!), numberIn(index!)), 1),
  includes: (list, item) => listIn(list!).some(other => isEqual(other, item!)),
  join: (list, separator) => listIn(list!).map(textOf).join(textIn(separator!)),
  split: (text, separator) => textIn(text!).split(textIn(separator!)),
  now: () => Date.now(),
  hour: () => new Date().getHours(),
  minute: () => new Date().getMinutes(),
  weekday: () => new Date().getDay()
}

export function evaluateValue(value: Value, variableOf: (id: string) => Result | undefined): Result {
  const get = (inner: Value) => evaluateValue(inner, variableOf)
  switch (value.kind) {
    case 'literal': return resultOf(value.value)
    case 'variable': return variableOf(value.variableId) ?? fail('A variable has no value')
    case 'operation': return operate(value.operator, value.operands, get)
    case 'call': {
      const { function: name, args } = value
      if (name === 'list' || args.some(isSpread)) return spread(name, args, get)
      const call = Object.hasOwn(CALLS, name) ? CALLS[name] : undefined
      if (!call) fail(`Only a running flow knows ${name}()`)
      return call!(...args.map(get))
    }
    default: return fail('This isn\'t finished')
  }
}

function spread(name: string, args: Value[], get: (value: Value) => Result): Result {
  const vectors: Vector[] = []
  const items = args.flatMap((arg): Result[] => {
    if (arg.kind !== 'call' || !isSpread(arg)) return [get(arg)]
    const inner = get(arg.args[0]!)
    if (Array.isArray(inner)) return inner
    if (!isVector(inner)) return fail(`... can't be used with ${TYPE_NAMES[typeOf(inner)]}`)
    vectors.push(inner)
    return inner.numbers
  })
  if (name === 'list') return items
  return { type: name as Vector['type'], numbers: items.map(numberIn), from: sameOrigin(vectors) }
}

function operate(operator: string, [left, right]: Value[], get: (value: Value) => Result): Result {
  if (operator === '&&' || operator === '||') {
    const first = need<boolean>(get(left!), 'boolean')
    return first === (operator === '||') ? first : need<boolean>(get(right!), 'boolean')
  }
  const a = get(left!)
  if (!right) return operator === '!' ? !need<boolean>(a, 'boolean') : calculate('*', a, -1)
  const b = get(right)
  const words = () => [textIn(a).toLowerCase(), textIn(b).toLowerCase()] as const
  switch (operator) {
    case '[]': {
      const items = isVector(a) ? a.numbers : listIn(a)
      return items[placeIn(items, numberIn(b))]!
    }
    case '==': return isEqual(a, b)
    case '!=': return !isEqual(a, b)
    case '<': return numberIn(a) < numberIn(b)
    case '<=': return numberIn(a) <= numberIn(b)
    case '>': return numberIn(a) > numberIn(b)
    case '>=': return numberIn(a) >= numberIn(b)
    case '%': return numberIn(b) === 0 ? fail('This divides by zero') : numberIn(a) % numberIn(b)
    case 'contains': return words()[0].includes(words()[1])
    case 'startsWith': return words()[0].startsWith(words()[1])
    case 'endsWith': return words()[0].endsWith(words()[1])
    default: return calculate(operator, a, b)
  }
}

// Throws a FormulaError for a mistake in the text, and an EvaluateError for one that these values make.
export function evaluate(text: string, variables: readonly Variable[], wanted: FormulaType = 'any', current: Values = {}): Result {
  const byId = new Map(variables.map(variable => [variable.id, variable]))
  return need(evaluateValue(toValue(text, variables, wanted), (id) => {
    const variable = byId.get(id)
    return variable && valueOf(variable, current)
  }), wanted)
}
