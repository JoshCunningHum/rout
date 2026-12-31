import { PATH_RATE } from '~/lib/recording/paths'

// What scripts use until there is a settings page. See docs/design/settings.md.
export interface ScriptSettings {
  panicKey: string
  // Typing, in ms.
  typingGapMs: number
  keyGapMs: number
  keyHoldMs: number
  // How long a glide takes, in ms.
  glideMs: number
  // Steps in a second. A recorded path has its own.
  pathRate: number
}

export const SCRIPT_SETTINGS: ScriptSettings = {
  panicKey: '<C-A-F12>',
  typingGapMs: 100,
  keyGapMs: 50,
  keyHoldMs: 60,
  glideMs: 300,
  pathRate: PATH_RATE
}
