import { describe, expect, it } from 'vitest'
import { edgePointer } from '~/lib/editor/offscreen'
import { toNotation } from '~/lib/keys'
import { tryRegex } from '~/lib/regex'

describe('key notation', () => {
  const press = (key: string, code = '', held: string[] = []) => toNotation({
    key, code, ctrlKey: held.includes('ctrl'), altKey: held.includes('alt'), shiftKey: held.includes('shift'), metaKey: held.includes('meta')
  })

  it.each([
    [press('g', 'KeyG'), 'g'],
    [press('G', 'KeyG', ['shift']), 'G'],
    [press('!', 'Digit1', ['shift']), '!'],
    [press('s', 'KeyS', ['ctrl']), '<C-s>'],
    [press('S', 'KeyS', ['ctrl', 'shift']), '<C-S-s>'],
    [press('†', 'KeyT', ['ctrl', 'alt']), '<C-A-t>'],
    [press('e', 'KeyE', ['meta']), '<D-e>'],
    [press('F5', 'F5'), '<F5>'],
    [press('Tab', 'Tab', ['shift']), '<S-Tab>'],
    [press(' ', 'Space'), '<Space>'],
    [press('<', 'Comma', ['shift']), '<lt>'],
    [press('Control', 'ControlLeft', ['ctrl']), null],
    [press('Shift', 'ShiftLeft', ['shift']), null]
  ])('%s', (actual, expected) => expect(actual).toBe(expected))
})

describe('trying a regex', () => {
  it('finds every match with its groups, and splits the text', () => {
    const result = tryRegex('hp: (\\d+)', 'HP: 50, hp: 7!', false)
    expect(result.matches).toEqual([{ text: 'HP: 50', groups: ['50'] }, { text: 'hp: 7', groups: ['7'] }])
    expect(result.parts.map(part => part.text).join('')).toBe('HP: 50, hp: 7!')
    expect(tryRegex('hp', 'HP hp', true).matches).toHaveLength(1)
  })

  it('reports a broken pattern, and skips empty matches', () => {
    expect(tryRegex('(', 'text', false).error).toBeTruthy()
    expect(tryRegex('x*', 'abc', false).matches).toEqual([])
  })
})

describe('the arrow to something off the canvas', () => {
  const canvas = { width: 1000, height: 600 }
  const at = (x: number, y: number) => edgePointer({ x, y, width: 200, height: 100 }, canvas, 20)

  it('hides while any part shows', () => {
    expect(at(400, 300)).toBeNull()
    expect(at(-150, 300)).toBeNull()
  })

  it('sits at the edge and points outwards', () => {
    expect(at(2000, 250)).toEqual({ x: 980, y: 300, angle: 0 })
    expect(at(400, -900)).toMatchObject({ x: 500, y: 20, angle: -90 })
  })
})
