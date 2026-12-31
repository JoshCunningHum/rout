// What scripts use until there is a settings page. See docs/design/settings.md.
export interface ScriptSettings {
  panicKey: string
  // Typing, in ms.
  typingGapMs: number
  keyGapMs: number
  keyHoldMs: number
}

export const SCRIPT_SETTINGS: ScriptSettings = {
  panicKey: '<C-A-F12>',
  typingGapMs: 100,
  keyGapMs: 50,
  keyHoldMs: 60
}
