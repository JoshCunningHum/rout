import type { Variable } from '~/types/space'
import { signature } from './check'
import { FUNCTIONS } from './functions'
import { WORD_OPERATORS } from './parse'

export interface Suggestion {
  label: string
  // What replaces the word, and where the cursor goes in it.
  insert: string
  cursor: number
  type: string
}

export interface Suggestions {
  // The word being typed.
  start: number
  end: number
  items: Suggestion[]
}

const LIMIT = 8

const WORDS: Suggestion[] = [
  ...WORD_OPERATORS.map(word => ({ label: word, insert: word, cursor: word.length, type: 'operator' })),
  ...['true', 'false'].map(word => ({ label: word, insert: word, cursor: word.length, type: 'boolean' }))
]

// `$` lists the variables, letters the functions and words such as `contains`. Null inside
// quotes, or when the word is finished.
export function suggest(text: string, caret: number, variables: Pick<Variable, 'name' | 'type'>[]): Suggestions | null {
  const before = text.slice(0, caret)
  const word = /(?:\$\w*|[a-z_]\w*)$/i.exec(before.replace(/'[^']*'|"[^"]*"/g, quoted => ' '.repeat(quoted.length)))?.[0]
  if (!word || /['"]/.test(before.replace(/'[^']*'|"[^"]*"/g, '')) || /\w/.test(text[caret] ?? '')) return null

  const search = word.replace('$', '').toLowerCase()
  const items: Suggestion[] = word.startsWith('$')
    ? variables.map(({ name, type }) => ({ label: `$${name}`, insert: `$${name}`, cursor: name.length + 1, type }))
    : [...WORDS, ...Object.entries(FUNCTIONS).map(([name, { params, result }]) => ({
        label: signature(name),
        insert: `${name}()`,
        cursor: name.length + (params.length ? 1 : 2),
        type: result
      }))]
  // Enter should then finish the field, not turn `$low` into `$low_threshold`.
  if (items.some(({ insert }) => insert === word)) return null
  const matches = items
    .filter(({ insert }) => insert.toLowerCase().includes(search))
    .sort((a, b) => Number(rank(b, search)) - Number(rank(a, search)))
    .slice(0, LIMIT)
  return matches.length ? { start: caret - word.length, end: caret, items: matches } : null
}

function rank({ insert }: Suggestion, search: string) {
  return insert.replace('$', '').toLowerCase().startsWith(search)
}
