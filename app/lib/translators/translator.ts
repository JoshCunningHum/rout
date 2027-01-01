import type { ScriptSettings } from '~/constants/script-settings'
import type { Program } from '~/lib/analyzer/program'
import type { NodeKind } from '~/types/space'
import type { PickBox } from '~/lib/picker/geometry'
import type { MousePath } from '~/lib/recording/paths'

// Writes a program in the language of one platform. See docs/design/pipeline.md, Translators.

export type MousePaths = ReadonlyMap<string, MousePath>

export interface TranslateOptions {
  space: { id: string, name: string }
  settings: ScriptSettings
  titleOf: (nodeId: string) => string
  // With their labels, for the log.
  outputsOf?: (nodeId: string) => { id: string, label: string }[]
  summaryOf?: (nodeId: string) => string
  // Formulas as they were typed, for the log. See ahk/details.ts.
  typed?: ReadonlyMap<string, string>
  paths: MousePaths
}

// Cut out of a screenshot, for the folder of the script.
export interface ScriptPicture {
  file: string
  screenshotId: string
  target: PickBox
}

export interface Translation {
  code: string
  // The same, but it also says what its formulas gave.
  liveCode: string
  // What only a live script needs, to say in the log what it does.
  about: string[]
  pictures: ScriptPicture[]
  // Whether it needs routd next to it.
  needsRoutd: boolean
}

export interface Obstacle {
  // Missing for the settings of the space.
  nodeId?: string
  message: string
}

export interface Translator {
  supports: (kind: NodeKind) => boolean
  // What it can't write yet. Only a program without any can be translated.
  obstacles: (program: Program, paths: MousePaths) => Obstacle[]
  translate: (program: Program, options: TranslateOptions) => Translation
  // One or more spaces as one script. A live one is run by routd, and the others work on their own.
  bundle: (translations: Translation[], settings: ScriptSettings, options?: { isLive?: boolean }) => string
}
