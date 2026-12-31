import type { Variable } from '~/types/space'

// Formulas with the text of what they give, in every script. The tests here check how they are written, and
// the self-test for Windows (scripts/build-selftest.ts) works them out in AHK.

export const CASE_VARIABLES: Variable[] = [
  { id: 'v1', name: 'health', type: 'number', initial: 30 },
  { id: 'v2', name: 'Health', type: 'number', initial: 70 },
  { id: 'v3', name: 'name', type: 'text', initial: 'Player "One"; `2`' },
  { id: 'v4', name: 'spot', type: 'position', initial: { x: 100, y: 200, origin: { kind: 'desktop' } } },
  { id: 'v5', name: 'area', type: 'region', initial: { left: 0, top: 0, right: 400, bottom: 300, origin: { kind: 'desktop' } } },
  { id: 'v6', name: 'items', type: 'list', initial: [1, 'two', true, [3, false]] },
  { id: 'v7', name: 'on', type: 'boolean', initial: true },
  { id: 'v8', name: 'tint', type: 'color', initial: '#FF8800' }
]

export const FORMULA_CASES: [formula: string, gives: string][] = [
  // Numbers
  ['1 + 2 * 3', '7'],
  ['(1 + 2) * 3', '9'],
  ['10 - (4 - 3)', '9'],
  ['1000 / 2', '500'],
  ['7 / 2', '3.5'],
  ['0.1 + 0.2', '0.30000000000000004'],
  ['0.5 * 0.2', '0.1'],
  ['-7 % 3', '-1'],
  ['7.5 % 2', '1.5'],
  ['-(2 + 3)', '-5'],
  ['- -5', '5'],
  ['5 - -5', '10'],
  ['$health + $Health', '100'],
  ['round(2.7)', '3'],
  ['floor(-2.1)', '-3'],
  ['ceil(2.1)', '3'],
  ['abs(-5)', '5'],
  ['min(3, 8) + max(3, 8)', '11'],
  ['random(5, 5)', '5'],
  // Text
  ['\'a\' + 1 + true', 'a1true'],
  ['1 + 2 + \'a\'', '3a'],
  ['\'At \' + $spot', 'At (100, 200)'],
  ['$name', 'Player "One"; `2`'],
  ['length(\'hello\')', '5'],
  ['upper(\'gg\') + lower(\'GG\')', 'GGgg'],
  ['\'[\' + trim(\'  hi  \') + \']\'', '[hi]'],
  ['replace(\'1,250,000\', \',\', \'\')', '1250000'],
  ['replace(\'abc\', \'\', \'x\')', 'abc'],
  ['slice(\'level 12\', 0, 5)', 'level'],
  ['slice(\'level 12\', 6)', '12'],
  ['slice(\'level 12\', 6, 6)', ''],
  ['slice(\'level 12\', -2)', '12'],
  // Comparing
  ['1 == 1', 'true'],
  ['\'Start\' == \'sTART\'', 'true'],
  ['\'10\' == \'10.0\'', 'false'],
  ['\'É\' == \'é\'', 'true'],
  ['equals_exact(\'Start\', \'start\')', 'false'],
  ['\'Ranked game\' contains \'RANK\'', 'true'],
  ['\'abc\' contains \'\'', 'true'],
  ['\'abc\' startsWith \'AB\' && \'abc\' endsWith \'BC\'', 'true'],
  ['\'c\' endsWith \'abc\'', 'false'],
  ['2 < 3 && !(1 >= 1)', 'true'],
  ['$on == false', 'false'],
  ['$on || 1 / 0 > 1', 'true'],
  ['regex_test(\'HP: 50\', \'\\d+\')', 'true'],
  ['regex_test(\'i)x\', \'i\\)X\')', 'false'],
  ['regex_match(\'HP: 50/100\', \'(\\d+)/\', 1)', '50'],
  ['regex_match(\'HP\', \'\\d+\')', ''],
  // Converting
  ['to_number(\'50\') + 1', '51'],
  ['to_number(\' 1.5 \')', '1.5'],
  ['to_number(\'0x10\', -1)', '-1'],
  ['to_text(42) + to_text($on)', '42true'],
  // Positions and regions
  ['$spot + [-10, 5]', '(90, 205)'],
  ['([0, 0] + $spot) / 2', '(50, 100)'],
  ['2 * $spot', '(200, 400)'],
  ['-$spot', '(-100, -200)'],
  ['$spot == [100, 200]', 'true'],
  ['get_x($spot) + get_y($spot)', '300'],
  ['distance($spot, position(103, 204, \'desktop\'))', '5'],
  ['$area + [-5, -5, 5, 5]', '(-5, -5, 405, 305)'],
  ['center($area)', '(200, 150)'],
  ['center(region(0, 0, 11, 20, \'desktop\'))', '(5.5, 10)'],
  ['width($area) - height($area)', '100'],
  ['contains_point($area, $spot)', 'true'],
  ['contains_point($area, position(400, 0, \'desktop\'))', 'false'],
  ['contains_point($area, random_point($area))', 'true'],
  // Colors
  ['$tint', '#FF8800'],
  ['$tint == #ff8800', 'true'],
  ['red(#ff8800) + green(#ff8800) + blue(#ff8800)', '391'],
  // Lists
  ['$items', '[1, two, true, [3, false]]'],
  ['$items[1]', 'two'],
  ['to_text($items[2])', 'true'],
  ['$items[0] + 1', '2'],
  ['$items[3][0] * 2', '6'],
  ['length(push($items, 5)) + length($items)', '9'],
  ['set_at([1, 2], 0, 5)', '[5, 2]'],
  ['remove_at([1, 2], 0)', '[2]'],
  ['includes([1, \'Two\'], \'two\')', 'true'],
  ['includes([1], true)', 'false'],
  ['join([1, 2, 3], \' - \')', '1 - 2 - 3'],
  ['split(\'a,b,,c\', \',\')', '[a, b, , c]'],
  ['length(split(\'\', \',\'))', '1'],
  // Live
  ['now() > 1700000000000', 'true'],
  ['hour() >= 0 && hour() < 24 && minute() < 60 && weekday() < 7', 'true'],
  ['distance(mouse_position(), mouse_position()) < 500', 'true'],
  ['red(pixel_color(mouse_position())) < 256', 'true'],
  ['key_down(\'<C-F24>\')', 'false']
]

// These end the flow with an error.
export const FORMULA_ERRORS = ['$health / 0', '$health % 0', '$items[9]', '$items[1] * 2', 'to_number(\'abc\')', 'distance([0, 0], position(0, 0, \'No such screen\'))']
