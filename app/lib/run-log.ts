// What a space did, as `routd log` says it. See docs/design/running.md, Logs.

// The same as in routd's log.rs.
export const LOG_LIMIT = 50_000

export interface LogLine {
  // Goes up by one for each line, also after clearing.
  number: number
  // In ms since 1970.
  at: number
  // About the space itself, the start of a flow, a step, a Log node, or the end of a flow.
  kind: 'space' | 'start' | 'step' | 'message' | 'end'
  level: 'info' | 'warning' | 'error'
  flow: number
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
export function describe(line: LogLine, title: string | undefined): string {
  const { at, level, kind, flow, ms } = line
  const parts = [timeOf(at, true), flow ? `#${flow}` : '', level === 'info' ? '' : level.toUpperCase(), title ?? '']
  const took = kind === 'step' || kind === 'end' ? ms : 0
  return [...parts, resultOf(line), took ? `(${durationOf(took)})` : ''].filter(Boolean).join('  ')
}
