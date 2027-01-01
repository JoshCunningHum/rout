// The size of the variables popup, the same for every space. The height is the most it can be, and nothing is the normal one.
export const useVariablesSize = createSharedComposable(() =>
  useLocalStorage<{ width?: number, height?: number }>('rout:variables-size', {}))
