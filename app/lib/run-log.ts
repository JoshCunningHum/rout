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

// Something a step said about itself, in the order it was worked out.
export interface LoggedPart {
  // A formula of the node, a condition that was checked, a variable or call in one, or a variable before and after.
  kind: 'field' | 'check' | 'part' | 'before' | 'saved'
  name?: string
  // The formula, as it's typed.
  written?: string
  // Of a condition, when rout made it shorter. Its parts are in this one.
  short?: string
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
  // How long a call has taken so far, with everything inside.
  ms?: number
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

    for (const { row } of calls) row.ms = Math.max(0, line.at - row.line.at)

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

// Always 6 characters, so they line up in a monospaced font: a value of at most 4, and then the unit.
export const DURATION_LENGTH = 6
export function durationOf(ms: number): string {
  const [value, unit] = ms < 1000 ? [ms, 'ms'] : ms < 60_000 ? [ms / 1000, 's'] : [Math.min(ms / 60_000, 9999), 'm']
  // As many decimals as fit, and none for ms.
  const texts = unit === 'ms' ? [String(Math.round(value))] : [2, 1, 0].map(digits => value.toFixed(digits))
  return texts.find(text => text.length <= 4)!.padStart(4) + unit.padEnd(2)
}

// Empty for what takes no time, such as the start of a flow.
export function tookOf({ line, ms }: LogRow): string {
  if (line.kind === 'start' || line.kind === 'space') return ''
  return durationOf(line.kind === 'call' ? ms ?? line.ms : line.ms)
}

// What a row says after the name of its node.
export function resultOf({ kind, level, text }: LogLine): string {
  if (kind === 'start') return 'Started a flow'
  if (kind === 'end' && level === 'info') return 'The flow ended'
  return text
}

// The rows with this in the name of their node or in what they say, without a way to open or close them.
export function searchRows(lines: LogLine[], text: string, titleOf: (node: string) => string | undefined): LogRow[] {
  const wanted = text.trim().toLowerCase()
  // Thousands of lines can be of the same node.
  const titles = new Map<string, string>()
  const nameOf = (node: string) => {
    if (!titles.has(node)) titles.set(node, titleOf(node) ?? '')
    return titles.get(node)!
  }
  return visibleRows(lines, () => false)
    .filter(({ line }) => `${line.node ? nameOf(line.node) : ''} ${resultOf(line)}`.toLowerCase().includes(wanted))
    .map(({ line, ms }) => ({ line, ms }))
}

// The calls that a line ran inside of.
export function callsAround(lines: LogLine[], number: number): number[] {
  const at = lines.findIndex(line => line.number === number)
  if (at < 0) return []
  const calls: number[] = []
  const { flow } = lines[at]!
  let { depth } = lines[at]!
  for (let index = at - 1; index >= 0 && depth > 0; index--) {
    const line = lines[index]!
    if (line.flow !== flow || line.depth >= depth) continue
    depth = line.depth
    if (line.kind === 'call') calls.push(line.number)
  }
  return calls
}

// Everything there is to know, for the tooltip and for copying.
export function describe(row: LogRow, title: string | undefined, isIndented = false): string {
  const { line } = row
  const { at, level, flow, depth } = line
  const parts = [timeOf(at, true), tookOf(row).padEnd(DURATION_LENGTH), flow ? `#${flow}` : '', level === 'info' ? '' : level.toUpperCase(), isIndented ? '  '.repeat(depth) + (title ?? '') : title ?? '']
  return [...parts, resultOf(line)].filter(Boolean).join('  ')
}
