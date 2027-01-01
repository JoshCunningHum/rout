// The settings for every space. They are saved on this computer, and never in a space or its file.
export const useAppSettings = createSharedComposable(() => useLocalStorage('rout:settings', {
  snapToGrid: false,
  lineUp: false,
  levelPoints: false
}, { mergeDefaults: true }))
