import { EvaluateError, evaluate, lineError, literalOf, type LineError } from '~/lib/formula/evaluate'
import { FormulaError, parseFormula, type Expression, type Span } from '~/lib/formula/parse'
import type { LiteralValue } from '~/types/space'
import { literalText } from './variables'

// What a list starts with, one item per line, each written as in a formula: `true`, `5`, `'text'` or `{1, 2}`.

export const itemsText = (items: LiteralValue[]) => items.map(item => literalText(item)).join('\n')

// Nothing that is worked out, since the list would only keep the result.
function isPlain(expression: Expression): boolean {
  switch (expression.kind) {
    case 'literal': return true
    case 'unary': return expression.operator === '-' && expression.operand.kind === 'literal' && expression.operand.type === 'number'
    case 'list':
    case 'dictionary': return expression.items.every(isPlain)
    case 'pair': return isPlain(expression.key) && isPlain(expression.value)
    case 'call': return ['position', 'region'].includes(expression.name) && expression.args.every(isPlain)
    default: return false
  }
}

// Empty lines don't count.
export function readItems(text: string): { items: LiteralValue[] } | { problem: LineError } {
  const items: LiteralValue[] = []
  for (const [index, line] of text.split('\n').entries()) {
    const written = line.trim()
    if (!written) continue
    const wrong = (why: string, span?: Span) => ({ problem: lineError(why, index, line, span) })
    // Most likely a text.
    if (/^[\p{L}_][\p{L}\p{N}_\s]*$/u.test(written) && !/^(true|false)$/.test(written)) return wrong(`Put text in quotes, as '${written}'`)
    try {
      if (!isPlain(parseFormula(line))) return wrong('Only plain values, such as true, 5, \'text\' or {1, 2}')
      items.push(literalOf(evaluate(line, [])))
    } catch (error) {
      if (error instanceof FormulaError) return wrong(error.message, error.span)
      if (error instanceof EvaluateError) return wrong(error.message)
      throw error
    }
  }
  return { items }
}
