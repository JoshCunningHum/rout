import { describe, expect, it } from 'vitest'
import { factsOf, readDetails, shownValue, summaryOf } from '~/lib/log-details'
import type { LogLine } from '~/lib/run-log'

const facts = (told: object[], more: object = {}, picture?: object) =>
  factsOf(readDetails({ details: JSON.stringify({ told, ...more }), ...(picture && { picture: JSON.stringify(picture), data: 'AAAA' }) }))

describe('what is behind a line', () => {
  it('can have nothing, or a picture that is gone', () => {
    expect(readDetails({})).toMatchObject({ told: [], found: {}, picture: undefined, isPictureGone: false })
    expect(readDetails({ picture: '' }).isPictureGone).toBe(true)
  })

  it('says where a place is measured from', () => {
    expect(shownValue({ type: 'position', numbers: [1, 2], from: 'main' })).toBe('(1, 2) on the screen main')
    expect(shownValue({ type: 'position', numbers: [1, 2], from: '' })).toBe('(1, 2) in the focused window')
    expect(shownValue([1, 'a', true])).toBe('[1, a, true]')
  })

  it('fills in what a condition was checked with', () => {
    const part = (written: string, value: unknown) => ({ kind: 'part', written, value })
    expect(facts([
      part('$hp', 5), part('$hp_max', 100), part('min($hp, 3)', 3), part('$name', '$hp'),
      { kind: 'check', written: '$hp < $low', short: '$hp < 3 && min($hp, 3) == $hp_max && $name == \'x\'', value: false },
      part('$hp', 9),
      { kind: 'check', written: '$hp == 9', value: true },
      { kind: 'check', written: 'the window is a.exe', value: true }
    ]).checks).toEqual([
      { written: '$hp < $low', worked: '5 < 3 && 3 == 100 && \'$hp\' == \'x\'', holds: false },
      { written: '$hp == 9', worked: '9 == 9', holds: true },
      { written: 'the window is a.exe', worked: undefined, holds: true }
    ])
  })

  it('says what a variable had before', () => {
    const before = { kind: 'before', name: '$n', value: 1 }
    expect(facts([before, { kind: 'saved', name: '$n', value: 2 }]).variables).toEqual([{ name: '$n', before: '1', value: '2' }])
    expect(facts([before]).variables).toEqual([{ name: '$n', value: '1' }])
  })

  it('says how close a search was', () => {
    const marks = { width: 9, height: 9 }
    expect(facts([], { found: { found: '1', score: '97.4' } }, marks).notes).toEqual(['Score 97.4'])
    expect(facts([], { found: { found: '0' } }, { ...marks, found: [0, 0, 1, 1], closest: 83.2 }).notes).toEqual(['The closest scores 83.2. A tolerance of 17 would find it.'])
    expect(facts([], { found: { found: '0' } }, marks).notes).toEqual(['Nothing looks like it'])
    expect(facts([], { found: { found: '1', capture: 'standard', capturems: '3.1', instead: 'the screen is rotated' } }, marks).notes)
      .toEqual(['Picture taken in 3.1 ms by the standard way', 'Desktop Duplication can\'t be used: the screen is rotated'])
    // Text is there or it isn't.
    expect(facts([], { found: { found: '0', text: '' } }, marks).notes).toEqual([])
  })
})

describe('summaries', () => {
  const line = (number: number, change: Partial<LogLine> = {}): LogLine =>
    ({ number, at: 0, kind: 'step', level: 'info', flow: 1, depth: 0, node: 'n', ms: 0, text: '', ...change })
  // Two flows at once, and the log starts somewhere in the middle.
  const lines = [
    line(11, { kind: 'start' }),
    line(12, { ms: 5 }),
    line(13, { kind: 'start', flow: 2 }),
    line(14, { kind: 'call' }),
    line(15, { depth: 1, ms: 30 }),
    line(16, { flow: 2, ms: 900, level: 'warning' }),
    line(17, { kind: 'call', depth: 1 }),
    line(18, { depth: 2, ms: 40, level: 'warning' }),
    line(19, { ms: 10 }),
    line(20, { ms: 20 }),
    line(21, { kind: 'end' }),
    line(22, { flow: 2, kind: 'end' })
  ]
  const numbers = (found: LogLine[]) => found.map(({ number }) => number)
  const at = (number: number) => summaryOf(lines, lines[number - 11]!)

  it('has what ran inside of a call', () => {
    const inside = at(14)!
    expect([inside.steps, numbers(inside.slowest), numbers(inside.troubles)]).toEqual([3, [18, 15], [18]])
    expect(at(17)!.steps).toBe(1)
  })

  it('has the whole flow at its end, and nothing of another', () => {
    const flow = at(21)!
    expect([flow.steps, numbers(flow.slowest), numbers(flow.troubles)]).toEqual([7, [18, 15, 20], [18]])
    expect(at(22)!.steps).toBe(1)
  })

  it('is only for those', () => {
    expect(at(12)).toBeUndefined()
    expect(at(11)).toBeUndefined()
  })

  it('doesn\'t mix a flow with one of the same number from before', () => {
    const again = [line(1, { kind: 'end' }), line(2, { kind: 'start' }), line(3), line(4, { kind: 'end' })]
    expect(summaryOf(again, again[3]!)!.steps).toBe(1)
  })
})
