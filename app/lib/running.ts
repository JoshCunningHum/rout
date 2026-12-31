import type { SpaceScript } from './translators/space-script'

// Which spaces run, as `routd watch` says it. See docs/design/running.md.

export interface SpaceStatus {
  id: string
  // Of the script that runs, or that ran last.
  version: string
  state: 'starting' | 'running' | 'failed' | 'suspended'
  error: string | null
  // How many flows ended by a mistake.
  mistakes: number
}

export interface RunningStatus {
  // The panic key was pressed.
  suspended: boolean
  spaces: SpaceStatus[]
}

export const NOTHING_RUNS: RunningStatus = { suspended: false, spaces: [] }

export type RunBanner
  // What is drawn isn't what runs.
  = | { kind: 'changed' }
    // The same, but it can't run like this.
    | { kind: 'blocked' }
    | { kind: 'failed', error: string }
    | { kind: 'suspended' }
    // The space goes on, and only a flow ended.
    | { kind: 'mistake', error: string, mistakes: number }

// `drawn` is the version of what is on the canvas, or nothing when it can't run.
export function bannerOf(status: SpaceStatus | undefined, suspended: boolean, drawn: string | undefined, seenMistakes = 0): RunBanner | undefined {
  if (!status) return
  if (suspended) return { kind: 'suspended' }
  if (status.state === 'failed') return { kind: 'failed', error: status.error ?? 'It stopped by itself' }
  if (status.state !== 'running') return
  if (drawn !== status.version) return { kind: drawn ? 'changed' : 'blocked' }
  if (status.error && status.mistakes > seenMistakes) return { kind: 'mistake', error: status.error, mistakes: status.mistakes }
}

// Why a space can't be turned on, in one line.
export function reasonOf(script: Extract<SpaceScript, { errors: unknown }>): string {
  const { errors, obstacles } = script
  const [first] = [...errors, ...obstacles]
  if (!first) return 'Add a trigger to start a flow.'
  const more = errors.length + obstacles.length - 1
  return `${first.message}${more ? `, and ${more} more` : ''}.`
}
