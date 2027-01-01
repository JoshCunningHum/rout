// Turns the text of a formula into a tree. See docs/design/values.md.

export interface Span {
  start: number
  end: number
}

export type Expression = Span & (
  | { kind: 'literal', type: 'text' | 'number' | 'boolean' | 'color', value: string | number | boolean }
  // `{1, 2}` is a list, and `[1, 2]` a position or region. Right after a value, [ ] is an index instead.
  | { kind: 'list', items: Expression[], inBraces: boolean }
  // `...value`, only directly in a list.
  | { kind: 'spread', value: Expression }
  // `{'hp': 50}`. Each item is a pair or a spread. `{}` and `{...$value}` are a list here, since only the check knows better.
  | { kind: 'dictionary', items: Expression[] }
  | { kind: 'pair', key: Expression, value: Expression }
  | { kind: 'variable', name: string }
  | { kind: 'call', name: string, args: Expression[] }
  | { kind: 'unary', operator: string, operand: Expression }
  | { kind: 'binary', operator: string, left: Expression, right: Expression }
  // `$stats.hp` is the same as `$stats['hp']`.
  | { kind: 'index', list: Expression, index: Expression, isDot?: boolean }
)

// A position or region.
export const isNumbers = (expression: Expression): expression is Expression & { kind: 'list', inBraces: false } => expression.kind === 'list' && !expression.inBraces
// `{}`, or only `...` in it: a list or a dictionary.
export const isOpen = (expression: Expression): expression is Expression & { kind: 'list' } =>
  expression.kind === 'list' && expression.inBraces && expression.items.every(({ kind }) => kind === 'spread')

export class FormulaError extends Error {
  constructor(message: string, readonly span: Span) {
    super(message)
  }
}

type TokenKind = 'number' | 'text' | 'color' | 'variable' | 'word' | 'symbol'

interface Token<Kind = TokenKind | 'end'> extends Span {
  kind: Kind
  text: string
}

const TOKENS: [TokenKind, RegExp][] = [
  ['number', /(?:\d+(?:\.\d+)?|\.\d+)/y],
  // No escapes, so patterns and paths can be written as they are: '\d+'.
  ['text', /'[^']*'|"[^"]*"/y],
  ['color', /#[\da-f]{6}\b/iy],
  ['variable', /\$[a-z_]\w*/iy],
  ['word', /[a-z_]\w*/iy],
  ['symbol', /\.\.\.|&&|\|\||==|!=|<=|>=|[-+*/%<>!()[\]{},:.]/y]
]

// What people type out of habit, and what it should be.
const MISTAKES: [RegExp, string][] = [
  [/=/y, 'Use == to compare'],
  [/&/y, 'Use && for "and"'],
  [/\|/y, 'Use || for "or"'],
  [/['"]/y, 'This text has no closing quote'],
  [/#/y, 'A color looks like #ff8800'],
  [/\$/y, 'A variable\'s name goes right after $']
]

function matchAt(pattern: RegExp, text: string, at: number) {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0]
}

// The token that starts right here, if any.
export function tokenAt(text: string, start: number): Token<TokenKind> | undefined {
  for (const [kind, pattern] of TOKENS) {
    const found = matchAt(pattern, text, start)
    if (found) return { kind, text: found, start, end: start + found.length }
  }
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  let at = 0
  while (at < text.length) {
    if (/\s/.test(text[at]!)) {
      at++
      continue
    }
    const start = at
    const token = tokenAt(text, start)
    if (token) {
      tokens.push(token)
      at = token.end
    } else {
      const mistake = MISTAKES.find(([pattern]) => matchAt(pattern, text, start))
      throw new FormulaError(mistake?.[1] ?? `${text[start]} doesn't belong here`, { start, end: start + 1 })
    }
  }
  tokens.push({ kind: 'end', text: '', start: text.length, end: text.length })
  return tokens
}

export const WORD_OPERATORS = ['contains', 'startsWith', 'endsWith']

// Loosest first. Operators in one row are worked out from left to right.
export const LEVELS = [
  ['||'],
  ['&&'],
  ['==', '!=', '<', '<=', '>', '>=', ...WORD_OPERATORS],
  ['+', '-'],
  ['*', '/', '%']
]
export const COMPARISONS = 2

// Far more than anyone types, and it keeps a pasted `((((…` from overflowing the stack.
const MAX_DEPTH = 200

// Nothing when there is a mistake in it.
export function tryParse(text: string): Expression | undefined {
  try {
    return parseFormula(text)
  } catch (error) {
    if (error instanceof FormulaError) return
    throw error
  }
}

export const parseFormula = (text: string) => parse(text, false)

// `'hp': 50`, as a dictionary with only that in it.
export const parsePair = (text: string) => parse(text, true)

function parse(text: string, isPair: boolean): Expression {
  const tokens = tokenize(text)
  let position = 0
  let depth = 0

  const peek = () => tokens[position]!
  const next = () => tokens[position++]!
  const isNext = (symbol: string) => peek().kind === 'symbol' && peek().text === symbol

  function expect(symbol: string, message: string) {
    if (peek().text !== symbol || peek().kind !== 'symbol') throw new FormulaError(message, peek())
    return next()
  }

  function binary(level: number): Expression {
    const operators = LEVELS[level]
    if (!operators) return unary()

    let left = binary(level + 1)
    let compared = false
    while ((peek().kind === 'symbol' || peek().kind === 'word') && operators.includes(peek().text)) {
      if (level === COMPARISONS && compared) throw new FormulaError('Compare two things at a time, and join them with &&', peek())
      compared = true
      const operator = next().text
      const right = binary(level + 1)
      left = { kind: 'binary', operator, left, right, start: left.start, end: right.end }
    }
    return left
  }

  function unary(): Expression {
    if (++depth > MAX_DEPTH) throw new FormulaError('This is nested too deeply', peek())
    const token = peek()
    let result: Expression
    if (token.kind === 'symbol' && (token.text === '!' || token.text === '-')) {
      next()
      const operand = unary()
      result = { kind: 'unary', operator: token.text, operand, start: token.start, end: operand.end }
    } else {
      result = indexed()
    }
    depth--
    return result
  }

  function indexed(): Expression {
    let value = primary()
    while (isNext('[') || isNext('.')) {
      if (next().text === '.') {
        const key = next()
        if (key.kind === 'variable') throw new FormulaError(`Use [${key.text}] for a key that is in a variable`, key)
        if (key.kind !== 'word') throw new FormulaError('A key goes right after the dot. Use [ ] for one that isn\'t a plain name', key)
        const index: Expression = { kind: 'literal', type: 'text', value: key.text, start: key.start, end: key.end }
        value = { kind: 'index', list: value, index, isDot: true, start: value.start, end: key.end }
        continue
      }
      const index = binary(0)
      const { end } = expect(']', 'A ] is missing')
      value = { kind: 'index', list: value, index, start: value.start, end }
    }
    return value
  }

  function item(): Expression {
    if (!isNext('...')) return binary(0)
    const { start } = next()
    const value = binary(0)
    return { kind: 'spread', value, start, end: value.end }
  }

  function pairAfter(key: Expression): Expression {
    next()
    const value = binary(0)
    return { kind: 'pair', key, value, start: key.start, end: value.end }
  }

  function itemInBraces(): Expression {
    const first = item()
    return isNext(':') && first.kind !== 'spread' ? pairAfter(first) : first
  }

  function listUntil(symbol: string, read: () => Expression) {
    const items: Expression[] = []
    if (peek().text !== symbol) {
      do items.push(read())
      while (isNext(',') && next())
    }
    return { items, end: expect(symbol, `A ${symbol} is missing`).end }
  }

  function primary(): Expression {
    const token = next()
    const { start, end } = token
    switch (token.kind) {
      case 'number': return { kind: 'literal', type: 'number', value: Number(token.text), start, end }
      case 'text': return { kind: 'literal', type: 'text', value: token.text.slice(1, -1), start, end }
      case 'color': return { kind: 'literal', type: 'color', value: token.text, start, end }
      case 'variable': return { kind: 'variable', name: token.text.slice(1), start, end }
      case 'word': {
        if (token.text === 'true' || token.text === 'false') {
          return { kind: 'literal', type: 'boolean', value: token.text === 'true', start, end }
        }
        if (isNext('(')) {
          next()
          const { items, end } = listUntil(')', () => binary(0))
          return { kind: 'call', name: token.text, args: items, start, end }
        }
        throw new FormulaError(`Use $${token.text} for a variable, or '${token.text}' for text`, token)
      }
      case 'symbol':
        if (token.text === '(') {
          const inner = binary(0)
          const { end } = expect(')', 'A ) is missing')
          return { ...inner, start, end }
        }
        if (token.text === '[' || token.text === '{') {
          const inBraces = token.text === '{'
          const { items, end } = listUntil(inBraces ? '}' : ']', inBraces ? itemInBraces : item)
          if (items.some(({ kind }) => kind === 'pair')) {
            const loose = items.find(({ kind }) => kind !== 'pair' && kind !== 'spread')
            if (loose) throw new FormulaError('This needs a key too, such as \'hp\': 50', loose)
            return { kind: 'dictionary', items, start, end }
          }
          return { kind: 'list', items, inBraces, start, end }
        }
    }
    position--
    if (token.text === '...') throw new FormulaError('... only works in [ ] and { }, such as [...$pos, 100, 50]', token)
    throw new FormulaError(token.kind === 'end' ? 'Something is missing at the end' : `Something is missing before ${token.text}`, token)
  }

  let result = binary(0)
  if (isPair) {
    if (!isNext(':')) throw new FormulaError('Write it as a key and a value, such as \'hp\': 50', result)
    const pair = pairAfter(result)
    if (isNext(',')) throw new FormulaError('Each pair goes on a line of its own, without a comma', peek())
    result = { kind: 'dictionary', items: [pair], start: pair.start, end: pair.end }
  }
  const rest = peek()
  if (rest.kind !== 'end') throw new FormulaError(`Something is missing before ${rest.text}, such as && or +`, rest)
  return result
}
