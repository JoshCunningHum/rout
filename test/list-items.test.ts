import { describe, expect, it } from 'vitest'
import { itemsText, readItems } from '~/lib/nodes/list-items'

describe('the items of a list', () => {
  it('have their own types', () => {
    expect(readItems('true\nfalse\n"test"\n\n-5.5\n\'true\'\n#ff8800\n{1, {\'a\', false}}\n[3, 4]\nposition(1, -2, \'main\')\nregion(1, 2, 3, 4)')).toEqual({
      items: [
        true, false, 'test', -5.5, 'true', '#ff8800', [1, ['a', false]],
        { x: 3, y: 4, origin: { kind: 'window' } },
        { x: 1, y: -2, origin: { kind: 'screen', screenId: 'main' } },
        { left: 1, top: 2, right: 3, bottom: 4, origin: { kind: 'window' } }
      ]
    })
    expect(readItems('')).toEqual({ items: [] })
  })

  it('are the same after writing and reading', () => {
    const items = [true, 'true', 5, '5', '', 'it\'s', [1, [false]], { x: 1, y: 2, origin: { kind: 'desktop' as const } }, { left: 1, top: 2, right: 3, bottom: 4, origin: { kind: 'window' as const } }]
    expect(readItems(itemsText(items))).toEqual({ items })
  })

  it('say what is wrong, and where', () => {
    expect(readItems('1\nhello there')).toEqual({ problem: 'Line 2: Put text in quotes, as \'hello there\'' })
    for (const text of ['$a', '1 + 2', 'random(1, 2)', 'now()', '{...{1}}']) expect(readItems(text)).toEqual({ problem: 'Line 1: Only plain values, such as true, 5, \'text\' or {1, 2}' })
    for (const text of ['{1,', '\'a', 'position(1)']) expect(readItems(text)).toHaveProperty('problem')
  })
})
