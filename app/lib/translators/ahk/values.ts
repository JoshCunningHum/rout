import type { Shared } from '~/lib/analyzer/program'
import { isSpread } from '~/lib/analyzer/values'
import { FUNCTIONS, paramAt, type FormulaType } from '~/lib/formula/functions'
import { splitKeys } from '~/lib/keys'
import { fromOrigin } from '~/lib/nodes/coordinates'
import type { Condition, LiteralValue, TextMatch, Value, ValueType, Variable, WindowMatch } from '~/types/space'
import { hotkeyOf, unknownKeys } from './keys'
import { quoted } from './text'

// Trees as AHK expressions. Where AHK works another way, `RoutValue` in runtime/values.ahk does it.

// How tightly an expression holds together, loosest first.
const enum Level { Loose, Or, And, Equals, Compare, Join, Add, Multiply, Unary, Whole }

interface Code {
  text: string
  level: Level
}

const whole = (text: string): Code => ({ text, level: Level.Whole })
const inside = ({ text, level }: Code, least: Level) => level < least ? `(${text})` : text

const JOINED: Record<string, Level> = {
  '||': Level.Or, '&&': Level.And, '<': Level.Compare, '<=': Level.Compare, '>': Level.Compare, '>=': Level.Compare
}
const CALCULATED: Record<string, { level: Level, name: string }> = {
  '+': { level: Level.Add, name: 'Add' },
  '-': { level: Level.Add, name: 'Subtract' },
  '*': { level: Level.Multiply, name: 'Multiply' },
  '/': { level: Level.Multiply, name: 'Divide' }
}
const FINDS: Record<string, string> = { contains: 'Contains', startsWith: 'StartsWith', endsWith: 'EndsWith' }

// Functions that AHK has itself, or that are named differently in the runtime. The others have the same name
// in `RoutValue`: `regex_test` is `RegexTest`.
const CALLS: Record<string, (args: string[]) => string> = {
  round: ([n]) => `Round(${n})`,
  floor: ([n]) => `Floor(${n})`,
  ceil: ([n]) => `Ceil(${n})`,
  abs: ([n]) => `Abs(${n})`,
  min: args => `Min(${args.join(', ')})`,
  max: args => `Max(${args.join(', ')})`,
  upper: ([text]) => `StrUpper(${text})`,
  lower: ([text]) => `StrLower(${text})`,
  trim: ([text]) => `Trim(${text}, " \`t\`r\`n")`,
  equals_exact: ([a, b]) => `RoutValue.Equal(${a}, ${b}, true)`,
  to_text: ([value]) => `RoutValue.Text(${value})`,
  position: args => `RoutPosition(${args.join(', ')})`,
  region: args => `RoutRegion(${args.join(', ')})`,
  list: args => `[${args.join(', ')}]`,
  get_x: ([position]) => `${position}.x`,
  get_y: ([position]) => `${position}.y`,
  red: ([color]) => `RoutValue.PartOfColor(${color}, 1)`,
  green: ([color]) => `RoutValue.PartOfColor(${color}, 2)`,
  blue: ([color]) => `RoutValue.PartOfColor(${color}, 3)`,
  mouse_position: () => 'RoutScreen.Mouse()',
  pixel_color: ([position]) => `RoutScreen.PixelColor(${position})`,
  key_down: ([key]) => `RoutInput.IsHeld(RoutInput.KeyOf(${key}))`,
  active_window_title: () => 'RoutScreen.Title()',
  active_window_exe: () => 'RoutScreen.Program()',
  hour: () => 'Integer(A_Hour)',
  minute: () => 'Integer(A_Min)',
  weekday: () => '(A_WDay - 1)'
}
const inRuntime = (name: string) => `RoutValue.${name.replace(/(?:^|_)(.)/g, (_, letter: string) => letter.toUpperCase())}`

// AHK reads whole numbers as 64 bits, and larger ones only with a decimal point.
function numberText(value: number): string {
  const text = String(value)
  return Number.isInteger(value) && !Number.isSafeInteger(value) && !text.includes('e') ? `${text}.0` : text
}

// Plain values, also those a variable starts with. In a list, true and false have to be told from 1 and 0.
export function literalCode(value: LiteralValue, isInList = false): string {
  if (typeof value === 'number') return numberText(value)
  if (typeof value === 'boolean') return isInList ? `RoutValue.Truth(${value})` : String(value)
  if (typeof value === 'string') return quoted(value)
  if (Array.isArray(value)) return `[${value.map(item => literalCode(item, true)).join(', ')}]`
  if ('entries' in value) return `RoutDictionary(${value.entries.flatMap(([key, item]) => [literalCode(key), literalCode(item, true)]).join(', ')})`
  const from = quoted(fromOrigin(value.origin) || 'window')
  return 'x' in value
    ? `RoutPosition(${value.x}, ${value.y}, ${from})`
    : `RoutRegion(${value.left}, ${value.top}, ${value.right}, ${value.bottom}, ${from})`
}

// What a variable of this type keeps. The types of a dictionary's values are only known for sure in the script.
export function keptCode(code: string, { type, values }: Pick<Variable, 'type' | 'values'>): string {
  if (type === 'position' || type === 'region') return `RoutValue.Settled(${code})`
  return type === 'dictionary' && values?.length ? `RoutValue.NeedValues(${code}, [${values.map(quoted).join(', ')}])` : code
}

export const matchCode = ({ compare, text, matchCase }: TextMatch) => `["${compare}", ${quoted(text)}, ${matchCase}]`

// For `RoutScreen.IsActive`. A part without a text is as good as missing.
export function windowsCode(windows: readonly WindowMatch[]): string {
  const rows = windows
    .map(window => (['title', 'exe', 'class'] as const).flatMap(part => window[part]?.text ? [`${part}: ${matchCode(window[part])}`] : []))
    .filter(parts => parts.length)
  return `[${rows.map(parts => `{ ${parts.join(', ')} }`).join(', ')}]`
}

// Puts something around the variables and calls of a condition, so the log can say what they were.
export type Watch = (value: Value, code: string, type: FormulaType) => string

const MAKES = ['list', 'dictionary', 'pair', 'position', 'region']

export type Writer = ReturnType<typeof createWriter>

// `names` has how each variable is reached, such as `this.v_health`.
// `isSeen` writes whether a watch sees something, which only the guards of a space ask.
export function createWriter(variables: readonly Variable[], names: ReadonlyMap<string, string>, isSeen?: (nodeId: string, output: string) => string) {
  const types = new Map<string, FormulaType>(variables.map(({ id, type }) => [id, type]))

  // Shared values are worked out the first time they are needed, in a variable of the method.
  function withShared(shared: readonly Shared[], watch?: Watch) {
    const local = new Map(shared.map((one, index) => [one.id, { ...one, name: `shared${index + 1}` }]))

    function typeOf(value: Value): FormulaType {
      switch (value.kind) {
        case 'literal': return value.type
        case 'variable': {
          const one = local.get(value.variableId)
          return one ? typeOf(one.value) : types.get(value.variableId) ?? 'any'
        }
        case 'call':
          if (value.function === 'set_from') return typeOf(value.args[0]!)
          return value.function === 'list' || value.function === 'dictionary' ? value.function : FUNCTIONS[value.function]?.result ?? 'any'
        case 'operation': return typeOfOperation(value.operator, value.operands.map(typeOf))
        default: return 'any'
      }
    }

    // Like lib/formula/check.ts, but what is made from something unknown stays unknown.
    function typeOfOperation(operator: string, [a, b]: FormulaType[]): FormulaType {
      if (operator === '[]') return a === 'position' || a === 'region' ? 'number' : 'any'
      if (operator === '%') return 'number'
      if (operator === '-' && !b) return a!
      if (!(operator in CALCULATED)) return 'boolean'
      if (operator === '+' && (a === 'text' || b === 'text')) return 'text'
      const vector = [a, b].find(type => type === 'position' || type === 'region')
      return vector ?? (a === 'any' || b === 'any' ? 'any' : 'number')
    }

    // As the type that is needed. `any` is what a list can hold.
    function write(value: Value, wanted: FormulaType = typeOf(value)): Code {
      const type = typeOf(value)
      const isWatched = watch && (value.kind === 'variable' || (value.kind === 'call' && !isSpread(value) && !MAKES.includes(value.function)))
      const code = isWatched ? whole(watch(value, writeOpen(value).text, type)) : writeOpen(value)
      if (type === 'boolean' && wanted === 'any') return whole(`RoutValue.Truth(${code.text})`)
      if (type === 'any' && wanted !== 'any') return whole(`RoutValue.Need(${code.text}, "${wanted}")`)
      return code
    }

    function writeOpen(value: Value): Code {
      switch (value.kind) {
        case 'literal': {
          const text = literalCode(value.value)
          return { text, level: text.startsWith('-') ? Level.Unary : Level.Whole }
        }
        case 'variable': {
          const one = local.get(value.variableId)
          if (!one) return whole(names.get(value.variableId)!)
          return whole(`(IsSet(${one.name}) ? ${one.name} : (${one.name} := ${write(one.value).text}))`)
        }
        case 'call': return callCode(value.function, value.args)
        case 'operation': return operationCode(value.operator, value.operands)
        default: throw new Error(`A ${value.kind} can't be translated`)
      }
    }

    function callCode(name: string, args: Value[]): Code {
      const [first] = args
      // A key that is known already doesn't have to be read each time.
      if (name === 'key_down' && first?.kind === 'literal') {
        const keys = String(first.value)
        if (splitKeys(keys).length === 1 && !unknownKeys(keys).length) return whole(`RoutInput.IsHeld(${quoted(hotkeyOf(splitKeys(keys)[0]!))})`)
      }
      if (name === 'dictionary') return dictionaryCode(args)
      if (args.some(isSpread)) return spreadCode(name, args)
      const definition = FUNCTIONS[name]
      const texts = args.map((arg, index) => {
        const wanted = (definition && paramAt(definition, index)?.types) ?? ['any']
        return write(arg, wanted.length === 1 ? wanted[0] : 'any').text
      })
      const own = CALLS[name]
      return whole(own ? own(name.startsWith('get_') ? [`(${texts[0]})`] : texts) : `${inRuntime(name)}(${texts.join(', ')})`)
    }

    // `[1, 2, ...$pos]`: what is between two of them is a list of its own.
    function spreadCode(name: string, args: Value[]): Code {
      const parts: (string | string[])[] = []
      for (const arg of args) {
        const last = parts.at(-1)
        if (arg.kind === 'call' && isSpread(arg)) parts.push(write(arg.args[0]!).text)
        else if (Array.isArray(last)) last.push(write(arg, name === 'list' ? 'any' : 'number').text)
        else parts.push([write(arg, name === 'list' ? 'any' : 'number').text])
      }
      return whole(`RoutValue.Spread(${[quoted(name), ...parts.map(part => Array.isArray(part) ? `[${part.join(', ')}]` : part)].join(', ')})`)
    }

    // `{...$stats, 'hp': 50}`: what is between two spreads is a dictionary of its own.
    function dictionaryCode(args: Value[]): Code {
      const parts: (string | string[])[] = []
      for (const arg of args as Extract<Value, { kind: 'call' }>[]) {
        const last = parts.at(-1)
        const [first, second] = arg.args as [Value, Value]
        if (isSpread(arg)) {
          parts.push(write(first, 'dictionary').text)
          continue
        }
        const pair = [write(first, 'any').text, write(second, 'any').text]
        if (Array.isArray(last)) last.push(...pair)
        else parts.push(pair)
      }
      const texts = parts.map(part => Array.isArray(part) ? `RoutDictionary(${part.join(', ')})` : part)
      return whole(texts.length > 1 ? `RoutValue.Merge(${texts.join(', ')})` : texts[0] ?? 'RoutDictionary()')
    }

    function binary(operator: string, level: Level, left: Code, right: Code, isChain = true): Code {
      return { text: `${inside(left, isChain ? level : level + 1)} ${operator} ${inside(right, level + 1)}`, level }
    }

    const asText = (value: Value): Code => typeOf(value) === 'text' ? write(value) : whole(`RoutValue.Text(${write(value, 'any').text})`)

    function equalCode(left: Value, right: Value, matchCase: boolean): Code {
      const [a, b] = [typeOf(left), typeOf(right)]
      if (a === b && (a === 'number' || a === 'boolean')) return binary('=', Level.Equals, write(left), write(right), false)
      return whole(`RoutValue.Equal(${write(left, 'any').text}, ${write(right, 'any').text}${matchCase ? ', true' : ''})`)
    }

    const negated = (code: Code): Code => ({ text: `!${inside(code, Level.Whole)}`, level: Level.Unary })

    function operationCode(operator: string, operands: Value[], matchCase = false): Code {
      const [left, right] = operands as [Value, Value]
      if (operator === '!') return negated(write(left, 'boolean'))
      if (operator === '-' && !right) {
        return typeOf(left) === 'number'
          ? { text: `-${inside(write(left), Level.Whole)}`, level: Level.Unary }
          : whole(`RoutValue.Negate(${write(left).text})`)
      }
      if (operator === '[]') {
        // Of something unknown, the script finds out whether it has places or keys.
        const isPlace = ['list', 'position', 'region'].includes(typeOf(left))
        return whole(`RoutValue.At(${write(left).text}, ${write(right, isPlace ? 'number' : 'any').text})`)
      }
      if (operator === '==') return equalCode(left, right, matchCase)
      if (operator === '!=') return negated(equalCode(left, right, matchCase))
      if (operator === '%') return whole(`Mod(${write(left, 'number').text}, ${write(right, 'number').text})`)
      if (operator === 'notContains') return negated(operationCode('contains', operands, matchCase))
      if (operator in FINDS) return whole(`RoutValue.${FINDS[operator]}(${write(left, 'text').text}, ${write(right, 'text').text}${matchCase ? ', true' : ''})`)
      if (operator in JOINED) {
        const level = JOINED[operator]!
        const wanted: ValueType = level === Level.Compare ? 'number' : 'boolean'
        return binary(operator, level, write(left, wanted), write(right, wanted), level !== Level.Compare)
      }
      const { level, name } = CALCULATED[operator]!
      const [a, b] = [typeOf(left), typeOf(right)]
      if (a === 'number' && b === 'number') return binary(operator, level, write(left), write(right))
      if (operator === '+' && (a === 'text' || b === 'text')) return binary('.', Level.Join, asText(left), asText(right))
      return whole(`RoutValue.${name}(${write(left).text}, ${write(right).text})`)
    }

    function conditionCode(condition: Condition): Code {
      switch (condition.kind) {
        case 'formula': return write(condition.value, 'boolean')
        case 'onScreen': return whole(isSeen!(condition.nodeId, condition.output))
        case 'activeWindow': return whole(`RoutScreen.IsActive(${windowsCode(condition.windows)})`)
        case 'compare': return operationCode(condition.operator, [condition.left, condition.right], condition.matchCase)
        case 'group': {
          const isAll = condition.match === 'all'
          const parts = condition.conditions.map(conditionCode)
          const joined = parts.length === 1
            ? parts[0]!
            : { text: parts.map(part => inside(part, isAll ? Level.And : Level.Or)).join(isAll ? ' && ' : ' || '), level: isAll ? Level.And : Level.Or }
          return condition.match === 'none' ? negated(joined) : joined
        }
      }
    }

    return {
      typeOf,
      value: (value: Value, wanted?: FormulaType) => write(value, wanted).text,
      condition: (condition: Condition) => conditionCode(condition).text,
      // Part of a longer condition.
      partOfAll: (condition: Condition) => inside(conditionCode(condition), Level.And)
    }
  }

  return { ...withShared([]), withShared }
}
