import { textOf, type Result } from '~/lib/formula/evaluate'
import { toleranceFor } from '~/lib/nodes/detection'
import type { LoggedPart, LogLine } from './run-log'

// What is behind a line of the log, for when it's hovered. See docs/design/running.md, Logs.

// The same as `Marks` in routd's pictures.rs. All from the corner of the picture.
export interface PictureMarks {
  width: number
  height: number
  // Left, top, width and height.
  found?: [number, number, number, number]
  // The score of the closest place, when nothing was close enough.
  closest?: number
  // Which of several images that is, counted from 0.
  which?: number
  // Where the mouse did something, and where it came from.
  at?: [number, number]
  from?: [number, number]
}

export interface LogDetails {
  summary?: string
  window?: { app: string, title: string }
  told: (LoggedPart & { value: Result })[]
  // What routd says about a search.
  found: Partial<Record<'found' | 'x' | 'y' | 'score' | 'match' | 'text' | 'which' | 'ms' | 'capture' | 'capturems' | 'instead', string>>
  picture?: { url: string, marks: PictureMarks }
  // There was a picture, but newer ones took its place.
  isPictureGone: boolean
}

// What routd answers. Each of them can be missing.
export function readDetails({ details, picture, data }: Record<string, string>): LogDetails {
  const known: Partial<LogDetails> = details ? JSON.parse(details) : {}
  return {
    ...known,
    told: known.told ?? [],
    found: known.found ?? {},
    picture: picture && data ? { url: `data:image/jpeg;base64,${data}`, marks: JSON.parse(picture) } : undefined,
    isPictureGone: picture === ''
  }
}

// With where it's measured from, which matters for a place.
export function shownValue(value: Result): string {
  if (typeof value !== 'object' || Array.isArray(value) || value.type === 'dictionary') return textOf(value)
  const from = !value.from || value.from === 'window' ? 'in the focused window' : value.from === 'desktop' ? 'on the desktop' : `on the screen ${value.from}`
  return `${textOf(value)} ${from}`
}

export interface LogFacts {
  fields: { name: string, written?: string, value: string }[]
  // `worked` has values in the place of variables and calls.
  checks: { written: string, worked?: string, holds: boolean }[]
  // What a variable had before is only known when the node is about it.
  variables: { name: string, before?: string, value: string }[]
  // For a search.
  notes: string[]
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const asFormula = (value: Result) => typeof value === 'string' && !/^#[\da-f]{6}$/i.test(value) ? `'${value}'` : textOf(value)

function worked(text: string, values: ReadonlyMap<string, string>): string {
  if (!values.size) return text
  // The longest first, so a whole call goes before the variables in it. `$hp` isn't the start of `$hp_max`.
  const parts = [...values.keys()].toSorted((a, b) => b.length - a.length).map(part => `${escaped(part)}(?!\\w)`)
  return text.replace(new RegExp(parts.join('|'), 'g'), part => values.get(part)!)
}

export function factsOf({ told, found, picture }: LogDetails): LogFacts {
  const facts: LogFacts = { fields: [], checks: [], variables: [], notes: [] }
  const values = new Map<string, string>()
  const before = new Map<string, string>()
  for (const { kind, name = '', written, short, value } of told) {
    if (kind === 'part') values.set(written!, asFormula(value))
    if (kind === 'before') before.set(name, shownValue(value))
    if (kind === 'saved') facts.variables.push({ name, before: before.get(name), value: shownValue(value) })
    if (kind === 'field') facts.fields.push({ name, written, value: shownValue(value) })
    if (kind === 'check') {
      const text = worked(short ?? written!, values)
      facts.checks.push({ written: written!, worked: text === written ? undefined : text, holds: value === true })
    }
  }
  // It got no further than working out the new value.
  for (const [name, value] of before) {
    if (!facts.variables.some(variable => variable.name === name)) facts.variables.push({ name, value })
  }
  const { closest, which, found: place } = picture?.marks ?? {}
  if (found.found === '1' && found.score) facts.notes.push(`Score ${found.score}`)
  if (closest !== undefined) facts.notes.push(`The closest${which === undefined ? '' : ` is image ${which + 1}. It`} scores ${closest}. A tolerance of ${toleranceFor(closest)} would find it.`)
  else if (found.found === '0' && picture && !place && found.text === undefined) facts.notes.push('Nothing looks like it')
  if (found.capturems) facts.notes.push(`Picture taken in ${found.capturems} ms by ${found.capture === 'duplication' ? 'Desktop Duplication' : 'the standard way'}`)
  if (found.instead) facts.notes.push(`Desktop Duplication can't be used: ${found.instead}`)
  return facts
}

// Summaries, from the lines that are already here.

export interface LogSummary {
  steps: number
  // At most three, and only what took any time.
  slowest: LogLine[]
  troubles: LogLine[]
}

const MOST_TROUBLES = 5

// What ran in a function call, or in the whole flow that ends there. Nothing for any other line.
export function summaryOf(lines: readonly LogLine[], line: LogLine): LogSummary | undefined {
  if (line.kind !== 'call' && line.kind !== 'end') return
  // The numbers have no gaps.
  const at = line.number - (lines[0]?.number ?? 0)
  const inside: LogLine[] = []
  if (line.kind === 'call') {
    for (let index = at + 1; index < lines.length; index++) {
      const other = lines[index]!
      if (other.flow !== line.flow) continue
      if (other.kind === 'start' || other.kind === 'end' || other.depth <= line.depth) break
      inside.push(other)
    }
  } else {
    for (let index = at - 1; index >= 0; index--) {
      const other = lines[index]!
      if (other.flow !== line.flow) continue
      if (other.kind === 'start' || other.kind === 'end') break
      inside.push(other)
    }
    inside.reverse()
  }
  return {
    steps: inside.length,
    slowest: inside.filter(({ kind, ms }) => kind === 'step' && ms > 0).toSorted((a, b) => b.ms - a.ms).slice(0, 3),
    troubles: inside.filter(({ kind, level }) => kind !== 'message' && level !== 'info').slice(-MOST_TROUBLES)
  }
}
