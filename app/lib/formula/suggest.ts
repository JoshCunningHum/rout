import { typeLabel } from '~/lib/nodes/variables'
import type { Variable } from '~/types/space'
import { signature, typedSignature } from './check'
import { FUNCTIONS } from './functions'
import { parsePair, FormulaError, WORD_OPERATORS, type Expression } from './parse'

export interface FormulaHelp {
  title: string
  // What it gives.
  type: string
  description: string
  example: string
}

export interface Suggestion {
  label: string
  // What replaces the word, and where the cursor goes in it.
  insert: string
  cursor: number
  type: string
  // What it does. Not for variables.
  help?: FormulaHelp
}

export interface Suggestions {
  // The word being typed.
  start: number
  end: number
  items: Suggestion[]
}

const LIMIT = 8

const OPERATOR_HELP: Record<string, string> = {
  contains: 'Whether the first text has the second one in it.',
  startsWith: 'Whether the first text starts with the second one.',
  endsWith: 'Whether the first text ends with the second one.'
}

const WORDS: Suggestion[] = [
  ...WORD_OPERATORS.map(word => ({
    label: word,
    insert: word,
    cursor: word.length,
    type: 'operator',
    help: {
      title: `text ${word} text`,
      type: 'boolean',
      description: `${OPERATOR_HELP[word]} It ignores upper and lower case.`,
      example: `active_window_title() ${word} 'Ranked'`
    }
  })),
  ...['true', 'false'].map(word => ({ label: word, insert: word, cursor: word.length, type: 'boolean' }))
]

export function functionHelp(name: string): FormulaHelp {
  const { result, description, example } = FUNCTIONS[name]!
  return { title: typedSignature(name), type: result, description, example }
}

type Suggested = Pick<Variable, 'name' | 'type' | 'values'> & { initial?: Variable['initial'] }

function pairOf(line: string): { key: Expression, value: Expression } | undefined {
  try {
    const pair = parsePair(line)
    return pair.kind === 'dictionary' && pair.items[0]?.kind === 'pair' ? pair.items[0] : undefined
  } catch (error) {
    if (error instanceof FormulaError) return
    throw error
  }
}

// The keys a dictionary starts with, as far as they can go after a dot. A flow can add others.
function keysOf({ initial, values }: Suggested): Suggestion[] {
  if (typeof initial !== 'object' || !('kind' in initial)) return []
  return initial.text.split('\n').flatMap((line) => {
    const pair = pairOf(line)
    if (pair?.key.kind !== 'literal' || pair.key.type !== 'text' || !/^[a-z_]\w*$/i.test(String(pair.key.value))) return []
    const key = String(pair.key.value)
    const type = pair.value.kind === 'literal' ? pair.value.type : values?.length === 1 ? values[0]! : 'any'
    return { label: key, insert: key, cursor: key.length, type }
  })
}

// `$` lists the variables, letters the functions and words such as `contains`. Null inside
// quotes, or when the word is finished. After `$stats.`, it lists keys.
export function suggest(text: string, caret: number, variables: Suggested[]): Suggestions | null {
  const before = text.slice(0, caret)
  const code = before.replace(/'[^']*'|"[^"]*"/g, quoted => ' '.repeat(quoted.length))
  // Not the dots of `...`.
  const key = /(?<!\.)\.\s*([a-z_]\w*)?$/i.exec(code)
  const word = key ? key[1] ?? '' : /(?:\$\w*|[a-z_]\w*)$/i.exec(code)?.[0]
  if (word === undefined || /['"]/.test(before.replace(/'[^']*'|"[^"]*"/g, '')) || /\w/.test(text[caret] ?? '')) return null

  const search = word.replace('$', '').toLowerCase()
  const owner = key && /\$(\w+)\s*$/.exec(code.slice(0, key.index))?.[1]
  const items: Suggestion[] = key
    ? variables.filter(({ name, type }) => name === owner && type === 'dictionary').flatMap(keysOf)
    : word.startsWith('$')
      ? variables.map(({ name, type, values }) => ({ label: `$${name}`, insert: `$${name}`, cursor: name.length + 1, type: typeLabel({ type, values }, type) }))
      : [...WORDS, ...Object.entries(FUNCTIONS).map(([name, { params, result }]) => ({
          label: signature(name),
          insert: `${name}()`,
          cursor: name.length + (params.length ? 1 : 2),
          type: result,
          help: functionHelp(name)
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
