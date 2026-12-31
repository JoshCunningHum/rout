import { describe, expect, it, vi } from 'vitest'
import { useSpaceEditor } from '~/composables/use-space-editor'
import { applyEdit, detailsState } from '~/lib/details'
import { escapePattern, regionFrom, regionOn, testOf, toleranceFor, type Screenshot } from '~/lib/nodes/detection'
import { createNode } from '~/lib/nodes/registry'
import { draft } from '~/lib/nodes/values'
import type { Shot } from '~/lib/picker/geometry'
import { emptyGraph } from '~/lib/spaces/store'
import type { NodeOf } from '~/types/space'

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
    expect(regionOn(shot, text)).toEqual(box)
    expect(regionFrom(shot, box, text)).toBe(text)
  })

  it('is measured from the screenshot when there is nothing to keep', () => {
    for (const before of ['', '$area', 'region(0, 0, 5, 5, \'other\')']) {
      expect(regionOn(shot, before)).toBeNull()
      expect(regionFrom(shot, box, before)).toBe('region(110, 70, 210, 170, \'side\')')
    }
    const app: Shot = { ...shot, name: '', left: 0, windows: [{ left: 0, top: 0, width: 800, height: 600 }] }
    expect(regionFrom(app, box, '')).toBe('region(110, 70, 210, 170)')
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

  it('says what to run', () => {
    expect(testOf(image({ screenshotId: 'a', target, region: draft('region(1, 2, 3, 4, \'desktop\')') }))).toEqual({
      kind: 'detectImage', screenshotId: 'a', target, tolerance: 10, region: { box: { left: 1, top: 2, right: 3, bottom: 4 }, from: 'desktop' }
    })
    expect(testOf(text({}))).toEqual({ kind: 'detectText', pattern: '', matchCase: false, region: null })
  })

  it('says why it can\'t', () => {
    expect(testOf(image({}))).toBe('Draw what to find first')
    expect(testOf(image({ screenshotId: 'a', target, tolerance: draft('$x') }))).toContain('tolerance')
    expect(testOf(text({ region: draft('$area') }))).toContain('region')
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
    const take = (taken: Screenshot) => applyEdit(editor, { type: 'addScreenshot', id, screenshot: taken })
    const draw = () => applyEdit(editor, { type: 'fields', id, values: [{ path: 'target', value: target }] })
    return { editor, id, node, take, draw, save, saveScreenshot, deleteScreenshots }
  }

  it('keeps what to find when the new one has the same size, and undo brings the old one back', () => {
    const { editor, id, node, take, draw } = setup()
    take(screenshot('a'))
    draw()
    take(screenshot('b'))
    expect(node()).toMatchObject({ screenshotId: 'b', target })
    take(screenshot('c', { width: 500 }))
    expect(node().target).toBeUndefined()

    editor.undo()
    editor.undo()
    expect(node()).toMatchObject({ screenshotId: 'a', target })
    expect(detailsState(editor, id).screenshot?.id).toBe('a')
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
    expect(editor.nodes.get(copy!)).toMatchObject({ screenshotId: 'a', target })

    const other = setup().editor
    const [pasted] = other.paste(fragment, at)
    expect(other.nodes.get(pasted!)).not.toHaveProperty('screenshotId')
    expect(other.nodes.get(pasted!)).not.toHaveProperty('target')
  })
})
