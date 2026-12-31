import type { ValueType } from '~/types/space'

// What a formula can call. See docs/design/values.md, Functions.

// `any` is what isn't known until the flow runs, such as an item of a list.
export type FormulaType = ValueType | 'any'

export interface FormulaFunction {
  params: { name: string, types: FormulaType[], optional?: boolean }[]
  result: FormulaType
}

// `text`, `text|list` for either, and a `?` at the end for one that can be left out.
function define(params: Record<string, string>, result: FormulaType): FormulaFunction {
  return {
    params: Object.entries(params).map(([name, type]) => ({
      name,
      types: type.replace('?', '').split('|') as FormulaType[],
      optional: type.endsWith('?')
    })),
    result
  }
}

const number = { n: 'number' }
const text = { text: 'text' }

export const FUNCTIONS: Record<string, FormulaFunction> = {
  round: define(number, 'number'),
  floor: define(number, 'number'),
  ceil: define(number, 'number'),
  abs: define(number, 'number'),
  min: define({ a: 'number', b: 'number' }, 'number'),
  max: define({ a: 'number', b: 'number' }, 'number'),
  random: define({ min: 'number', max: 'number' }, 'number'),

  length: define({ value: 'text|list' }, 'number'),
  upper: define(text, 'text'),
  lower: define(text, 'text'),
  trim: define(text, 'text'),
  replace: define({ text: 'text', find: 'text', with: 'text' }, 'text'),
  slice: define({ text: 'text', start: 'number', end: 'number?' }, 'text'),

  equals_exact: define({ a: 'text', b: 'text' }, 'boolean'),
  regex_test: define({ text: 'text', pattern: 'text' }, 'boolean'),
  regex_match: define({ text: 'text', pattern: 'text', group: 'number?' }, 'text'),

  to_text: define({ value: 'any' }, 'text'),
  to_number: define({ text: 'text', fallback: 'number?' }, 'number'),

  // `from` is what they are measured from: a screen's name or `desktop`. See lib/nodes/coordinates.ts.
  position: define({ x: 'number', y: 'number', from: 'text?' }, 'position'),
  get_x: define({ pos: 'position' }, 'number'),
  get_y: define({ pos: 'position' }, 'number'),
  distance: define({ a: 'position', b: 'position' }, 'number'),

  region: define({ left: 'number', top: 'number', right: 'number', bottom: 'number', from: 'text?' }, 'region'),
  center: define({ region: 'region' }, 'position'),
  width: define({ region: 'region' }, 'number'),
  height: define({ region: 'region' }, 'number'),
  random_point: define({ region: 'region' }, 'position'),
  contains_point: define({ region: 'region', pos: 'position' }, 'boolean'),

  red: define({ color: 'color' }, 'number'),
  green: define({ color: 'color' }, 'number'),
  blue: define({ color: 'color' }, 'number'),

  push: define({ list: 'list', item: 'any' }, 'list'),
  set_at: define({ list: 'list', index: 'number', item: 'any' }, 'list'),
  remove_at: define({ list: 'list', index: 'number' }, 'list'),
  includes: define({ list: 'list', item: 'any' }, 'boolean'),
  join: define({ list: 'list', separator: 'text' }, 'text'),
  split: define({ text: 'text', separator: 'text' }, 'list'),

  mouse_position: define({}, 'position'),
  pixel_color: define({ pos: 'position' }, 'color'),
  key_down: define({ key: 'text' }, 'boolean'),
  active_window_title: define({}, 'text'),
  active_window_exe: define({}, 'text'),
  now: define({}, 'number'),
  hour: define({}, 'number'),
  minute: define({}, 'number'),
  weekday: define({}, 'number')
}
