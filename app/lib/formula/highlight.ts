import { WORD_OPERATORS, tokenAt, type Span } from './parse'

// Splits a formula into colored pieces. It never fails: half-typed text is colored as far as it goes.

export type FormulaColor = 'variable' | 'function' | 'operator' | 'text' | 'number' | 'boolean' | 'color' | 'plain'

export interface FormulaPiece extends Span {
  text: string
  color: FormulaColor
}

export function highlight(text: string): FormulaPiece[] {
  const pieces: FormulaPiece[] = []

  function add(end: number, color: FormulaColor) {
    const start = pieces.at(-1)?.end ?? 0
    pieces.push({ start, end, text: text.slice(start, end), color })
  }

  let at = 0
  while (at < text.length) {
    const space = /^\s+/.exec(text.slice(at))?.[0]
    const token = tokenAt(text, at)
    if (space) {
      add(at += space.length, 'plain')
    } else if (token) {
      at = token.end
      // `$stats.true` is a key like any other.
      const isKey = token.kind === 'word' && pieces.findLast(({ text }) => text.trim())?.text === '.'
      add(at, isKey ? 'plain' : token.kind === 'word' ? wordColor(token.text, text.slice(at)) : token.kind === 'symbol' ? symbolColor(token.text) : token.kind)
    } else if (/['"]/.test(text[at]!)) {
      // A quote without its other half: everything after it is still text.
      add(at = text.length, 'text')
    } else {
      add(++at, 'plain')
    }
  }
  return pieces
}

function wordColor(word: string, after: string): FormulaColor {
  if (word === 'true' || word === 'false') return 'boolean'
  if (WORD_OPERATORS.includes(word)) return 'operator'
  return /^\s*\(/.test(after) ? 'function' : 'plain'
}

const symbolColor = (symbol: string): FormulaColor => /^[()[\]{},:.]$/.test(symbol) ? 'plain' : 'operator'

// Splits the pieces further, so that something can start or end at each of these places.
export function cutAt(pieces: FormulaPiece[], places: number[]): FormulaPiece[] {
  return pieces.flatMap((piece) => {
    const inside = [...new Set(places)].filter(at => at > piece.start && at < piece.end).sort((a, b) => a - b)
    const edges = [piece.start, ...inside, piece.end]
    return edges.slice(1).map((end, index) => {
      const start = edges[index]!
      return { ...piece, start, end, text: piece.text.slice(start - piece.start, end - piece.start) }
    })
  })
}
