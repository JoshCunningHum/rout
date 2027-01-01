// Writes one AHK script that checks the translator on Windows: `just selftest`. It runs without rout, and with
// routd.exe next to it, it also checks how that is called.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCRIPT_SETTINGS } from '../app/constants/script-settings'
import type { Program } from '../app/lib/analyzer/program'
import { optimize } from '../app/lib/analyzer/optimize'
import { operation, literal, toValue } from '../app/lib/analyzer/values'
import { workedOut } from '../app/lib/formula/evaluate'
import { newSchedule } from '../app/lib/nodes/schedule'
import { draft } from '../app/lib/nodes/values'
import { ahk } from '../app/lib/translators/ahk'
import { HEADER, RUNTIME } from '../app/lib/translators/ahk/bundle'
import { heldKeys, hotkeyOf } from '../app/lib/translators/ahk/keys'
import { classNameOf } from '../app/lib/translators/ahk/space'
import { quoted, uniqueNames } from '../app/lib/translators/ahk/text'
import { createWriter, literalCode } from '../app/lib/translators/ahk/values'
import type { Variable } from '../app/types/space'
import { FLOW_CASES, log, N, programOf, rows, type Spec } from '../test/flow-cases'
import { CASE_VARIABLES, FORMULA_CASES, FORMULA_ERRORS } from '../test/formula-cases'

const TRACE: Variable = { id: 'trace', name: 'trace', type: 'text', initial: '' }

// A log does nothing outside of rout, so here it adds to a variable.
function traced(program: Program): Program {
  const trace = { kind: 'variable' as const, variableId: TRACE.id }
  return {
    ...program,
    variables: [...program.variables, TRACE],
    steps: program.steps.map((step) => {
      const { action } = step
      if (action.kind !== 'log') return step
      const value = operation('+', operation('+', trace, action.message), literal('text', ' '))
      const { id, enabled, position } = action
      return { ...step, action: { id, enabled, position, kind: 'setVariable' as const, variableId: TRACE.id, value } }
    })
  }
}

const translate = (program: Program, id: string) =>
  ahk.translate(program, { space: { id, name: id }, settings: SCRIPT_SETTINGS, titleOf: id => id, paths: new Map() })
const translated = (program: Program, id: string, isLive = false) => translate(traced(program), id)[isLive ? 'liveCode' : 'code']

// Formulas

const names = uniqueNames(CASE_VARIABLES.map(({ name }) => name), 'v_')
const write = createWriter(CASE_VARIABLES, new Map(CASE_VARIABLES.map(({ id }, index) => [id, `SelfTestValues.${names[index]}`])))
const code = (formula: string) => write.value(toValue(formula, CASE_VARIABLES), 'any')

const formulas = `class SelfTestValues {
${workedOut(CASE_VARIABLES).map(({ initial }, index) => `  static ${names[index]} := ${literalCode(initial)}`).join('\n')}
}

SelfTestFormulas() {
${FORMULA_CASES.map(([formula, gives]) => `  SelfTest.Formula(${quoted(formula)}, () => RoutValue.Text(${code(formula)}), ${quoted(gives)})`).join('\n')}
${FORMULA_ERRORS.map(formula => `  SelfTest.Fails(${quoted(formula)}, () => ${code(formula)})`).join('\n')}
}`

// Flows, as they are, optimized, and as rout runs them

const flows = FLOW_CASES.flatMap(({ name, specs, wires, logs, endsWithMistake }, index) => {
  const program = programOf(specs, wires)
  return ['', ', optimized', ', live'].map((variant, at) => {
    const id = `${index + 1}_${at}`
    const code = translated(at ? optimize(program) : program, id, at === 2)
    return { name: name + variant, className: classNameOf(id), code, logs, mistakes: Number(endsWithMistake ?? false) }
  })
})

const key = (id: string, keys: string, waitTimeoutMS = -1): Spec => [id, 'triggerKey', { keys, waitTimeoutMS }]
const triggers = translated(programOf([
  key('start', '<F24>'), log('a'), key('again', '<F24>', 2000), log('b'), key('late', '<F23>', 100), log('c'),
  ['guard', 'if', rows('$n == 1')], key('one', '<F22>'), log('first'), key('two', '<F22>'), log('second'),
  key('short', '<F13>'), log('shortLog', '\'short\''), key('long', '<F13><F14>'), log('longLog', '\'long\''), key('longer', '<F13><F15><C-F16>'), log('longerLog', '\'longer\''),
  key('ask', '<F17>'), key('both', '<F18><F19>', 2000), log('bothLog', '\'both\''),
  ['clock', 'if', rows('$n == 5')], ['time', 'triggerTime', { schedule: { ...newSchedule(), every: { amount: draft('1'), unit: 'seconds' } } }], log('timeLog', '\'time\''),
  key('forever', '<F21>'), log('loop'), ['hold', 'pressKeys', { keys: '<F20>', mode: 'down' }],
  ['repeat', 'loop', { repeat: { kind: 'forever', count: draft('1'), condition: { kind: 'formula', value: draft('true') } } }], ['rest', 'wait', { ms: draft('10') }]
], [
  'start > a', 'a > again', 'again > b', 'b > late', 'late > c', 'guard.r0 > one', 'one > first', 'two > second',
  'short > shortLog', 'long > longLog', 'longer > longerLog', 'ask > both', 'both > bothLog', 'clock.r0 > time', 'time > timeLog',
  'forever > loop', 'loop > hold', 'hold > repeat', 'repeat.body > rest', 'rest > repeat'
], { variables: [N] }), 'Triggers').replace(`class ${classNameOf('Triggers')} {`, 'class TriggerSpace {')

const position = { x: 1, y: 2, origin: { kind: 'window' as const } }
const scripts = translated(programOf([
  key('start', '<F24>'),
  ['script', 'script', { code: `vars.n += 2
vars.text := "
(
two
lines
)"
if !vars.on
  vars.on := true
vars.spot := RoutPosition(3, 4)
vars.items := [1, 2]
vars.tint := "#ff8800"
sum := 0
for key, value in vars.stats
  sum += value
vars.stats := Map("sum", sum, "a", vars.stats["a"])
vars.stats := vars.stats.With("b", 5).Without("a")` }],
  log('all', '$n + \' \' + $text + \' \' + $on + \' \' + $spot + \' \' + length($items) + \' \' + $tint + \' \' + $stats')
], ['start > script', 'script > all'], {
  variables: [
    { ...N, initial: 10 }, { id: 'text', name: 'text', type: 'text', initial: '' }, { id: 'on', name: 'on', type: 'boolean', initial: false },
    { id: 'spot', name: 'spot', type: 'position', initial: position }, { id: 'items', name: 'items', type: 'list', initial: [] },
    { id: 'tint', name: 'tint', type: 'color', initial: '#000000' },
    { id: 'stats', name: 'stats', type: 'dictionary', values: ['number'], initial: { kind: 'draft', text: '\'a\': 1\n\'b\': 2' } }
  ]
}), 'Scripts').replace(`class ${classNameOf('Scripts')} {`, 'class ScriptSpace {')

// Two flows in the same function at once. The second one starts while the first one waits.
const during = (id: string, kind: 'wait' | 'log', change: object): Spec => [id, kind, { ...change, parentId: 'f' }]
const parameters = translated(programOf([
  key('one', '<F24>'), key('two', '<F23>'),
  ['f', 'function', {
    points: [{ id: 'in', label: 'in', direction: 'in', offset: 50 }],
    parameters: [{ id: 'name', name: 'name', type: 'text', initial: '' }, { id: 'spot', name: 'spot', type: 'position', initial: position }]
  }],
  during('wait', 'wait', { ms: draft('100') }), during('log', 'log', { message: draft('$name + $spot') }),
  ['first', 'functionCall', { functionId: 'f', values: { name: draft('\'a\''), spot: draft('[3, 4]') } }], ['second', 'functionCall', { functionId: 'f', values: { name: draft('\'b\'') } }]
], ['one > first', 'two > second', 'f.in > wait', 'wait > log']), 'Parameters').replace(`class ${classNameOf('Parameters')} {`, 'class ParameterSpace {')

// Keys

const NAMED = ['Space', 'lt', 'CR', 'Esc', 'Tab', 'BS', 'Del', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Up', 'Down', 'Left', 'Right']
const characters = Array.from({ length: 94 }, (_, index) => String.fromCharCode(33 + index))
const keys = [
  ...characters.map(character => character === '<' ? '<lt>' : character),
  ...[...NAMED, ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`)].flatMap(name => [`<${name}>`, `<C-A-S-D-${name}>`])
]
const listOf = (texts: string[]) => `[${texts.map(quoted).join(', ')}]`

const script = `${[
  '; Made with rout. Checks how its scripts work on this computer.',
  HEADER,
  `global SELF_TEST_KEYS := ${listOf([...new Set(keys.map(hotkeyOf))])}`,
  `global SELF_TEST_TEXT := ${quoted('Hello "World"; {Enter} ^+!# `é` 😀\n\tsecond line')}`,
  `global SELF_TEST_CHARACTERS := ${quoted(characters.join(''))}`,
  `global SELF_TEST_PRESSES := [${characters.map(character => listOf(heldKeys(character))).join(', ')}]`,
  `global SELF_TEST_FLOWS := [\n${flows.map(({ name, className, logs, mistakes }) => `  { name: ${quoted(name)}, space: ${className}, logs: ${quoted(logs)}, mistakes: ${mistakes} }`).join(',\n')}\n]`,
  'SelfTest.Run()',
  readFileSync(join(import.meta.dirname, 'selftest.ahk'), 'utf8').trim(),
  formulas,
  triggers,
  scripts,
  parameters,
  ...flows.map(flow => flow.code),
  RUNTIME
].join('\n\n')}\n`

const folder = join(import.meta.dirname, '../src-tauri/target/selftest')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, 'rout-selftest.ahk'), script)
console.log(`Wrote ${join(folder, 'rout-selftest.ahk')}`)

// A space as routd runs it, for scripts/check-running.ps1. Its flow calls a function, moves the mouse to where it is, reads
// what is around it, and ends by a mistake. It also has the overlay, and one that can't be made is a second mistake.
const mistake = translate(programOf(
  [key('start', '<F19>'), ['f', 'function', { points: [{ id: 'in', label: 'in', direction: 'in', offset: 50 }, { id: 'done', label: 'done', direction: 'out', offset: 50 }] }],
    ['inside', 'log', { message: draft('\'Inside\''), parentId: 'f' }], ['call', 'functionCall', { functionId: 'f' }],
    ['move', 'moveMouse', { to: draft('mouse_position()') }], ['read', 'detectText', { region: draft('area_around_point(mouse_position(), 60)'), texts: [{ id: 'found', text: { kind: 'literal', type: 'text', value: 'nothing like this' } }, { id: 'any' }] }],
    log('hello', '\'Hello\n\' + $n'), ['fail', 'setVariable', { variableId: 'n', value: draft('1 / $n') }]],
  ['start > call', 'f.in > inside', 'inside > f.done', 'call.done > move', 'move > read', 'read.found > hello', 'read.any > hello', 'read.notFound > hello', 'hello > fail'], { overrides: { overlay: 'topRight' }, variables: [
    N, { id: 'text', name: 'text', type: 'text', initial: 'a "b" \\\n\tc' }, { id: 'on', name: 'on', type: 'boolean', initial: true },
    { id: 'spot', name: 'spot', type: 'position', initial: position }, { id: 'items', name: 'items', type: 'list', initial: [1, 'two', false] },
    { id: 'stats', name: 'stats', type: 'dictionary', initial: { kind: 'draft', text: '\'a\': 1\n1: true' } }
  ] }
), 'Live')
const live = ahk.bundle([mistake], SCRIPT_SETTINGS, { isLive: true })
mkdirSync(join(folder, 'live'), { recursive: true })
writeFileSync(join(folder, 'live', 'space.ahk'), `${live}
RoutInput.Down("F20")
SetTimer () => RoutFlow({ space: ${classNameOf('Live')}, trigger: ${classNameOf('Live')}.triggers[1], name: "t1", isRunning: false }).Run(), -100
`)
