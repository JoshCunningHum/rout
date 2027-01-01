import { describe, expect, it } from 'vitest'
import { checkFormula } from '~/lib/formula/check'
import { parseFormula } from '~/lib/formula/parse'
import { cutAt, highlight } from '~/lib/formula/highlight'
import { FUNCTION_GROUPS, FUNCTIONS } from '~/lib/formula/functions'
import { suggest } from '~/lib/formula/suggest'

const variables = [
  { name: 'health', type: 'number' as const },
  { name: 'low_threshold', type: 'number' as const },
  { name: 'mode', type: 'text' as const },
  { name: 'items', type: 'list' as const },
  { name: 'pos', type: 'position' as const }
]
const check = (text: string) => checkFormula(text, variables, 'boolean')

describe('conditions that work', () => {
  it.each([
    '$health < $low_threshold + 50',
    '$health < 60 && ($mode == \'auto\' || key_down(\'<Space>\'))',
    '!($mode contains "x") && true',
    '$items[0] == 5',
    'to_number(regex_match($mode, \'\\d+\', 0), 0) >= -1',
    'get_x($pos + position(10, 0) * 2) != .5',
    'length($items) > 0 || $mode startsWith \'a\' + 1',
    'pixel_color($pos) == #ff8800'
  ])('%s', text => expect(check(text)).toEqual({ type: 'boolean' }))
})

describe('conditions with a mistake', () => {
  it.each([
    ['$health = 5', 'Use == to compare'],
    ['$health < 5 & true', 'Use && for "and"'],
    ['$helth < 5', 'There is no variable $helth'],
    ['health < 5', 'Use $health for a variable, or \'health\' for text'],
    ['$health <', 'Something is missing at the end'],
    ['$health < 5 $mode', 'Something is missing before $mode, such as && or +'],
    ['($health < 5', 'A ) is missing'],
    ['$mode == \'auto', 'This text has no closing quote'],
    ['1 < $health < 5', 'Compare two things at a time, and join them with &&'],
    ['$health + 5', 'This gives a number, not true or false. Compare it with something, such as == 1'],
    ['$mode < 5', '< needs a number, not text. Use to_number()'],
    ['$mode == 5', '== can\'t compare text with a number. Use to_number()'],
    ['$health && true', '&& needs true or false, not a number'],
    ['nothing(5)', 'There is no function nothing()'],
    ['constructor(5)', 'There is no function constructor()'],
    ['min(5) > 1', 'Write it as min(a, b)'],
    ['', 'Something is missing at the end']
  ])('%s', (text, message) => expect(check(text).error?.message).toBe(message))

  it('says where it is', () => {
    expect(check('$health < $nope').error).toMatchObject({ start: 10, end: 15 })
  })

  it('refuses endless nesting instead of crashing', () => {
    expect(check('('.repeat(100_000)).error).toBeDefined()
  })
})

describe('order of operators', () => {
  it('does && before ||, and * before +', () => {
    expect(parseFormula('true || false && true')).toMatchObject({ operator: '||', right: { operator: '&&' } })
    expect(parseFormula('1 + 2 * 3')).toMatchObject({ operator: '+', right: { operator: '*' } })
    expect(parseFormula('5 - 2 - 1')).toMatchObject({ operator: '-', left: { operator: '-' }, right: { value: 1 } })
  })
})

describe('numbers in [ ] as positions and regions', () => {
  const all = [...variables, { name: 'area', type: 'region' as const }]
  const position = (text: string) => checkFormula(text, all, 'position')
  const region = (text: string) => checkFormula(text, all, 'region')

  it.each([
    '[0, 1]',
    '[$health, 0]',
    '[-$health * 2, get_x($pos)]',
    '$pos + [-10, $health]',
    '[1, 2] + [3, 4] * 2 - $pos / 2',
    '2 * ([1, 2] - $pos)',
    '-[1, 2]',
    '-$pos'
  ])('%s is a position', text => expect(position(text)).toEqual({ type: 'position' }))

  it.each([
    '[0, 1, 1, 1]',
    '$area + [-10, -10, $health, 10]',
    '($area - [1, 1, 1, 1]) * 1.5'
  ])('%s is a region', text => expect(region(text)).toEqual({ type: 'region' }))

  it.each([
    ['[1]', 'A position is [x, y], not 1 value'],
    ['[1, 2, 3]', 'A position is [x, y], not 3 values'],
    ['[1, 2, 3, 4]', 'A position is [x, y], not 4 values'],
    ['[]', 'A position is [x, y], not 0 values'],
    ['[$mode, 1]', '[x, y] needs a number, not text. Use to_number()'],
    ['[$pos, 1]', '[x, y] needs a number, not a position'],
    ['[1, 2', 'A ] is missing'],
    ['{1, 2', 'A } is missing'],
    ['{1, 2}', 'This gives a list, not a position'],
    ['$pos + {1, 2}', '+ needs a number, a position or a region, not a list'],
    ['get_x({1, 2})', 'pos in get_x() needs a position, not a list'],
    ['[1, ]', 'Something is missing before ]'],
    ['[1 2]', 'A ] is missing'],
    ['$pos + [1, 2, 3]', 'A position is [x, y], and a region is [left, top, right, bottom], not 3 values'],
    ['$pos + [1, 2, 3, 4]', '+ needs the same size on both sides, not a position and a region'],
    ['$area - $pos', '- needs the same size on both sides, not a region and a position'],
    ['$pos + 5', '+ needs the same size on both sides, not a position and a number'],
    ['$pos * [1, 2]', '* can\'t multiply a position by a position. One side has to be a number'],
    ['$pos / [1, 2]', 'The right side of / needs a number, not a position'],
    ['$items + [1, 2]', '+ needs a number, a position or a region, not a list']
  ])('%s', (text, message) => expect(position(text).error?.message).toBe(message))

  it('works in functions and comparisons', () => {
    expect(check('get_x([1, 2]) > 0 && $pos == [1, 2]')).toEqual({ type: 'boolean' })
    expect(check('contains_point([0, 0, 5, 5], $pos + [1, 1])')).toEqual({ type: 'boolean' })
    expect(check('$pos == [1, 2, 3]').error?.message).toBe('A position is [x, y], not 3 values')
  })

  it('is never a list, and only an index right after a value', () => {
    expect(checkFormula('[1, 2]', all)).toEqual({ type: 'position' })
    expect(checkFormula('[1, 2, 3, 4]', all)).toEqual({ type: 'region' })
    expect(checkFormula('$items[length($items) - get_x([1, 2])]', all)).toEqual({ type: 'any' })
    expect(checkFormula('[1, 2]', all, 'list').error?.message).toBe('This gives a position, not a list. A list is written in { }')
    expect(check('length([1, 2]) > 0').error?.message).toContain('A list is written in { }')
    expect(checkFormula('[1, 2, 3]', all).error?.message).toContain('not 3 values. A list is written in { }')
    expect(checkFormula('{1, \'a\', true, {$pos}}', all, 'list')).toEqual({ type: 'list' })
    expect(checkFormula('{}', all, 'list')).toEqual({ type: 'list' })
    expect(check('length({1, 2, 3}) > 2 && includes({\'a\', 1}, 1)')).toEqual({ type: 'boolean' })
    expect(checkFormula('\'At \' + [1, 2]', all)).toEqual({ type: 'text' })
  })

  it('gives one of the numbers of a position or region', () => {
    expect(checkFormula('$pos[1]', all)).toEqual({ type: 'number' })
    expect(checkFormula('[$area[0], $pos[1], $area[2], $area[3]]', all)).toEqual({ type: 'region' })
    expect(checkFormula('$pos[2]', all).error?.message).toBe('A position is [x, y], counted from 0 to 1')
    expect(checkFormula('$area[4]', all).error?.message).toBe('A region is [left, top, right, bottom], counted from 0 to 3')
  })

  it('changes sides of a region in pairs', () => {
    expect(checkFormula('set_sides($area, 1, 5, 3, 10)', all)).toEqual({ type: 'region' })
    for (const text of ['set_sides($area, 1)', 'set_sides($area, 1, 5, 3)']) {
      expect(checkFormula(text, all).error?.message).toBe('Write it as set_sides(region, index, value, ...)')
    }
    expect(checkFormula('set_sides($area, 1, 5, 3, \'a\')', all).error?.message).toContain('value in set_sides() needs a number')
  })

  it('follows the usual order: ( ), then * /, then + -', () => {
    expect(parseFormula('$pos + [1, 2] * 3')).toMatchObject({ operator: '+', right: { operator: '*' } })
    expect(parseFormula('($pos + [1, 2]) * 3')).toMatchObject({ operator: '*', left: { operator: '+' } })
    expect(parseFormula('$pos - [1, 2] - [3, 4]')).toMatchObject({ operator: '-', left: { operator: '-' }, right: { kind: 'list' } })
  })
})

describe('spreading with ...', () => {
  const all = [...variables, { name: 'area', type: 'region' as const }]
  const check = (text: string, wanted: 'region' | 'position' | 'list' = 'region') => checkFormula(text, all, wanted)

  it.each([
    '[...$pos, ...$pos]',
    '[...($pos - [$health, $health]), ...($pos + [$health, $health])]',
    '[...$pos, 100, 50]',
    '[0, ...$pos, 50]',
    '[...$area]',
    '$area + [...$pos, 1, 1]',
    'area_around_point($pos, $health)',
    'area_around_point([1, 2], 200, 50)'
  ])('%s is a region', text => expect(check(text)).toEqual({ type: 'region' }))

  it('works in a position and a list too', () => {
    expect(check('[...$pos]', 'position')).toEqual({ type: 'position' })
    expect(check('{...$items, 5, ...$pos, ...$area}', 'list')).toEqual({ type: 'list' })
  })

  it.each(['[...$pos]', '[...$pos, 1]', '[...$area, 1]', '[...$items]', '[...$health, 1, 2, 3]'])('%s is not a region', (text) => {
    expect(check(text).error).toBeDefined()
  })
  it('only works in [ ]', () => {
    expect(check('...$pos').error?.message).toContain('only works in [ ]')
    expect(check('region(...$pos, 1, 2)').error?.message).toContain('only works in [ ]')
    expect(check('{...$health}', 'list').error).toBeDefined()
  })

  it('has the color of an operator', () => {
    expect(highlight('[...$pos]').map(({ color }) => color)).toEqual(['plain', 'operator', 'variable', 'plain'])
  })
})

describe('suggestions', () => {
  it('lists variables after $, and functions after letters', () => {
    expect(suggest('$he', 3, variables)).toMatchObject({ start: 0, end: 3, items: [{ insert: '$health' }] })
    expect(suggest('1 < to_n', 8, variables)?.items[0]).toMatchObject({ insert: 'to_number()', cursor: 10 })
  })

  it('explains functions and operators', () => {
    expect(suggest('slic', 4, variables)?.items[0]?.help).toMatchObject({ title: 'slice(text: text, start: number, end?: number)', type: 'text' })
    expect(suggest('contai', 6, variables)?.items[0]?.help?.type).toBe('boolean')
    expect(suggest('$he', 3, variables)?.items[0]?.help).toBeUndefined()
  })

  it('has an example that works for each function, and lists none twice', () => {
    for (const [name, { example }] of Object.entries(FUNCTIONS)) {
      expect(checkFormula(example, []).error, example).toBeUndefined()
      expect(example).toContain(`${name}(`)
    }
    expect(FUNCTION_GROUPS.flatMap(({ functions }) => Object.keys(functions))).toHaveLength(Object.keys(FUNCTIONS).length)
  })

  it('stays away inside quotes and after a finished word', () => {
    expect(suggest('\'he', 3, variables)).toBeNull()
    expect(suggest('$health', 7, variables)).toBeNull()
    expect(suggest('$health ', 8, variables)).toBeNull()
  })
})

describe('words in the suggestions', () => {
  it('lists operators written as words', () => {
    expect(suggest('$title cont', 11, variables)?.items[0]).toMatchObject({ insert: 'contains', type: 'operator' })
  })

  it('stops at a finished name, even when a longer one exists', () => {
    const both = [{ name: 'low', type: 'number' as const }, { name: 'low_threshold', type: 'number' as const }]
    expect(suggest('$lo', 3, both)?.items).toHaveLength(2)
    expect(suggest('$low', 4, both)).toBeNull()
  })
})

describe('colors', () => {
  const colors = (text: string) => highlight(text).filter(piece => piece.text.trim()).map(piece => `${piece.text}:${piece.color}`)

  it('colors each part', () => {
    expect(colors('key_down(\'a\') && $hp < 30 || #ff8800 contains true')).toEqual([
      'key_down:function', '(:plain', '\'a\':text', '):plain', '&&:operator', '$hp:variable', '<:operator', '30:number',
      '||:operator', '#ff8800:color', 'contains:operator', 'true:boolean'
    ])
  })

  it('keeps every letter of half-typed text', () => {
    for (const text of ['$a == \'half', '  = $ & x', '', 'a\n b', '#12']) {
      expect(highlight(text).map(piece => piece.text).join('')).toBe(text)
    }
    expect(colors('$a \'half done')).toEqual(['$a:variable', '\'half done:text'])
  })

  it('cuts pieces without losing text', () => {
    const pieces = cutAt(highlight('$health < 30'), [3, 7, 11])
    expect(pieces.map(piece => piece.text)).toEqual(['$he', 'alth', ' ', '<', ' ', '3', '0'])
    expect(pieces.every(piece => piece.text.length === piece.end - piece.start)).toBe(true)
  })
})
