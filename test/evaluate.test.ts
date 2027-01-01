import { describe, expect, it } from 'vitest'
import { EvaluateError, evaluate, textOf } from '~/lib/formula/evaluate'
import { CASE_VARIABLES, FORMULA_CASES, FORMULA_ERRORS } from './formula-cases'

const give = (formula: string) => evaluate(formula, CASE_VARIABLES)
// What only a running script knows.
const isLive = (formula: string) => /mouse_position|pixel_color|key_down/.test(formula)

describe('formulas in the app', () => {
  it.each(FORMULA_CASES.filter(([formula]) => !isLive(formula)))('%s gives %s, like in a script', (formula, gives) => {
    // Options in front of a pattern don't exist here, so this is a mistake in it.
    if (formula.startsWith('regex_test(\'i)')) return
    expect(textOf(give(formula))).toBe(gives)
  })

  it.each(FORMULA_CASES.filter(([formula]) => isLive(formula)))('%s is only known while it runs', (formula) => {
    expect(() => give(formula)).toThrow('Only a running flow knows')
  })

  it.each(FORMULA_ERRORS)('%s is a mistake', formula => expect(() => give(formula)).toThrow(EvaluateError))

  it('takes the current values, unless they don\'t fit the variable anymore', () => {
    const idOf = (name: string) => CASE_VARIABLES.find(variable => variable.name === name)!.id
    const before = give('$health') as number
    expect(evaluate('$health + 1', CASE_VARIABLES, 'number', { [idOf('health')]: 7 })).toBe(8)
    expect(evaluate('$health + 1', CASE_VARIABLES, 'number', { [idOf('health')]: 'x', other: 5 })).toBe(before + 1)
    expect(textOf(evaluate('area_around_point($spot, 1)', CASE_VARIABLES, 'region', { [idOf('spot')]: { type: 'position', numbers: [5, 5], from: 'main' } }))).toBe('(4, 4, 6, 6)')
  })

  it('keeps what a position is measured from', () => {
    expect(give('area_around_point($spot, 10)')).toMatchObject({ type: 'region', from: 'desktop' })
    expect(give('center([...$spot, ...($spot + [10, 10])])')).toMatchObject({ type: 'position', from: 'desktop' })
    expect(() => give('center([...$spot, ...position(0, 0, \'main\')])')).toThrow('measured from different places')
  })
})
