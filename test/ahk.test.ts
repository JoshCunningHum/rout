import { describe, expect, it } from 'vitest'
import { SCRIPT_SETTINGS } from '~/constants/script-settings'
import { optimize } from '~/lib/analyzer/optimize'
import { toCondition, toValue } from '~/lib/analyzer/values'
import { FUNCTIONS } from '~/lib/formula/functions'
import { newSchedule } from '~/lib/nodes/schedule'
import { draft, emptyCondition } from '~/lib/nodes/values'
import { ahk } from '~/lib/translators/ahk'
import { RUNTIME } from '~/lib/translators/ahk/bundle'
import { heldKeys, hotkeyOf, unknownKeys } from '~/lib/translators/ahk/keys'
import { comment, quoted, uniqueNames } from '~/lib/translators/ahk/text'
import { createWriter } from '~/lib/translators/ahk/values'
import type { Condition, SpaceGraph } from '~/types/space'
import { FLOW_CASES, log, programOf, rows, type Spec } from './flow-cases'
import { CASE_VARIABLES, FORMULA_CASES, FORMULA_ERRORS } from './formula-cases'
import { runEntry } from './run-program'

const PATHS = new Map([['path', { id: 'path', origin: { kind: 'window' as const }, rate: 250, points: '1,2,-3,4' }]])
const OPTIONS = { settings: SCRIPT_SETTINGS, titleOf: (id: string) => id, paths: PATHS }

const write = createWriter(CASE_VARIABLES, new Map(CASE_VARIABLES.map(({ id, name }) => [id, `$${name}`])))
const code = (formula: string) => write.value(toValue(formula, CASE_VARIABLES))

function translated(specs: Spec[], wires: string[] = [], rest: Partial<SpaceGraph> = {}, space = { id: 'a-1', name: 'Test' }) {
  return ahk.translate(programOf(specs, wires, rest), { ...OPTIONS, space })
}
const key: Spec = ['k', 'triggerKey', { keys: '<F5>' }]
// The lines of the only step after a trigger.
function step(kind: Spec[1], change: object, rest: Partial<SpaceGraph> = {}) {
  const text = translated([key, ['x', kind, change]], ['k > x'], rest).code
  return /static s1\(flow\) \{\n([\s\S]*?)\n {2}\}/.exec(text)![1]!.split('\n').map(line => line.slice(4))
}

// Quotes and brackets that don't match would keep a script from loading.
function isBalanced(text: string): boolean {
  const open: string[] = []
  let quote = ''
  for (let at = 0; at < text.length; at++) {
    const character = text[at]!
    if (character === '`') at++
    else if (character === '\n' && quote) return false
    else if (quote) quote = character === quote ? '' : quote
    else if (character === '"' || character === '\'') quote = character
    else if (character === ';' && /\s/.test(text[at - 1] ?? '\n')) at = text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at) - 1
    else if ('([{'.includes(character)) open.push(character)
    else if (')]}'.includes(character) && open.pop() !== '([{'[')]}'.indexOf(character)]) return false
  }
  return !quote && !open.length
}

describe('text', () => {
  it('keeps everything in quotes', () => {
    expect(quoted('a "b" `c` ; d\n\te')).toBe('"a `"b`" ``c`` `; d`n`te"')
  })
  it('keeps comments on one line', () => {
    expect(comment('a\nMsgBox\r\u2028b')).toBe('; a MsgBox b')
  })
  it('tells names apart that AHK doesn\'t', () => {
    expect(uniqueNames(['health', 'Health', 'health_2'], 'v_')).toEqual(['v_health', 'v_Health_2', 'v_health_2_2'])
  })
})

describe('keys', () => {
  it.each([
    ['a', 'a'], ['G', '+g'], ['!', '!'], ['<C-S-e>', '^+e'], ['<S-C-E>', '^+e'], ['<D-lt>', '#<'], ['<CR>', 'Enter'],
    ['<A-PageUp>', '!PgUp'], ['<f12>', 'F12'], ['<C-->', '^-'], ['<Space>', 'Space']
  ])('writes %s', (press, hotkey) => expect(hotkeyOf(press)).toBe(hotkey))
  it('says what is held', () => expect(heldKeys('<C-S-1>')).toEqual(['Ctrl', 'Shift', '1']))
  it('finds keys that AHK doesn\'t have', () => expect(unknownKeys('a<Return><F25><M-a><Esc>')).toEqual(['<Return>', '<F25>', '<M-a>']))
})

describe('values', () => {
  it.each([
    ['1 + 2 * 3', '1 + 2 * 3'],
    ['(1 + 2) * 3', '(1 + 2) * 3'],
    ['10 - (4 - 3)', '10 - (4 - 3)'],
    ['- -5', '-(-5)'],
    ['$health % 5', 'Mod($health, 5)'],
    ['$health < 5 && !$on', '$health < 5 && !$on'],
    ['($health > 1) == $on', '$health > 1 = $on'],
    ['$name + $health', '$name . RoutValue.Text($health)'],
    ['$name + (1 + $health)', '$name . RoutValue.Text(1 + $health)'],
    ['$name + $on', '$name . RoutValue.Text(RoutValue.Truth($on))'],
    ['$name != \'a\'', '!RoutValue.Equal($name, "a")'],
    ['$spot - [10, 5]', 'RoutValue.Subtract($spot, RoutPosition(10, 5))'],
    ['position(1, 2, \'main\')', 'RoutPosition(1, 2, "main")'],
    ['$items[0] > 5', 'RoutValue.Need(RoutValue.At($items, 0), "number") > 5'],
    ['{1, true}', '[1, RoutValue.Truth(true)]'],
    ['get_x($spot + [1, 2])', '(RoutValue.Add($spot, RoutPosition(1, 2))).x'],
    ['regex_test($name, \'a)b\')', 'RoutValue.RegexTest($name, "a)b")'],
    ['key_down(\'<C-Space>\')', 'RoutInput.IsHeld("^Space")']
  ])('writes %s', (formula, text) => expect(code(formula)).toBe(text))

  it('writes conditions', () => {
    const tree = (condition: Condition) => write.condition(toCondition(condition, CASE_VARIABLES))
    const [a, b] = [emptyCondition('$health < 5'), emptyCondition('$on || $health > 9')]
    expect(tree({ kind: 'group', match: 'all', conditions: [a, b] })).toBe('$health < 5 && ($on || $health > 9)')
    expect(tree({ kind: 'group', match: 'none', conditions: [a, b] })).toBe('!($health < 5 || $on || $health > 9)')
    expect(tree({ kind: 'compare', left: draft('$name'), operator: '==', right: draft('\'A\''), matchCase: true })).toBe('RoutValue.Equal($name, "A", true)')
    const exe = { compare: 'equals' as const, text: 'game.exe', matchCase: false }
    expect(tree({ kind: 'activeWindow', windows: [{ exe }, {}] })).toBe('RoutScreen.IsActive([{ exe: ["equals", "game.exe", false] }])')
  })

  it('only calls what the runtime has', () => {
    const own = new Set([...RUNTIME.matchAll(/^ {2}static (\w+)\(/gm)].map(match => match[1]!.toLowerCase()))
    const calls = [...FORMULA_CASES.map(([formula]) => formula), ...FORMULA_ERRORS].map(code).join('\n')
    for (const [, name] of calls.matchAll(/Rout(?:Value|Screen|Input)\.(\w+)\(/g)) expect(own).toContain(name!.toLowerCase())
  })

  it('has a case for every function that doesn\'t depend on the active window', () => {
    const formulas = FORMULA_CASES.map(([formula]) => formula).join(' ')
    expect(Object.keys(FUNCTIONS).filter(name => !formulas.includes(`${name}(`))).toEqual(['active_window_title', 'active_window_exe'])
  })

  it.each([...FORMULA_CASES.map(([formula]) => formula), ...FORMULA_ERRORS])('closes everything in %s', formula => expect(isBalanced(code(formula))).toBe(true))
})

describe('steps', () => {
  it.each<[Spec[1], object, string[]]>([
    ['click', { button: 'right', at: draft('[1, 2]'), modifiers: ['shift', 'ctrl'], count: draft('2'), gapMs: draft('40') },
      ['flow.Click("RButton", 2, RoutPosition(1, 2), ["Ctrl", "Shift"], , 40)', 'return ""']],
    ['click', { mode: 'down' }, ['flow.ButtonDown("LButton")', 'return ""']],
    ['moveMouse', { to: draft('mouse_position()') }, ['flow.MoveTo(RoutScreen.Mouse())', 'return ""']],
    ['moveMouse', { to: draft('[1, 2]'), motion: 'glide' }, ['flow.GlideTo(RoutPosition(1, 2), 300, 500)', 'return ""']],
    ['moveMouse', { to: draft('[1, 2]'), motion: 'path', pathId: 'path' }, ['flow.MoveAlong(this.p1)', 'return ""']],
    ['moveMouse', { to: draft('[1, 2]'), motion: 'path', pathId: 'path', pathFromCursor: true }, ['flow.MoveAlong(this.p1, true)', 'return ""']],
    ['drag', { from: draft('[1, 2]'), to: draft('[3, 4]') }, ['flow.Drag("LButton", RoutPosition(1, 2), RoutPosition(3, 4))', 'return ""']],
    ['drag', { button: 'right', to: draft('[3, 4]'), modifiers: ['shift'], motion: 'glide' },
      ['flow.Drag("RButton", "", RoutPosition(3, 4), ["Shift"], 300, 500)', 'return ""']],
    ['drag', { to: draft('[3, 4]'), modifiers: ['ctrl'], motion: 'path', pathId: 'path' }, ['flow.DragAlong("LButton", this.p1, , ["Ctrl"])', 'return ""']],
    ['scroll', { direction: 'left', amount: draft('$n / 2') }, ['flow.Scroll("left", this.v_n / 2)', 'return ""']],
    ['scroll', { amount: draft('3'), at: draft('[1, 2]'), modifiers: ['ctrl'] }, ['flow.Scroll("down", 3, RoutPosition(1, 2), ["Ctrl"])', 'return ""']],
    ['pressKeys', { keys: 'G<C-s>' }, ['flow.Press([["Shift", "g"], ["Ctrl", "s"]], 60, 50)', 'return ""']],
    ['pressKeys', { keys: 'ab', timings: [{ holdMs: 5 }, { gapMs: 0 }] }, ['flow.Press([["a"], ["b"]], 60, 50, [[5, 50], [60, 0]])', 'return ""']],
    ['pressKeys', { keys: 'w', mode: 'down' }, ['flow.KeysDown([["w"]])', 'return ""']],
    ['typeText', { text: draft('\'gg "wp"\'') }, ['flow.Type("gg `"wp`"", 100)', 'return ""']],
    ['typeText', { text: draft('\'a\''), method: 'paste' }, ['flow.Paste("a")', 'return ""']],
    ['wait', { ms: draft('$n * 2') }, ['flow.Wait(this.v_n * 2)', 'return ""']],
    ['log', { message: draft('1') }, ['return ""']],
    ['setVariable', { variableId: 'n', value: draft('5') }, ['this.v_n := 5', 'return ""']],
    ['triggerKey', { keys: '<C-a>', waitTimeoutMS: 2000 }, ['return flow.WaitFor("^a", 2000) ? "" : ""']],
    ['triggerKey', { keys: 'g<C-d>', waitTimeoutMS: -1 }, ['return flow.WaitFor("g", -1, , , ["^d"]) ? "" : ""']],
    ['triggerTime', { schedule: { ...newSchedule(), every: { amount: draft('2'), unit: 'minutes' } }, waitTimeoutMS: 500 },
      ['return flow.WaitForTime({ every: 120000 }, 500) ? "" : ""']],
    ['triggerTime', { schedule: { ...newSchedule(), every: { amount: draft('$n'), unit: 'seconds' } }, waitTimeoutMS: 500 },
      ['return flow.WaitForTime({ every: (this.v_n) * 1000 }, 500) ? "" : ""']],
    ['triggerMouse', { button: 'left', modifiers: [], where: 'outside', range: draft('[0, 0, 5, 5]'), waitTimeoutMS: -1 },
      ['return flow.WaitFor("LButton", -1, RoutRegion(0, 0, 5, 5), false) ? "" : ""']],
    ['detectText', { texts: [{ id: 'found', text: draft('HP: "\\d+"') }], matchCase: true, waitTimeoutMS: 100 },
      ['found := RoutTool.ReadText(flow, ["HP: `"\\d+`""], true, "", 100)', 'if !found', '  return ""', 'return ""']],
    ['detectPixel', { at: draft('[1, 2]'), pixels: [{ id: 'found', color: draft('#ff8800'), tolerance: draft('5') }], waitTimeoutMS: 0 },
      ['found := RoutTool.FindPixel(flow, [{ color: "#ff8800", tolerance: 5 }], RoutTool.Point(RoutPosition(1, 2)), 0)', 'if !found', '  return ""', 'return ""']],
    ['detectPixel', { where: 'area', region: draft('[0, 0, 9, 9]'), pixels: [{ id: 'found', color: draft('#ff8800'), tolerance: draft('5') }], waitTimeoutMS: 0 },
      ['found := RoutTool.FindPixel(flow, [{ color: "#ff8800", tolerance: 5 }], RoutRegion(0, 0, 9, 9), 0)', 'if !found', '  return ""', 'return ""']],
    ['triggerScreen', { look: 'text', texts: [{ id: 'found', text: draft('EXP') }], region: draft('[0, 0, 9, 9]'), waitTimeoutMS: 500 },
      ['found := RoutTool.ReadText(flow, ["EXP"], false, RoutRegion(0, 0, 9, 9), 500)', 'if !found', '  return ""', 'return ""']],
    ['focusWindow', { find: [{ exe: { compare: 'equals', text: 'game.exe', matchCase: false } }], waitTimeoutMS: 500 },
      ['RoutWindow.Focus(flow, [{ exe: ["equals", "game.exe", false] }], 500)', 'return ""']],
    ['openProgram', { path: draft('\'C:\\a b.exe\''), args: [draft('\'n\' + $n'), draft('\'x y\'')], waitForExit: true },
      ['RoutProgram.Open(flow, "C:\\a b.exe", ["n" . RoutValue.Text(this.v_n), "x y"], "", true)', 'return ""']],
    ['openUrl', { url: draft('\'https://a.b\'') }, ['RoutProgram.OpenUrl("https://a.b")', 'return ""']],
    ['killProcess', { match: { compare: 'contains', text: 'game' }, all: true }, ['RoutProgram.Close("contains", "game", true)', 'return ""']],
    ['runCommand', { shell: 'cmd', command: draft('\'dir\''), waitTimeoutMS: 50 }, ['RoutProgram.Command(flow, "cmd", "dir", true, 50, false)', 'return ""']],
    ['copyPath', { from: draft('\'C:\\a\''), to: draft('\'C:\\b\'') }, ['RoutFile.Copy("C:\\a", "C:\\b", false)', 'return ""']],
    ['movePath', { from: draft('\'C:\\a\''), to: draft('\'C:\\b\''), overwrite: true }, ['RoutFile.Move("C:\\a", "C:\\b", true)', 'return ""']],
    ['deletePath', { path: draft('\'C:\\a\'') }, ['RoutFile.Delete("C:\\a", false)', 'return ""']],
    ['createFolder', { path: draft('\'C:\\a\'') }, ['RoutFile.CreateFolder("C:\\a")', 'return ""']],
    ['readFile', { path: draft('\'C:\\a\'') }, ['RoutFile.Read("C:\\a")', 'return ""']],
    ['writeFile', { path: draft('\'C:\\a\''), text: draft('\'n\' + $n'), mode: 'append' }, ['RoutFile.Write("C:\\a", "n" . RoutValue.Text(this.v_n), true)', 'return ""']],
    ['focusScreen', { screen: 'DELL "2"' }, ['RoutWindow.FocusScreen(flow, "DELL `"2`"")', 'return ""']]
  ])('writes %s', (kind, change, lines) => expect(step(kind, change)).toEqual(lines))

  it('goes on when something fails, if that is connected', () => {
    const { code } = translated([key, ['x', 'focusScreen', { screen: 'main' }], log('a'), log('b')], ['k > x', 'x.out > a', 'x.failed > b'])
    expect(code).toContain('if !flow.Attempt(RoutWindow, "FocusScreen", flow, "main")\n      return "s2"\n    return "s3"')
  })

  it('saves what a command and a file give', () => {
    const variables = [{ id: 't', name: 't', type: 'text' as const, initial: '' }]
    expect(step('readFile', { path: draft('\'C:\\a\''), saveTo: 't' }, { variables })[0]).toBe('this.v_t := RoutFile.Read("C:\\a")')
    const { code } = translated(
      [key, ['x', 'runCommand', { command: draft('\'dir\''), saveOutputTo: 't' }], log('a', '$t')], ['k > x', 'x.failed > a'], { variables }
    )
    expect(code).toContain('return "s2"\n    this.v_t := flow.result\n    return ""')
  })

  it('keeps where a position is measured from', () => {
    const spot = { id: 's', name: 'spot', type: 'position' as const, initial: { x: 1, y: 2, origin: { kind: 'screen' as const, screenId: 'main' } } }
    expect(step('setVariable', { variableId: 's', value: draft('[3, 4]') }, { variables: [spot] })[0]).toBe('this.v_spot := RoutValue.Settled(RoutPosition(3, 4))')
  })

  it('has each recorded path once, on lines that AHK can read', () => {
    const points = Array.from({ length: 20_000 }, (_, index) => index % 2 ? -index : index)
    const along = { motion: 'path', pathId: 'long', to: draft('[1, 2]') }
    const program = programOf([key, ['x', 'moveMouse', along], ['y', 'drag', along]], ['k > x', 'x > y'])
    const paths = new Map([['long', { id: 'long', origin: { kind: 'screen' as const, screenId: 'main' }, rate: 500, points: points.join() }]])
    const { code } = ahk.translate(program, { ...OPTIONS, space: { id: 'a', name: 'A' }, paths })
    expect(code.match(/RoutPath\(.*/g)).toEqual(['RoutPath("main", 500)'])
    expect(Math.max(...code.split('\n').map(line => line.length))).toBeLessThan(5000)
    expect([...code.matchAll(/this\.p1\.Add\("(.*)"\)/g)].map(match => match[1]).join().split(',').map(Number)).toEqual(points)
  })

  it('never has the picture that a position was picked on', () => {
    const click = { at: draft('[1, 2]') }
    const plain = translated([key, ['x', 'click', click]], ['k > x'])
    expect(translated([key, ['x', 'click', { ...click, pictures: { at: 'shot' } }]], ['k > x'])).toEqual(plain)
    expect(plain.pictures).toEqual([])
  })

  it('cuts out a picture once', () => {
    const image = { screenshotId: 'shot', target: { left: 0, top: 0, right: 5, bottom: 5 }, tolerance: draft('10') }
    const find = { images: [{ ...image, id: 'found' }], region: draft('[0, 0, 9, 9]') }
    const { pictures, needsRoutd } = translated([key, ['x', 'detectImage', find], ['y', 'detectImage', find]], ['k > x', 'x.found > y'])
    expect(pictures).toEqual([{ file: 'a_1-1.png', screenshotId: 'shot', target: image.target }])
    expect(needsRoutd).toBe(true)
  })

  it('goes on at the output of what it found', () => {
    const image = { screenshotId: 'shot', target: { left: 0, top: 0, right: 5, bottom: 5 }, tolerance: draft('10') }
    const images = [{ ...image, id: 'found', label: 'Blue' }, { ...image, id: 'b', target: { ...image.target, right: 9 }, tolerance: draft('$n') }]
    const specs: Spec[] = [key, ['x', 'detectImage', { images, region: draft('[0, 0, 9, 9]'), waitTimeoutMS: 100 }], log('a'), log('c')]
    const { code, pictures } = translated(specs, ['k > x', 'x.found > a', 'x.b > c'])
    expect(pictures.map(({ file }) => file)).toEqual(['a_1-1.png', 'a_1-2.png'])
    expect(code).toContain('RoutTool.FindImage(flow, [{ file: "a_1-1.png", tolerance: 10 }, { file: "a_1-2.png", tolerance: this.v_n }], RoutRegion(0, 0, 9, 9), 100, ["Blue", "Image 2"])')
    expect(code).toMatch(/return \["s\d+", "s\d+"\]\[found\.which\]/)

    const texts = [{ id: 'found', text: draft('EXP') }, { id: 'b' }]
    const read = translated([key, ['x', 'detectText', { texts, region: draft('[0, 0, 9, 9]') }], log('a')], ['k > x', 'x.b > a']).code
    expect(read).toContain('RoutTool.ReadText(flow, ["EXP", ""], false, RoutRegion(0, 0, 9, 9), 0, ["EXP", "Any text"])')
    expect(read).toMatch(/return \["", "s\d+"\]\[found\.which\]/)
  })
})

describe('scripts', () => {
  it('checks a guard once for all of its triggers', () => {
    const other: Spec = ['m', 'triggerMouse', { button: '4', modifiers: ['alt'], where: 'inside', range: draft('[0, 0, 5, 5]') }]
    const program = optimize(programOf([['i', 'if', rows('$n > 1')], key, other, log('a'), ['s', 'setVariable', { variableId: 'n', value: draft('random(1, 2)') }]], ['i.r0 > k', 'i.r0 > m', 'k > a', 'm > a', 'a > s']))
    const { code } = ahk.translate(program, { ...OPTIONS, space: { id: 'a', name: 'A' } })
    expect(code).toContain('{ key: "F5", when: "g1", first: "s1" }')
    expect(code).toContain('{ key: "!XButton1", when: "g2", first: "s1" }')
    expect(code).toContain('static g1() => this.v_n > 1 ; i')
    expect(code).toContain('static g2() => this.g1() && RoutScreen.IsMouseAt(RoutRegion(0, 0, 5, 5), true) ; m')
  })

  const find: Spec = ['f', 'detectText', { texts: [{ id: 'found', text: draft('Ship') }, { id: 'b', text: draft('Base') }], region: draft('[0, 0, 9, 9]') }]
  const options = 'RoutTool.Watching(RoutTool.TextOptions(["Ship", "Base"], false), RoutRegion(0, 0, 9, 9), "", 100)'

  it('looks in the background for what is in front of a trigger', () => {
    const specs: Spec[] = [find, key, ['m', 'triggerMouse', { button: '4' }], log('a')]
    const { code, needsRoutd } = translated(specs, ['f.found > k', 'f.b > k', 'f.notFound > m', 'k > a', 'm > a'])
    expect(code).toContain(`static o1() => ${options} ; f`)
    expect(code).toContain('static w1 := RoutWatch(this, "o1")')
    expect(code).toContain('static g1() => this.w1.Is(1) || this.w1.Is(2) ; f')
    expect(code).toContain('static g2() => this.w1.Is(0) ; f')
    expect(code).not.toContain('ReadText')
    expect(needsRoutd).toBe(true)
  })

  it('combines it with conditions, and shares what looks for the same', () => {
    const specs: Spec[] = [['i', 'if', rows('$n > 1')], find, ['g', 'detectText', find[2]], key, ['l', 'triggerKey', { keys: 'l' }], log('a'), ['s', 'setVariable', { variableId: 'n', value: draft('random(1, 2)') }]]
    const { code } = translated(specs, ['i.r0 > f', 'f.found > k', 'g.found > l', 'k > a', 'l > a', 'a > s'])
    expect(code).toContain('static g1() => this.v_n > 1 && this.w1.Is(1) ; ')
    expect(code).toContain('static g2() => this.w1.Is(1) ; g')
    expect(code).not.toContain('w2')
  })

  it('saves what was seen before the first step', () => {
    const variables = [{ id: 't', name: 't', type: 'text' as const, initial: '' }, { id: 'p', name: 'p', type: 'position' as const, initial: { x: 0, y: 0, origin: { kind: 'window' as const } } }]
    const saving: Spec = ['f', 'detectText', { ...find[2], saveTextTo: 't', savePositionTo: 'p' }]
    const { code } = translated([saving, key, log('a', '$t + $p')], ['f.found > k', 'k > a'], { variables })
    expect(code).toContain('when: "g1", first: "s2" }')
    expect(code).toContain('    if found := this.w1.found {\n      this.v_t := found.text\n      this.v_p := found.at\n    }\n    return "s1"')
    // Nothing was seen there.
    expect(translated([saving, key, log('a')], ['f.notFound > k', 'k > a'], { variables }).code).not.toContain('.found {')
  })

  it('starts a flow for each thing that can appear', () => {
    const { code } = translated([['x', 'triggerScreen', { ...find[2], look: 'text', every: draft('$n') }], log('a'), log('c')], ['x.found > a', 'x.b > c'])
    expect(code).toContain('{ watch: "w1", which: 1, name: "Ship", when: "", first: "s2" }')
    expect(code).toContain('{ watch: "w1", which: 2, name: "Base", when: "", first: "s1" }')
    expect(code).toContain('RoutRegion(0, 0, 9, 9), "", this.v_n)')
  })

  it('takes pictures the way the space says', () => {
    const { code } = translated([find, key, ['x', ...find.slice(1)] as unknown as Spec, log('a')], ['f.found > k', 'k > x', 'x.found > a'], { overrides: { capture: { text: 'duplication' } } })
    expect(code).toContain('RoutRegion(0, 0, 9, 9), "duplication", 100)')
    expect(code).toContain('0, ["Ship", "Base"], "duplication")')
    const pixel: Spec = ['x', 'detectPixel', { at: draft('[1, 2]'), pixels: [{ id: 'found', color: draft('#ff8800'), tolerance: draft('5') }] }]
    expect(translated([key, pixel], ['k > x'], { overrides: { capture: { pixel: 'duplication' } } }).code).toContain('RoutTool.Point(RoutPosition(1, 2)), 0, "", "duplication")')
    expect(translated([key, pixel], ['k > x'], { overrides: { capture: { text: 'duplication' } } }).code).toContain('RoutTool.Point(RoutPosition(1, 2)), 0)')
  })

  it('works out an interval each time when it is a formula', () => {
    const time = (amount: string, unit: string) =>
      translated([['t', 'triggerTime', { schedule: { ...newSchedule(), every: { amount: draft(amount), unit } } }], log('a')], ['t > a']).code
    expect(time('250', 'milliseconds')).toContain('{ schedule: { every: 250 }, when')
    expect(time('$n', 'milliseconds')).toContain('{ schedule: { every: ObjBindMethod(this, "e1") }, when')
    expect(time('$n', 'milliseconds')).toContain('static e1() => this.v_n ; t')
    expect(time('$n + 1', 'seconds')).toContain('static e1() => (this.v_n + 1) * 1000 ; t')
  })

  it('has the other keys of a sequence, and the time of a time trigger', () => {
    const schedule = { ...newSchedule(), once: '2027-01-31T18:00' }
    const { code } = translated([
      ['k', 'triggerKey', { keys: 'g<lt>D' }], ['d', 'triggerTime', { schedule: { ...schedule, kind: 'daily', daily: { time: '08:05', weekdays: ['sun', 'fri', 'mon'] } } }],
      ['o', 'triggerTime', { schedule: { ...schedule, kind: 'once' } }], log('a')
    ], ['k > a', 'd > a', 'o > a'])
    expect(code).toContain('{ key: "g", rest: ["<", "+d"], when: "", first: "s1" }')
    expect(code).toContain('{ schedule: { daily: "0805", days: "126" }, when: "", first: "s1" }')
    expect(code).toContain('{ schedule: { once: "20270131180000" }, when: "", first: "s1" }')
  })

  it('never runs what is typed as a name', () => {
    const nasty = 'x"\n} ; `"\nMsgBox "gotcha" ; */'
    const { code } = ahk.translate(
      programOf([key, log('a', '\'\' + $n')], ['k > a'], { variables: [{ id: 'n', name: 'n', type: 'text', initial: nasty }] }),
      { ...OPTIONS, space: { id: 'a', name: nasty }, titleOf: () => nasty }
    )
    expect(isBalanced(code)).toBe(true)
    expect(code.split('\n').some(line => line.trim().startsWith('MsgBox'))).toBe(false)
  })

  it('puts two spaces with the same keys and variables in one script', () => {
    const one = (id: string) => translated([key, log('a')], ['k > a'], {}, { id, name: 'Same' })
    const script = ahk.bundle([one('1-a'), one('2-b')], SCRIPT_SETTINGS)
    expect(script).toContain('Rout.Start([Space_1_a, Space_2_b], "^!F12")')
    expect(isBalanced(script)).toBe(true)
  })

  it.each([
    [[key, ['x', 'moveMouse', { to: draft('[1, 2]'), motion: 'path', pathId: 'gone' }]], 'Its recorded path is gone, so pick another motion'],
    [[key, ['x', 'drag', { to: draft('[1, 2]'), motion: 'path', pathId: 'gone' }]], 'Its recorded path is gone, so pick another motion']
  ] as [Spec[], string][])('says what it can\'t write yet', (specs, message) => {
    expect(ahk.obstacles(programOf(specs, ['k > x']), PATHS)).toEqual([{ nodeId: 'x', message }])
  })

  it('has the safety settings', () => {
    const titles = [{ compare: 'contains' as const, text: 'Error', matchCase: false }]
    const code = (mode: 'allow' | 'deny') => translated([key], [], { overrides: { clickRegion: draft('[0, 0, $n, 5]'), unexpectedWindow: { mode, titles } } }).code
    expect(code('deny')).toContain('static ClickRegion() => RoutRegion(0, 0, this.v_n, 5)')
    expect(code('deny')).toContain('static IsUnexpected(title) => RoutScreen.MatchesAny(title, [["contains", "Error", false]])')
    expect(code('allow')).toContain('static IsUnexpected(title) => !RoutScreen.MatchesAny(')
  })

  it('says when a flow is running, and clears the log after it, only when it\'s set', () => {
    const live = (overrides?: SpaceGraph['overrides']) => {
      const { code, about } = translated([key, log('\'a\'')], [], { overrides })
      return [code.includes('static overlay := [0.5, 1]'), code.includes('clearsLog'), about.some(line => line.endsWith('.clearsLog := true'))]
    }
    expect(live()).toEqual([false, false, false])
    // An exported script has no log.
    expect(live({ overlay: 'bottom', clearLog: true })).toEqual([true, false, true])
  })

  it('has the code of a script node as it was typed', () => {
    const typed = 'text := "\n(\n  two\n)"\nvars.n += StrLen(text) ; }'
    const script = translated([key, ['x', 'script', { code: typed }], ['y', 'script', { code: typed }], ['z', 'script', { code: ' ' }]], ['k > x', 'x > y', 'y > z']).code
    expect(script.split(typed)).toHaveLength(2)
    expect(script).toContain(`static c1(vars) {\n${typed}\n}`)
    expect(script).toContain('static vars := RoutVars(this, [\n    ["n", "v_n", "number"]\n  ])')
    expect(script).toContain('this.c1(this.vars)\n    return "s2"')
  })

  it.each([
    ['#Include a.ahk', true], ['  #HotIf WinActive("a")', true], ['^!a::MsgBox', true], ['F1 & a::\n{\n}', true], ['::btw::by the way', true], ['a up::x()', true],
    ['x := "a::b"', false], ['MsgBox "::"', false], ['; note', false], ['Send "#r"', false], ['x := y ? 1 : 2', false]
  ])('knows whether a function can have %s', (typed, isWrong) => {
    expect(ahk.obstacles(programOf([key, ['x', 'script', { code: typed }]], ['k > x']), PATHS)).toHaveLength(isWrong ? 1 : 0)
  })

  it.each(FLOW_CASES)('$name', ({ specs, wires, logs }) => {
    const program = programOf(specs, wires)
    for (const one of [program, optimize(program)]) {
      expect(isBalanced(ahk.translate(one, { ...OPTIONS, space: { id: 'a', name: 'A' } }).code)).toBe(true)
      expect(runEntry(one, 0, { randoms: [0], app: '' }).filter(line => line.startsWith('log ')).map(line => line.slice(4)).join(' ')).toBe(logs)
    }
  })

  it('only spreads a list as the last item, since AHK can\'t do it before others', () => {
    expect(RUNTIME.split('\n').filter(line => /[\w)\]]\*,/.test(line.replace(/;.*/, '')))).toEqual([])
  })

  // AHK ignores case, so a variable `number` hides `Number()` in its whole function.
  it('has no variable that hides a function it calls', () => {
    const code = RUNTIME.split('\n').map(line => line.replace(/"[^"]*"/g, '""').replace(/(^|\s);.*/, '')).join('\n')
    const methods = code.split(/\n(?= {2}(?:static )?\w+\()/).map(method => method.replace(/^ {2}(?:static )?\w+/, ''))
    expect(methods.length).toBeGreaterThan(100)
    const hidden = methods.flatMap((method) => {
      const assigned = [...method.matchAll(/(?<![\w.%])(\w+) (?::|\.|\+|-)= /g)].map(match => match[1]!)
      const looped = [...method.matchAll(/\bfor ([\w, ]+?) in /g)].flatMap(match => match[1]!.split(/,\s*/))
      const names = new Set([...assigned, ...looped].map(name => name.toLowerCase()))
      return [...method.matchAll(/(?<![\w.])([A-Z]\w*)\(/g)].map(match => match[1]!).filter(name => names.has(name.toLowerCase()))
    })
    expect(hidden).toEqual([])
  })

  // AHK only takes the first one, and runs the others every time.
  it('has braces around several lines after an if or a loop in the runtime', () => {
    const lines = RUNTIME.split('\n').filter(line => line.trim() && !line.trim().startsWith(';'))
    const depth = (index: number) => lines[index] === undefined ? -1 : lines[index].search(/\S/)
    const loose = lines.filter((line, index) =>
      /^\s*(\} )?(if|else|loop|for|while|try|catch|finally)\b/.test(line) && !line.endsWith('{')
      && depth(index + 1) > depth(index) && depth(index + 2) === depth(index + 1)
      && !/^\s*(else|catch|finally|until|[.,?:|&+*/-]|and |or )/.test(lines[index + 2]!))
    expect(loose).toEqual([])
  })

  it('uses no word of AHK as a name in the runtime', () => {
    const words = ['as', 'and', 'contains', 'false', 'in', 'is', 'isset', 'not', 'or', 'super', 'true', 'unset', 'break', 'case', 'catch', 'continue', 'else', 'finally', 'for', 'global', 'goto', 'if', 'local', 'loop', 'return', 'switch', 'throw', 'try', 'until', 'while']
    const names = [...RUNTIME.matchAll(/(?<![.\w])(\w+) :=/g)].map(match => match[1]!.toLowerCase())
    expect(names.filter(name => words.includes(name))).toEqual([])
    expect(isBalanced(RUNTIME)).toBe(true)
  })
})
