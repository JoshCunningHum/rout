import { describe, expect, it } from 'vitest'
import { checkFormula } from '~/lib/formula/check'
import { literalOf, startsOf, workedOut, type Dictionary } from '~/lib/formula/evaluate'
import { highlight } from '~/lib/formula/highlight'
import { suggest } from '~/lib/formula/suggest'
import { literalText, typeLabel } from '~/lib/nodes/variables'
import { nodeProblems, startProblem, variableProblems } from '~/lib/nodes/validation'
import { draft } from '~/lib/nodes/values'
import { ahk } from '~/lib/translators/ahk'
import { keptCode } from '~/lib/translators/ahk/values'
import { SCRIPT_SETTINGS } from '~/constants/script-settings'
import { optimize } from '~/lib/analyzer/optimize'
import type { ValueType, Variable } from '~/types/space'
import { log, programOf } from './flow-cases'

const dictionary = (name: string, text: string, values?: ValueType[]): Variable => ({ id: name, name, type: 'dictionary', initial: { kind: 'draft', text }, ...(values && { values }) })
const plain = (name: string, type: ValueType, initial: Variable['initial']): Variable => ({ id: name, name, type, initial })

const variables = [
  plain('n', 'number', 5), plain('title', 'text', 'x'), plain('items', 'list', ['a']), plain('pos', 'position', { x: 1, y: 2, origin: { kind: 'window' } }),
  dictionary('any', ''), dictionary('numbers', '\'hp\': 1', ['number']), dictionary('mixed', '', ['number', 'text']), dictionary('nested', '', ['dictionary'])
]
const mistake = (text: string, wanted?: ValueType, values?: ValueType[]) => checkFormula(text, variables, wanted, values).error?.message
const typeOf = (text: string) => checkFormula(text, variables).type

describe('the formula of a dictionary', () => {
  it('has keys with values', () => {
    for (const text of ['{\'a\': 1}', '{\'a-\' + $n: 1, 2: {}, $title: [1, 2]}', '{...$any, 1: 2}', '{...$any}', 'set_key({}, 1, 2)']) expect(typeOf(text), text).toBe('dictionary')
    for (const text of ['{}', '{1, 2}', '{...$items}', '{{\'a\': 1}}']) expect(typeOf(text), text).toBe('list')
    expect(checkFormula('{}', variables, 'dictionary')).toEqual({ type: 'dictionary' })
  })

  it('says what is wrong with it', () => {
    expect(mistake('{1, \'a\': 2}')).toBe('This needs a key too, such as \'hp\': 50')
    expect(mistake('{hp: 2}')).toBe('Use $hp for a variable, or \'hp\' for text')
    expect(mistake('{true: 2}')).toBe('A key needs text or a number, not true or false')
    expect(mistake('{1, 2}', 'dictionary')).toBe('This gives a list, not a dictionary. Give each value a key, such as {\'hp\': 50}')
    expect(mistake('{...$items, \'a\': 1}')).toBe('... next to a key needs a dictionary, not a list')
    expect(mistake('{...$any, 1}')).toContain('... needs a list')
    for (const text of ['{\'a\':}', '{\'a\': 1', '{: 1}', '{\'a\': 1: 2}', '[\'a\': 1]', '1: 2']) expect(mistake(text), text).toBeDefined()
  })

  it('reads keys with [ ] and a dot', () => {
    expect([typeOf('$numbers.hp'), typeOf('$numbers[$title]'), typeOf('$numbers[1] * 2')]).toEqual(['number', 'number', 'number'])
    expect([typeOf('$any.hp'), typeOf('$mixed.hp'), typeOf('$items[0].hp'), typeOf('$nested.a.b')]).toEqual(['any', 'any', 'any', 'any'])
    expect(mistake('$pos.x')).toBe('A dot needs a dictionary, not a position')
    expect(mistake('$items.length')).toBe('A dot needs a dictionary, not a list')
    expect(mistake('$any.$title')).toBe('Use [$title] for a key that is in a variable')
    expect(mistake('$any[$pos]')).toBe('A key needs text or a number, not a position')
    expect(mistake('$items[\'a\']')).toBe('The place in [ ] needs a number, not text. Use to_number()')
  })

  it('knows what the values can be', () => {
    expect(mistake('$numbers.hp && true')).toBe('&& needs true or false, not a number')
    expect(mistake('$mixed.hp * 2')).toBeUndefined()
    expect(mistake('$mixed.hp && true')).toBe('&& needs true or false, not a number or text')
    expect(mistake('$mixed.hp', 'color')).toBe('This gives a number or text, not a color')
    expect(mistake('{\'a\': \'x\'}.a * 2')).toContain('not text')
    expect(mistake('set_key($numbers, \'a\', \'x\').b && true')).toBe('&& needs true or false, not a number or text')
    expect(mistake('get_key($numbers, \'a\', 0) && true')).toBe('&& needs true or false, not a number')
  })

  it('only takes values that the variable can have', () => {
    const save = (text: string, ...values: ValueType[]) => mistake(text, 'dictionary', values)
    expect(save('{\'a\': 1, ...$numbers}', 'number')).toBeUndefined()
    expect(save('{\'a\': \'x\'}', 'number')).toBe('A value needs a number, not text. Use to_number()')
    expect(save('set_key($numbers, \'a\', $title)', 'number')).toContain('A value needs a number')
    expect(save('remove_key($numbers, 1)', 'text')).toBe('A value needs text, not a number')
    expect(save('{...$numbers}', 'text')).toBe('A value needs text, not a number')
    expect(save('set_key($mixed, \'a\', $items[0])', 'number')).toBeUndefined()
    expect(save('{}', 'text')).toBeUndefined()
    expect(save('{\'a\': {}}', 'dictionary')).toBeUndefined()
    expect(save('{\'a\': {}}', 'text')).toBe('A value needs text, not a list')
  })

  it('isn\'t slow when it\'s deep', () => {
    let text = '1'
    for (let depth = 0; depth < 60; depth++) text = `set_key({}, 'a', ${text}).a`
    expect(typeOf(text)).toBe('number')
  })

  it('has colors and suggestions', () => {
    expect(highlight('$a.true: ...1').map(({ text, color }) => [text, color])).toEqual([
      ['$a', 'variable'], ['.', 'plain'], ['true', 'plain'], [':', 'plain'], [' ', 'plain'], ['...', 'operator'], ['1', 'number']
    ])
    const stats = [dictionary('stats', '\'hp\': 1\n\'mp\': $n\n\'a b\': 2\noops', ['number']), ...variables]
    expect(suggest('$stats.', 7, stats)).toMatchObject({ start: 7, end: 7, items: [{ insert: 'hp', type: 'number' }, { insert: 'mp', type: 'number' }] })
    expect(suggest('1 + $stats.m', 12, stats)?.items.map(({ insert }) => insert)).toEqual(['mp'])
    expect(suggest('$sta', 4, stats)?.items[0]).toMatchObject({ insert: '$stats', type: 'dictionary<number>' })
    expect(suggest('$title.l', 8, stats)).toBeNull()
    expect(suggest('{...spl', 7, stats)?.items[0]?.insert).toBe('split()')
    expect(suggest('', 0, stats)).toBeNull()
  })
})

describe('what a dictionary starts with', () => {
  const problem = (variable: Variable, others: Variable[] = variables) => variableProblems(variable, [...others, variable]).initial

  it('is worked out with what the variables start with', () => {
    const stats = dictionary('stats', '\'slot-\' + $n: $n * 2\n\n $title : $numbers.hp')
    expect(startsOf([...variables, stats])(stats)).toEqual({ type: 'dictionary', entries: [['slot-5', 10], ['x', 1]] })
    expect(workedOut([stats], [...variables, stats])[0]!.initial).toEqual({ entries: [['slot-5', 10], ['x', 1]] })
  })

  it('says which line is wrong', () => {
    const line2 = (text: string, values?: ValueType[]) => problem(dictionary('stats', `'a': 1\n${text}`, values))
    expect(line2('\'b\': 2')).toBeUndefined()
    expect(line2('\'a\': 2')).toBe('Line 2: The key \'a\' is there already')
    expect(line2('1: 2')).toBeUndefined()
    expect(line2('\'b\'')).toBe('Line 2: Write it as a key and a value, such as \'hp\': 50')
    expect(line2('\'b\': 2,')).toBe('Line 2: Each pair goes on a line of its own, without a comma')
    expect(line2('\'b\': \'x\'', ['number'])).toBe('Line 2: A value needs a number, not text. Use to_number()')
    expect(line2('\'b\': $items[0]', ['number'])).toBe('Line 2: A value needs a number, not text')
    expect(line2('\'b\': $any.nope')).toBe('Line 2: There is no key \'nope\'')
    for (const call of ['random(1, 2)', 'now()', 'mouse_position()', 'active_window_title()']) expect(line2(`'b': ${call}`), call).toMatch(/^Line 2: Only a running flow knows \w+\(\)$/)
  })

  it('says where in the line it is', () => {
    const marked = (text: string) => {
      const { line, start, end } = startProblem(dictionary('stats', text, ['number']), variables)!.mistake
      return text.split('\n')[line]!.slice(start, end)
    }
    expect(marked('\'a\': 1\n  \'b\': $nope + 1')).toBe('$nope')
    expect(marked('\'a\': 1\n\'b\': \'x\'')).toBe('\'x\'')
    expect(marked('\'b\': 1 + ')).toBe('+')
    expect(marked('\'a\': 1\n \'a\': 2 ')).toBe('\'a\': 2')
  })

  it('finds variables that need each other', () => {
    const [a, b, c] = [dictionary('a', '\'x\': 1\n\'y\': $b.y'), dictionary('b', '\'y\': $a.x'), dictionary('c', '\'z\': $broken')]
    expect(problem(a, [b])).toBe('Line 2: $a and $b need each other to start')
    expect(problem(dictionary('a', '\'x\': $a'), [])).toBe('Line 1: $a can\'t be in what it starts with itself')
    expect(problem(c, [dictionary('broken', '1')])).toBe('Line 1: $broken has a mistake in what it starts with')
  })

  it('only uses parameters for a parameter', () => {
    const parameter = { ...plain('p', 'number', 1), isParameter: true }
    const stats = dictionary('stats', '\'a\': $p')
    expect(variableProblems(stats, [stats, parameter]).initial).toBe('Line 1: There is no variable $p')
    expect(variableProblems(stats, [{ ...stats, isParameter: true }, parameter]).initial).toBeUndefined()
  })

  it('shows as it would be typed', () => {
    const { initial } = dictionary('a', '\'x\': 1\n\n 2: {3} ')
    expect(literalText(initial)).toBe('{\'x\': 1, 2: {3}}')
    const worked = startsOf([])(dictionary('a', '\'x\': {1: true}\n2: [3, 4]')) as Dictionary
    expect(literalText(literalOf(worked))).toBe('{\'x\': {1: true}, 2: position(3, 4)}')
    expect([typeLabel({ type: 'dictionary', values: ['number', 'text'] }), typeLabel({ type: 'dictionary' }), typeLabel({ type: 'text' })]).toEqual(['Dictionary<number, text>', 'Dictionary', 'Text'])
  })
})

describe('a dictionary in a script', () => {
  const stats = dictionary('stats', '\'hp\': $n\n\'on\': true', ['number', 'boolean'])
  const program = programOf([
    ['start', 'triggerKey', { keys: 'a' }],
    ['set', 'setVariable', { variableId: 'stats', value: draft('set_key($stats, \'mp\', $n)') }],
    log('say', '$stats.hp + 1'),
    ['code', 'script', { code: 'vars.stats := Map("a", 1)' }]
  ], ['start > set', 'set > say', 'say > code'], { variables: [stats, plain('n', 'number', 5)] })
  const { code } = ahk.translate(optimize(program), { space: { id: 's', name: 's' }, settings: SCRIPT_SETTINGS, titleOf: id => id, paths: new Map() })

  it('starts worked out, and is checked when it changes', () => {
    expect(code).toContain('static v_stats := RoutDictionary("hp", 5, "on", RoutValue.Truth(true))')
    expect(code).toContain('this.v_stats := RoutValue.NeedValues(RoutValue.SetKey(this.v_stats, "mp", 5), ["number", "boolean"])')
    expect(code).toContain('["stats", "v_stats", "dictionary", ["number", "boolean"]]')
  })

  it('needs no check when it can have anything', () => {
    expect(keptCode('x', { type: 'dictionary' })).toBe('x')
  })

  it('has mistakes of Set variable in its node', () => {
    const node = { id: 'x', kind: 'setVariable', enabled: true, position: { x: 0, y: 0 }, variableId: 'stats', value: draft('{\'a\': \'x\'}') } as const
    expect(nodeProblems(node, [stats])).toEqual(['Value: A value needs a number or true or false, not text. Use to_number()'])
  })
})
