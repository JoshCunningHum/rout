export interface RecordOptions {
  mousePaths: boolean
  keyHoldTimes: boolean
  keyDelays: boolean
  pauses: boolean
  switchFirst: boolean
  // Part of the title of the window to switch to.
  app: string
}

// What a recording keeps, shared by every space. See docs/design/actions.md, Recording. It moves to the
// settings table once there is a settings page.
export function useRecordOptions() {
  return useLocalStorage<RecordOptions>('rout:record-options', {
    mousePaths: true,
    keyHoldTimes: true,
    keyDelays: true,
    pauses: true,
    switchFirst: false,
    app: ''
  }, { mergeDefaults: true })
}
