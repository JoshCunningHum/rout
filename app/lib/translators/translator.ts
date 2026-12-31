import type { ScriptSettings } from '~/constants/script-settings'
import type { Program } from '~/lib/analyzer/program'
import type { NodeKind } from '~/types/space'
import type { PickBox } from '~/lib/picker/geometry'

// Writes a program in the language of one platform. See docs/design/pipeline.md, Translators.

export interface TranslateOptions {
  space: { id: string, name: string }
  settings: ScriptSettings
  titleOf: (nodeId: string) => string
}

// Cut out of a screenshot, for the folder of the script.
export interface ScriptPicture {
  file: string
  screenshotId: string
  target: PickBox
}

export interface Translation {
  code: string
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
  obstacles: (program: Program) => Obstacle[]
  translate: (program: Program, options: TranslateOptions) => Translation
  // One or more spaces as one script.
  bundle: (translations: Translation[], settings: ScriptSettings) => string
}
