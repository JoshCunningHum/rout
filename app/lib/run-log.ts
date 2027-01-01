// What a space did, as `routd log` says it. See docs/design/running.md, Logs.

// The same as in routd's log.rs.
export const LOG_LIMIT = 50_000

export interface LogLine {
  // Goes up by one for each line, also after clearing.
  number: number
  // In ms since 1970.
  at: number
  // About the space itself, the start of a flow, a step, a call of a function, a Log node, or the end of a flow.
  kind: 'space' | 'start' | 'step' | 'call' | 'message' | 'end'
  level: 'info' | 'warning' | 'error'
  flow: number
  // How many calls it's in.
  depth: number
  node: string | null
  ms: number
  text: string
}

export interface LogBatch {
  // Forget what came before this.
  reset: boolean
  lines: LogLine[]
}

// A new list, since the virtual list compares it with the last one to keep its place.
export const addBatch = (lines: LogLine[], { reset, lines: added }: LogBatch, limit = LOG_LIMIT): LogLine[] =>
  (reset ? added : lines.concat(added)).slice(-limit)

// Calls. What ran inside of one comes after it, in the same flow and deeper. Lines of another flow can be in between.

export interface LogRow {
  line: LogLine
  // Of a call that has something inside.
  isOpen?: boolean
  // The worst inside of a call that is closed.
  inside?: 'warning' | 'error'
}

// What is shown, without what is inside of a closed call.
export function visibleRows(lines: LogLine[], isClosed: (number: number) => boolean): LogRow[] {
  const rows: LogRow[] = []
  // The calls around the last line of each flow, and whether what is inside is hidden.
  const flows = new Map<number, { row: LogRow, hides: boolean }[]>()
  for (const line of lines) {
    let calls = flows.get(line.flow)
    if (!calls) flows.set(line.flow, calls = [])
    // An error ends the flow inside of them.
    const isMistake = line.kind === 'end' && line.level === 'error'
    while (!isMistake && calls.length && calls.at(-1)!.row.line.depth >= line.depth) calls.pop()

    const around = calls.at(-1)
    if (!isMistake && around) around.row.isOpen ??= !isClosed(around.row.line.number)
    if (line.level !== 'info') {
      for (const { row } of calls) row.inside = line.level === 'error' ? 'error' : row.inside ?? 'warning'
    }

    const row: LogRow = { line }
    if (isMistake || !around?.hides) rows.push(row)
    if (line.kind === 'end') flows.delete(line.flow)
    else if (line.kind === 'call') calls.push({ row, hides: !!around?.hides || isClosed(line.number) })
  }
  return rows
}

const pad = (value: number, length = 2) => String(value).padStart(length, '0')

export function timeOf(at: number, withMs = false): string {
  const date = new Date(at)
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(part => pad(part)).join(':')
  return withMs ? `${time}.${pad(date.getMilliseconds(), 3)}` : time
}

export const durationOf = (ms: number) => ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`

// What a row says after the name of its node.
export function resultOf({ kind, level, text }: LogLine): string {
  if (kind === 'start') return 'Started a flow'
  if (kind === 'end' && level === 'info') return 'The flow ended'
  return text
}

// Everything there is to know, for the tooltip and for copying.
export function describe(line: LogLine, title: string | undefined, isIndented = false): string {
  const { at, level, kind, flow, depth, ms } = line
  const parts = [timeOf(at, true), flow ? `#${flow}` : '', level === 'info' ? '' : level.toUpperCase(), isIndented ? '  '.repeat(depth) + (title ?? '') : title ?? '']
  const took = kind === 'step' || kind === 'end' ? ms : 0
  return [...parts, resultOf(line), took ? `(${durationOf(took)})` : ''].filter(Boolean).join('  ')
}
