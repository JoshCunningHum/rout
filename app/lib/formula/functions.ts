import type { ValueType } from '~/types/space'

// What a formula can call. See docs/design/values.md, Functions.

// `any` is what isn't known until the flow runs, such as an item of a list.
export type FormulaType = ValueType | 'any'

export interface FormulaFunction {
  params: { name: string, types: FormulaType[], optional?: boolean }[]
  // How many of the last params can be given again and again.
  repeats?: number
  result: FormulaType
  // Shown in the suggestions and the list of functions.
  description: string
  example: string
}

// `text`, `text|list` for either, and a `?` at the end for one that can be left out.
function define(params: Record<string, string>, result: FormulaType, description: string, example: string, repeats?: number): FormulaFunction {
  return {
    params: Object.entries(params).map(([name, type]) => ({
      name,
      types: type.replace('?', '').split('|') as FormulaType[],
      optional: type.endsWith('?')
    })),
    repeats,
    result,
    description,
    example
  }
}

const number = { n: 'number' }
const text = { text: 'text' }
const region = { region: 'region' }
const color = { color: 'color' }

// The param that an argument is for.
export function paramAt({ params, repeats }: FormulaFunction, index: number) {
  return params[index < params.length || !repeats ? index : params.length - repeats + (index - params.length) % repeats]
}

// See lib/nodes/coordinates.ts.
const FROM = '`from` is what it\'s measured from: a screen such as \'main\', or \'desktop\'. Without it, that\'s the focused window.'

export const FUNCTION_GROUPS: { title: string, functions: Record<string, FormulaFunction> }[] = [
  {
    title: 'Number',
    functions: {
      round: define(number, 'number', 'The nearest whole number.', 'round(2.7)'),
      floor: define(number, 'number', 'Rounds down to a whole number.', 'floor(2.7)'),
      ceil: define(number, 'number', 'Rounds up to a whole number.', 'ceil(2.1)'),
      abs: define(number, 'number', 'The number without its minus sign.', 'abs(-5)'),
      min: define({ a: 'number', b: 'number' }, 'number', 'The smaller of two numbers.', 'min(3, 8)'),
      max: define({ a: 'number', b: 'number' }, 'number', 'The larger of two numbers.', 'max(3, 8)'),
      random: define({ min: 'number', max: 'number' }, 'number', 'A random number from `min` to `max`, a new one each time. It has decimals, so use `round()` for a whole number.', 'round(random(100, 250))')
    }
  },
  {
    title: 'Text',
    functions: {
      length: define({ value: 'text|list|dictionary' }, 'number', 'How many characters a text has, or how many items a list or dictionary has.', 'length(\'hello\')'),
      upper: define(text, 'text', 'The text in upper case.', 'upper(\'gg\')'),
      lower: define(text, 'text', 'The text in lower case.', 'lower(\'GG\')'),
      trim: define(text, 'text', 'The text without the spaces before and after it.', 'trim(\'  hi  \')'),
      replace: define({ text: 'text', find: 'text', with: 'text' }, 'text', 'The text with `find` replaced by `with`.', 'replace(\'1,250\', \',\', \'\')'),
      slice: define({ text: 'text', start: 'number', end: 'number?' }, 'text', 'The text from `start` up to `end`, counted from 0. The character at `end` is left out. Without `end`, it goes on to the end of the text.', 'slice(\'level 12\', 0, 5)')
    }
  },
  {
    title: 'Matching',
    functions: {
      equals_exact: define({ a: 'text', b: 'text' }, 'boolean', 'Whether two texts are the same, including upper and lower case. `==` ignores those.', 'equals_exact(\'Start\', \'start\')'),
      regex_test: define({ text: 'text', pattern: 'text' }, 'boolean', 'Whether a regular expression matches somewhere in the text.', 'regex_test(\'HP: 50\', \'\\d+\')'),
      regex_match: define({ text: 'text', pattern: 'text', group: 'number?' }, 'text', 'The part of the text that a regular expression matches. Group 0 is all of it, and 1 is what the first `( )` in the pattern matches.', 'regex_match(\'HP: 50/100\', \'(\\d+)/\', 1)')
    }
  },
  {
    title: 'Convert',
    functions: {
      to_text: define({ value: 'any' }, 'text', 'Turns any value into text. Joining with `+` does this by itself.', 'to_text(42)'),
      to_number: define({ text: 'text', fallback: 'number?' }, 'number', 'Turns text into a number. `fallback` is used when the text isn\'t one.', 'to_number(\'50\', 0)')
    }
  },
  {
    title: 'Position',
    functions: {
      position: define({ x: 'number', y: 'number', from: 'text?' }, 'position', `A place on the screen. ${FROM}`, 'position(40, 80, \'main\')'),
      get_x: define({ pos: 'position' }, 'number', 'How far to the right a position is.', 'get_x(mouse_position())'),
      get_y: define({ pos: 'position' }, 'number', 'How far down a position is.', 'get_y(mouse_position())'),
      distance: define({ a: 'position', b: 'position' }, 'number', 'How far apart two positions are.', 'distance(mouse_position(), [400, 300])')
    }
  },
  {
    title: 'Region',
    functions: {
      region: define({ left: 'number', top: 'number', right: 'number', bottom: 'number', from: 'text?' }, 'region', `A rectangle on the screen, by its four sides. ${FROM}`, 'region(0, 0, 400, 300, \'main\')'),
      area_around_point: define({ pos: 'position', radius: 'number', radius_y: 'number?' }, 'region', 'The region around a position, `radius` to each side of it. With `radius_y`, that is how far it goes up and down.', 'area_around_point(mouse_position(), 200, 50)'),
      set_sides: define({ region: 'region', index: 'number', value: 'number' }, 'region', 'Gives a new region with one or more sides changed, and leaves the original as it is: 0 is left, 1 is top, 2 is right and 3 is bottom. Add another `index, value` for each side.', 'set_sides([0, 0, 400, 300], 1, 50, 3, 250)', 2),
      set_from: define({ place: 'position|region', from: 'text' }, 'any', 'The same numbers, measured from something else: a screen such as \'main\', \'desktop\', or \'window\' for the focused window. It doesn\'t keep the same spot on the screen.', 'set_from([0, 0, 400, 300], \'main\')'),
      center: define(region, 'position', 'The middle of a region.', 'center([0, 0, 400, 300])'),
      width: define(region, 'number', 'How wide a region is.', 'width([0, 0, 400, 300])'),
      height: define(region, 'number', 'How high a region is.', 'height([0, 0, 400, 300])'),
      random_point: define(region, 'position', 'A random position inside a region, a new one each time.', 'random_point([0, 0, 400, 300])'),
      contains_point: define({ region: 'region', pos: 'position' }, 'boolean', 'Whether a position is inside a region.', 'contains_point([0, 0, 400, 300], mouse_position())')
    }
  },
  {
    title: 'Color',
    functions: {
      red: define(color, 'number', 'How much red is in a color.', 'red(#ff8800)'),
      green: define(color, 'number', 'How much green is in a color.', 'green(#ff8800)'),
      blue: define(color, 'number', 'How much blue is in a color.', 'blue(#ff8800)')
    }
  },
  {
    title: 'List',
    functions: {
      push: define({ list: 'list', item: 'any' }, 'list', 'A new list with the item added at the end. The old one doesn\'t change, so save the result in a variable.', 'push({1, 2}, 3)'),
      set_at: define({ list: 'list', index: 'number', item: 'any' }, 'list', 'A new list with another item in one place, counted from 0.', 'set_at({1, 2}, 0, 5)'),
      remove_at: define({ list: 'list', index: 'number' }, 'list', 'A new list without the item in one place, counted from 0.', 'remove_at({1, 2}, 0)'),
      includes: define({ list: 'list', item: 'any' }, 'boolean', 'Whether an item is in the list.', 'includes({1, 2, 3}, 2)'),
      join: define({ list: 'list', separator: 'text' }, 'text', 'All items as one text, with the separator between them.', 'join({1, 2, 3}, \', \')'),
      split: define({ text: 'text', separator: 'text' }, 'list', 'Cuts a text into a list, at each separator.', 'split(\'a,b,c\', \',\')')
    }
  },
  {
    title: 'Dictionary',
    functions: {
      set_key: define({ dictionary: 'dictionary', key: 'text|number', value: 'any' }, 'dictionary', 'A new dictionary with a value for this key, which is added when it isn\'t there. The old one doesn\'t change, so save the result in a variable. Add another `key, value` for each one to set.', 'set_key({\'hp\': 50}, \'mp\', 20)', 2),
      remove_key: define({ dictionary: 'dictionary', key: 'text|number' }, 'dictionary', 'A new dictionary without this key. It stays the same when the key isn\'t there.', 'remove_key({\'hp\': 50, \'mp\': 20}, \'mp\')'),
      has_key: define({ dictionary: 'dictionary', key: 'text|number' }, 'boolean', 'Whether the dictionary has this key. `1` and `\'1\'` are two keys, and so are `\'HP\'` and `\'hp\'`.', 'has_key({\'hp\': 50}, \'hp\')'),
      get_key: define({ dictionary: 'dictionary', key: 'text|number', fallback: 'any' }, 'any', 'The value of a key, or `fallback` when the key isn\'t there. With `[ ]` or a dot, a missing key ends the flow.', 'get_key({\'hp\': 50}, \'mp\', 0)'),
      keys: define({ dictionary: 'dictionary' }, 'list', 'All keys as a list, in the order they were added.', 'keys({\'hp\': 50, \'mp\': 20})'),
      values: define({ dictionary: 'dictionary' }, 'list', 'All values as a list, in the order they were added.', 'values({\'hp\': 50, \'mp\': 20})')
    }
  },
  {
    title: 'Live',
    functions: {
      mouse_position: define({}, 'position', 'Where the mouse is right now.', 'mouse_position()'),
      pixel_color: define({ pos: 'position' }, 'color', 'The color on the screen at a position.', 'pixel_color(mouse_position())'),
      key_down: define({ key: 'text' }, 'boolean', 'Whether a key is held down right now.', 'key_down(\'<Space>\')'),
      active_window_title: define({}, 'text', 'The title of the active window.', 'active_window_title() contains \'Ranked\''),
      active_window_exe: define({}, 'text', 'The file name of the program that the active window belongs to.', 'active_window_exe() == \'game.exe\''),
      now: define({}, 'number', 'The current time in milliseconds. Subtract an earlier one to see how much time went by.', 'now()'),
      hour: define({}, 'number', 'The hour of the day right now.', 'hour() >= 18'),
      minute: define({}, 'number', 'The minute of the hour right now.', 'minute() == 30'),
      weekday: define({}, 'number', 'The day of the week right now, from 0 for Sunday to 6 for Saturday.', 'weekday() == 6')
    }
  }
]

export const FUNCTIONS: Record<string, FormulaFunction> = Object.assign({}, ...FUNCTION_GROUPS.map(({ functions }) => functions))

// These give something else each time, or need a flow that runs.
export const LIVE_FUNCTIONS = new Set([...Object.keys(FUNCTION_GROUPS.find(({ title }) => title === 'Live')!.functions), 'random', 'random_point'])
