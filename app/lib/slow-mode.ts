// Slow mode: a running space waits after each node, so you can follow what its flows do.
export interface SlowMode {
  isOn: boolean
  // In ms. Kept while it's off.
  delay: number
}

export const DEFAULT_SLOW_MODE: SlowMode = { isOn: false, delay: 1000 }
export const SLOW_DELAY = { min: 100, max: 5000, step: 100 }
