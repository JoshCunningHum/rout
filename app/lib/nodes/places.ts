import { toValue, valuesIn, variablesIn } from '~/lib/analyzer/values'
import { EvaluateError, evaluate, type Vector } from '~/lib/formula/evaluate'
import { FormulaError } from '~/lib/formula/parse'
import { readPosition } from './coordinates'
import type { ReadVariable } from './variables'

// Where a position is, as far as that is known before the space runs.

export interface Place {
  x: number
  y: number
  // Empty for the focused window.
  from: string
  // Written as plain numbers, so it's always there.
  isFixed: boolean
  // It was worked out with what variables or parameters start with, and can be somewhere else later.
  usesVariables: boolean
}

const RANDOM = ['random', 'random_point']

// Nothing when it can't be worked out, or when it's somewhere else every time.
export function placeOf(text: string, variables: readonly ReadVariable[]): Place | undefined {
  const fixed = readPosition(text)
  if (fixed) return { ...fixed, isFixed: true, usesVariables: false }
  if (!text.trim()) return
  try {
    const value = toValue(text, variables, 'position')
    if ([...valuesIn(value)].some(inside => inside.kind === 'call' && RANDOM.includes(inside.function))) return
    const { numbers, from } = evaluate(text, variables, 'position') as Vector
    const [x, y] = numbers.map(Math.round) as [number, number]
    return { x, y, from: from === 'window' ? '' : from, isFixed: false, usesVariables: variablesIn(value).size > 0 }
  } catch (error) {
    if (error instanceof EvaluateError || error instanceof FormulaError) return
    throw error
  }
}

export function measuredFrom(from: string): string {
  if (!from) return 'the focused window'
  return from === 'desktop' ? 'the whole desktop' : `the screen ${from}`
}
