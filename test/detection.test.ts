import { describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { applyEdit, detailsState } from '~/lib/details'
import { readRegion } from '~/lib/nodes/coordinates'
import { escapePattern, newImage, placeVariables, regionFrom, regionOf, regionOn, testOf, toleranceFor, usedValues, type Screenshot } from '~/lib/nodes/detection'
import { createNode } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import type { Shot } from '~/lib/picker/geometry'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeOf, Variable } from '~/types/space'

const at = { x: 0, y: 0 }
const target = { left: 20, top: 30, right: 60, bottom: 50 }

// The second screen, with a window on it.
const shot: Shot = { name: 'side', left: 1000, top: 0, width: 800, height: 600, windows: [{ left: 100, top: 50, width: 400, height: 300 }] }
const screenshot = (id: string, size: Partial<Shot> = {}): Screenshot => ({ id, shot: { ...shot, ...size }, source: 'side' })

describe('where to look', () => {
  const box = { left: 110, top: 70, right: 210, bottom: 170 }

  it.each([
    ['region(110, 70, 210, 170, \'side\')'],
    ['region(1110, 70, 1210, 170, \'desktop\')'],
    ['region(10, 20, 110, 120)']
  ])('keeps what %s is measured from', (text) => {
    expect(regionOn(shot, readRegion(text))).toEqual(box)
    expect(regionFrom(shot, box, text)).toBe(text)
  })

  it('is measured from the screenshot when there is nothing to keep', () => {
    for (const before of ['', '$area', 'region(0, 0, 5, 5, \'other\')']) {
      expect(regionOn(shot, readRegion(before))).toBeNull()
      expect(regionFrom(shot, box, before)).toBe('region(110, 70, 210, 170, \'side\')')
    }
    const app: Shot = { ...shot, name: '', left: 0, windows: [{ left: 0, top: 0, width: 800, height: 600 }] }
    expect(regionFrom(app, box, '')).toBe('region(110, 70, 210, 170)')
  })
})

describe('variables on a screenshot', () => {
  const position = (id: string): Variable => ({ id, name: id, type: 'position', initial: { x: 0, y: 0, origin: { kind: 'window' } } })
  const region = (id: string): Variable => ({ id, name: id, type: 'region', initial: { left: 0, top: 0, right: 0, bottom: 0, origin: { kind: 'window' } } })
  const point = (x: number, y: number, from: string) => ({ type: 'position' as const, numbers: [x, y], from })
  const boxOf = (variable: Variable, value: Parameters<typeof placeVariables>[2][string]) =>
    placeVariables(shot, [variable], { [variable.id]: value })[0]!.place?.box

  it('are where they are measured from', () => {
    const box = { left: 110, top: 70, right: 110, bottom: 70 }
    expect(boxOf(position('a'), point(110, 70, 'side'))).toEqual(box)
    expect(boxOf(position('a'), point(1110, 70, 'desktop'))).toEqual(box)
    expect(boxOf(position('a'), point(10, 20, 'window'))).toEqual(box)
    expect(boxOf(position('a'), point(10, 20, 'main'))).toBeUndefined()
  })

  it('can be partly or entirely outside', () => {
    const at = (...numbers: number[]) => boxOf(region('r'), { type: 'region', numbers, from: 'side' })
    expect(at(-50, -50, 10, 10)).toEqual({ left: -50, top: -50, right: 10, bottom: 10 })
    expect(at(-50, -50, 0, 10)).toBeUndefined()
    expect(at(10, 10, 10, 20)).toBeUndefined()
    expect(boxOf(position('a'), point(800, 10, 'side'))).toBeUndefined()
  })

  it('only have a value when the running space has one, and each has its own color', () => {
    const number: Variable = { id: 'n', name: 'n', type: 'number', initial: 1 }
    const found = placeVariables(shot, [number, position('a'), region('r')], { n: 3, a: point(1.4, 2, 'side') })
    expect(found.map(({ id, value }) => [id, value])).toEqual([['a', '(1, 2)'], ['r', undefined]])
    expect(new Set(found.map(({ color }) => color)).size).toBe(2)
  })

  it('have the starting value of a parameter', () => {
    const parameter = { ...position('a'), initial: { x: 10, y: 20, origin: { kind: 'window' as const } }, isParameter: true }
    expect(placeVariables(shot, [parameter], {})[0]).toMatchObject({ value: '(10, 20)', isStarting: true, place: { box: { left: 110, top: 70, right: 110, bottom: 70 } } })
  })
})

describe('the pattern of a text', () => {
  it('finds exactly that text', () => {
    const text = 'HP: 50/100 (+5) [a|b] $1.50\nC:\\new *'
    expect(new RegExp(`^${escapePattern(text)}$`).test(text)).toBe(true)
    expect(new RegExp(escapePattern('1.5')).test('125')).toBe(false)
  })
})

describe('testing', () => {
  const image = (values: Partial<NodeOf<'detectImage'>>) => ({ ...createNode('detectImage', at), ...values }) as NodeOf<'detectImage'>
  const text = (values: Partial<NodeOf<'detectText'>>) => ({ ...createNode('detectText', at), ...values }) as NodeOf<'detectText'>

  const variables: Variable[] = [
    { id: 'a', name: 'area', type: 'region', initial: { left: 0, top: 0, right: 0, bottom: 0, origin: { kind: 'window' } } },
    { id: 'p', name: 'pos', type: 'position', initial: { x: 100, y: 50, origin: { kind: 'desktop' } } },
    { id: 'n', name: 'close', type: 'number', initial: 20 }
  ]

  const images = (change: object = {}) => [{ id: 'found', screenshotId: 'a', target, tolerance: draft('10'), ...change }]

  it('says what to run', () => {
    expect(testOf(image({ images: images(), region: draft('region(1, 2, 3, 4, \'desktop\')') }), [])).toEqual({
      kind: 'detectImage', images: [{ screenshotId: 'a', target, tolerance: 10 }], region: { box: { left: 1, top: 2, right: 3, bottom: 4 }, from: 'desktop' }
    })
    expect(testOf(text({}), [])).toEqual({ kind: 'detectText', patterns: [''], matchCase: false, region: null })
    const texts = [{ id: 'a', text: { kind: 'literal' as const, type: 'text' as const, value: 'EXP' } }, { id: 'b' }]
    expect(testOf(text({ texts }), [])).toMatchObject({ patterns: ['EXP', ''] })
  })

  it('says why it can\'t', () => {
    const why = (node: Parameters<typeof testOf>[0]) => () => testOf(node, variables)
    expect(why(image({}))).toThrow('Draw what to find first')
    expect(why(image({ images: images({ tolerance: draft('$x') }) }))).toThrow('Tolerance: There is no variable $x')
    expect(why(image({ images: images({ tolerance: draft('$close * 6') }) }))).toThrow('from 0 to 100, and $close * 6 is 120')
    expect(why(text({ region: draft('$area') }))).toThrow('Where to look is empty: $area is (0, 0, 0, 0)')
    expect(why(text({ region: draft('area_around_point($pos, 10 / 0)') }))).toThrow('Where to look: This divides by zero')
    expect(why(text({ region: draft('area_around_point(mouse_position(), 10)') }))).toThrow('Only a running flow knows mouse_position()')
  })

  it('works out formulas with the current values, or else the starting ones', () => {
    const node = image({ images: images({ tolerance: draft('$close / 2') }), region: draft('[...($pos - [10.4, 10]), ...($pos + [10, 10])]') })
    expect(testOf(node, variables)).toMatchObject({ images: [{ tolerance: 10 }], region: { box: { left: 90, top: 40, right: 110, bottom: 60 }, from: 'desktop' } })
    const current = { p: { type: 'position' as const, numbers: [1020, 30], from: 'side' } }
    expect(testOf(node, variables, current)).toMatchObject({ images: [{ tolerance: 10 }], region: { box: { left: 1010, top: 20, right: 1030, bottom: 40 }, from: 'side' } })

    expect(usedValues(node, variables, null)).toEqual(['With starting values, since the space isn\'t running: $pos is (100, 50), $close is 20'])
    expect(usedValues(node, variables, current)).toEqual(['With the values it has now: $pos is (1020, 30)', 'With starting values, until the space restarts: $close is 20'])
    expect(usedValues(node, variables.map(variable => ({ ...variable, isParameter: variable.id === 'n' })), current))
      .toEqual(['With the values it has now: $pos is (1020, 30)', 'With the starting values of parameters: $close is 20'])
    expect(usedValues(text({}), variables, null)).toEqual([])
    expect(regionOf(text({ region: draft('$area') }), variables, { a: { type: 'region', numbers: [1, 2, 3, 4], from: 'window' } })).toEqual({ box: { left: 1, top: 2, right: 3, bottom: 4 }, from: '' })
  })

  it('suggests a tolerance that is enough', () => {
    expect([100, 99.9, 84, 83.9, 0].map(toleranceFor)).toEqual([0, 1, 16, 17, 100])
  })
})

describe('screenshots', () => {
  function setup(screenshots: Screenshot[] = []) {
    const save = vi.fn().mockResolvedValue(undefined)
    const saveScreenshot = vi.fn().mockResolvedValue(undefined)
    const deleteScreenshots = vi.fn().mockResolvedValue(undefined)
    const editor = useSpaceEditor(emptyGraph(), { save, screenshots, saveScreenshot, deleteScreenshots })
    const id = editor.add('detectImage', at)
    const node = () => editor.nodes.get(id) as NodeOf<'detectImage'>
    const take = (taken: Screenshot, index = 0) => applyEdit(editor, { type: 'addScreenshot', id, screenshot: taken, index })
    const draw = (index = 0) => applyEdit(editor, { type: 'fields', id, values: [{ path: `images.${index}.target`, value: target }] })
    return { editor, id, node, take, draw, save, saveScreenshot, deleteScreenshots }
  }

  it('keeps what to find when the new one has the same size, and undo brings the old one back', () => {
    const { editor, id, node, take, draw } = setup()
    take(screenshot('a'))
    draw()
    take(screenshot('b'))
    expect(node().images).toMatchObject([{ screenshotId: 'b', target }])
    take(screenshot('c', { width: 500 }))
    expect(node().images[0]!.target).toBeUndefined()

    editor.undo()
    editor.undo()
    expect(node().images).toMatchObject([{ screenshotId: 'a', target }])
    expect(detailsState(editor, id).screenshots.map(({ id }) => id)).toEqual(['a'])
  })

  it('has one for each image', async () => {
    const { editor, id, node, take, draw, deleteScreenshots } = setup()
    take(screenshot('a'))
    draw()
    applyEdit(editor, { type: 'field', id, path: 'images.0.tolerance', value: draft('25') })
    applyEdit(editor, { type: 'field', id, path: 'images', value: [...node().images, newImage(node())] })
    // It starts like the last one, with nothing drawn yet.
    expect(node().images[1]).toEqual({ id: expect.any(String), screenshotId: 'a', tolerance: draft('25') })
    expect(node().images[1]!.id).not.toBe('found')

    take(screenshot('b'), 1)
    draw(1)
    expect(node().images).toMatchObject([{ screenshotId: 'a', target }, { screenshotId: 'b', target }])
    expect(detailsState(editor, id).screenshots.map(({ id }) => id)).toEqual(['a', 'b'])
    await editor.close()
    expect(deleteScreenshots).not.toHaveBeenCalled()
  })

  it('saves each once, before the nodes', async () => {
    const { editor, take, save, saveScreenshot } = setup()
    take(screenshot('a'))
    saveScreenshot.mockRejectedValueOnce(new Error('full'))
    await editor.flush()
    expect(editor.saveError).toBe('full')
    expect(save).not.toHaveBeenCalled()

    await editor.flush()
    await editor.flush()
    expect(editor.saveError).toBeNull()
    expect(saveScreenshot).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('deletes the unused ones when the space closes, also from an earlier time', async () => {
    const { editor, take, deleteScreenshots } = setup([screenshot('old')])
    take(screenshot('a'))
    take(screenshot('b'))
    await editor.close()
    expect(deleteScreenshots).toHaveBeenCalledWith(['old', 'a'])
    expect([...editor.screenshots.keys()]).toEqual(['b'])
    await editor.close()
    expect(deleteScreenshots).toHaveBeenCalledTimes(1)
  })

  it('deletes nothing when saving failed', async () => {
    const { editor, take, save, deleteScreenshots } = setup([screenshot('old')])
    take(screenshot('a'))
    save.mockRejectedValue(new Error('full'))
    await editor.close()
    expect(deleteScreenshots).not.toHaveBeenCalled()
  })

  it('a copy shares it, but not in another space', () => {
    const { editor, id, take, draw } = setup()
    take(screenshot('a'))
    draw()
    const fragment = editor.copy([id])
    const [copy] = editor.paste(fragment, { x: 10, y: 10 })
    expect(editor.nodes.get(copy!)).toMatchObject({ images: [{ screenshotId: 'a', target }] })

    const other = setup().editor
    const [pasted] = other.paste(fragment, at)
    expect(other.nodes.get(pasted!)).toHaveProperty('images', [{ id: 'found', tolerance: draft('10') }])
  })
})

describe('pictures of positions', () => {
  function setup(screenshots: Screenshot[] = []) {
    const saveScreenshot = vi.fn().mockResolvedValue(undefined)
    const deleteScreenshots = vi.fn().mockResolvedValue(undefined)
    const editor = useSpaceEditor(emptyGraph(), { save: async () => {}, screenshots, saveScreenshot, deleteScreenshots })
    const id = editor.add('drag', at)
    const pick = (path: 'from' | 'to', text: string, taken?: Screenshot) =>
      applyEdit(editor, { type: 'pickPosition', id, path, value: draft(text), screenshot: taken })
    return { editor, id, node: () => editor.nodes.get(id) as NodeOf<'drag'>, pick, saveScreenshot, deleteScreenshots }
  }

  it('comes with the position as one step, and another pick replaces or removes it', async () => {
    const { editor, node, pick, saveScreenshot } = setup()
    pick('from', '[1, 2]', screenshot('a'))
    pick('to', '[3, 4]', screenshot('b'))
    expect(node()).toMatchObject({ from: draft('[1, 2]'), to: draft('[3, 4]'), pictures: { from: 'a', to: 'b' } })
    pick('to', '[5, 6]', screenshot('c'))
    pick('from', '[7, 8, \'main\']')
    expect(node().pictures).toEqual({ to: 'c' })
    pick('to', '[9, 9]')
    expect(node()).not.toHaveProperty('pictures')

    editor.undo()
    editor.undo()
    expect(node()).toMatchObject({ from: draft('[1, 2]'), pictures: { from: 'a', to: 'c' } })
    await editor.flush()
    expect(saveScreenshot.mock.calls.map(([{ id }]) => id)).toEqual(['a', 'b', 'c'])
  })

  it('stays when another position is typed', () => {
    const { editor, id, node, pick } = setup()
    pick('to', '[1, 2]', screenshot('a'))
    applyEdit(editor, { type: 'field', id, path: 'to', value: draft('[3, 4]'), typing: true })
    expect(node()).toMatchObject({ to: draft('[3, 4]'), pictures: { to: 'a' } })
  })

  it('also takes the color for a pixel', () => {
    const { editor } = setup()
    const id = editor.add('detectPixel', at)
    applyEdit(editor, { type: 'pickPosition', id, path: 'at', value: draft('[1, 2]'), color: draft('#ff0000') })
    expect(editor.nodes.get(id)).toMatchObject({ at: draft('[1, 2]'), color: draft('#ff0000') })
  })

  it('is only deleted on closing when no node uses it', async () => {
    const { editor, pick, deleteScreenshots } = setup([screenshot('old')])
    pick('to', '[1, 2]', screenshot('a'))
    pick('to', '[1, 2]', screenshot('b'))
    await editor.close()
    expect(deleteScreenshots).toHaveBeenCalledWith(['old', 'a'])
    expect([...editor.screenshots.keys()]).toEqual(['b'])
  })

  it('goes along with a copy, but not to another space', () => {
    const { editor, id, pick } = setup()
    pick('to', '[1, 2]', screenshot('a'))
    const fragment = editor.copy([id])
    const [copy] = editor.paste(fragment, at)
    expect(editor.nodes.get(copy!)).toMatchObject({ pictures: { to: 'a' } })
    const other = setup().editor
    const [pasted] = other.paste(fragment, at)
    expect(other.nodes.get(pasted!)).toMatchObject({ to: draft('[1, 2]') })
    expect(other.nodes.get(pasted!)).not.toHaveProperty('pictures')
  })
})
