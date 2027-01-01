import type { ScriptSettings } from '~/constants/script-settings'
import type { Action } from '~/lib/analyzer/program'
import { splitKeys } from '~/lib/keys'
import { soughtNames } from '~/lib/nodes/registry'
import { findOf, soughtIn, soughtList, type FindNode } from '~/lib/nodes/sought'
import { formulaText } from '~/lib/nodes/values'
import type { ImageToFind, NodeKind, NodeOf, Sought, Value, Variable } from '~/types/space'
import type { ScriptPicture } from '../translator'
import { buttonOf, heldKeys, hotkeyOf, intervalCode, modifierNames, mouseHotkeyOf, scheduleCode } from './keys'
import { quoted } from './text'
import { keptCode, windowsCode, type Writer } from './values'

// The lines of one step for each kind. The last one says where it goes on.

export interface ActionContext {
  id: string
  write: Writer
  settings: ScriptSettings
  // By output: `"s5"`, or `""` when nothing is there.
  to: (output: string) => string
  // The variable itself and how it's reached, such as `this.v_health`.
  variable: (id: string) => { variable: Variable, name: string }
  addPicture: (image: ImageToFind) => ScriptPicture
  // The name of what watches the screen for this node, such as `w1`.
  watch: (nodeId: string) => string
  // Nothing for the standard way.
  captureOf: (sought: Sought) => 'duplication' | undefined
  // How a recorded path is reached, such as `this.p1`.
  addPath: (pathId: string) => string
  // The same for the code of a script node, such as `this.c1`.
  addScript: (code: string) => string
  // Lines that say in the log of a live script what a variable had, and what it has then.
  before: (id: string) => string[]
  saved: (id: string) => string[]
}

type Lines<Kind extends Action['kind']> = (action: Extract<Action, { kind: Kind }>, context: ActionContext) => string[]

const listCode = (texts: string[]) => `[${texts.map(quoted).join(', ')}]`

// Nothing between two commas is the default, and so is what's missing at the end.
function call(name: string, ...args: (string | undefined)[]): string {
  const used = args.slice(0, args.findLastIndex(arg => arg !== undefined) + 1)
  return `flow.${name}(${used.map(arg => arg ?? '').join(', ')})`
}

const glideOf = (motion: string, { glideMs, pathRate }: ScriptSettings) => motion === 'glide' ? [String(glideMs), String(pathRate)] : []

// The same for a trigger that starts a flow and one in the middle.
export function placeOf({ where, range }: NodeOf<'triggerMouse'>, write: Pick<Writer, 'value'>) {
  if (!range || !where || where === 'anywhere') return
  return { region: write.value(range, 'region'), isInside: where === 'inside' }
}

// What was found goes into the variables that were picked for it.
function save(id: string | undefined, code: string, { variable, saved }: ActionContext): string[] {
  return id ? [`  ${variable(id).name} := ${code}`, ...saved(id)] : []
}

// What to look for and where, for `RoutTool`. The same for one search and for a watch.
export function soughtCode(node: FindNode, { write, addPicture }: Pick<ActionContext, 'write' | 'addPicture'>) {
  const region = node.region ? write.value(node.region, 'region') : '""'
  switch (node.kind) {
    case 'detectImage': {
      const images = node.images.map(image => `{ file: ${quoted(addPicture(image).file)}, tolerance: ${write.value(image.tolerance, 'number')} }`)
      return { tool: 'Image', goal: `[${images.join(', ')}]`, region }
    }
    // Patterns as they were typed, not formulas.
    case 'detectText': return { tool: 'Text', goal: `${listCode(node.texts.map(({ text }) => formulaText(text)))}, ${node.matchCase}`, region }
    case 'detectPixel': {
      const pixels = node.pixels.map(({ color, tolerance }) => `{ color: ${write.value(color, 'color')}, tolerance: ${write.value(tolerance, 'number')} }`)
      return { tool: 'Pixel', goal: `[${pixels.join(', ')}]`, region: node.where === 'point' ? `RoutTool.Point(${write.value(node.at, 'position')})` : region }
    }
  }
}

const SEARCHES = { Image: 'FindImage', Text: 'ReadText', Pixel: 'FindPixel' } as const

function lookFor(node: FindNode, context: ActionContext): string[] {
  const { to } = context
  const { tool, goal, region } = soughtCode(node, context)
  // The log says which of several it found.
  const names = soughtNames(node)
  const way = context.captureOf(soughtIn(node))
  const rest = [names.length > 1 ? listCode(names) : way && '""', way && quoted(way)].filter(Boolean)
  const outputs = soughtList(node).items.map(({ id }) => to(id))
  const saves = [
    ...(node.kind === 'detectText' ? save(node.saveTextTo, 'found.text', context) : []),
    ...save(node.savePositionTo, 'found.at', context)
  ]
  return [
    `found := RoutTool.${SEARCHES[tool as keyof typeof SEARCHES]}(${['flow', goal, region, node.waitTimeoutMS, ...rest].join(', ')})`,
    'if !found',
    `  return ${to('notFound')}`,
    ...saves.map(line => line.trim()),
    new Set(outputs).size === 1 ? `return ${outputs[0]}` : `return [${outputs.join(', ')}][found.which]`
  ]
}

// What can fail, such as `RoutWindow.Focus`. Without anything connected to that, the mistake ends the flow.
function attempt(tool: string, name: string, args: string[], { to, variable, saved }: ActionContext, saveTo?: string) {
  const after = saveTo ? saved(saveTo) : []
  const saves = saveTo ? `${variable(saveTo).name} := ` : ''
  const failed = to('failed')
  if (failed === '""') return [`${saves}${tool}.${name}(${args.join(', ')})`, ...after, `return ${to('out')}`]
  return [
    `if !flow.Attempt(${[tool, quoted(name), ...args].join(', ')})`,
    `  return ${failed}`,
    ...(saves ? [`${saves}flow.result`, ...after] : []),
    `return ${to('out')}`
  ]
}

export const ACTIONS: { [Kind in Action['kind']]?: Lines<Kind> } = {
  if({ shared, branches }, { write, to }) {
    const writer = write.withShared(shared)
    return [...branches.flatMap(({ id, condition }) => [`if ${writer.condition(condition)}`, `  return ${to(id)}`]), `return ${to('else')}`]
  },

  loop({ repeat }, { id, write, to }) {
    const step = quoted(id)
    const ways = `? ${to('body')} : ${to('done')}`
    if (repeat.kind === 'while') return [`return flow.TurnWhile(${step}, ${write.condition(repeat.condition)}) ${ways}`]
    return [
      `if !flow.IsLooping(${step})`,
      `  flow.StartLoop(${step}${repeat.kind === 'count' ? `, ${write.value(repeat.count, 'number')}` : ''})`,
      `return flow.Turn(${step}) ${ways}`
    ]
  },

  end: () => ['return ""'],

  triggerKey({ keys, waitTimeoutMS }, { to }) {
    const [first, ...rest] = splitKeys(keys).map(hotkeyOf)
    return [`return ${call('WaitFor', quoted(first!), String(waitTimeoutMS), undefined, undefined, rest.length ? listCode(rest) : undefined)} ? ${to('out')} : ""`]
  },

  triggerTime({ schedule, waitTimeoutMS }, { write, to }) {
    const interval = schedule.kind === 'every' ? intervalCode(schedule.every, write) : ''
    return [`return flow.WaitForTime(${scheduleCode(schedule, interval)}, ${waitTimeoutMS}) ? ${to('out')} : ""`]
  },

  triggerScreen: (node, context) => lookFor(findOf(node), context),

  seen({ watchId, savePositionTo, saveTextTo }, context) {
    const saves = [...save(saveTextTo, 'found.text', context), ...save(savePositionTo, 'found.at', context)]
    return [`if found := this.${context.watch(watchId)}.found {`, ...saves.map(line => `  ${line.trim()}`), '}', `return ${context.to('out')}`]
  },

  triggerMouse(node, { write, to }) {
    const place = placeOf(node, write)
    const args = [quoted(mouseHotkeyOf(node.button, node.modifiers)), node.waitTimeoutMS, ...(place ? [place.region, place.isInside] : [])]
    return [`return flow.WaitFor(${args.join(', ')}) ? ${to('out')} : ""`]
  },

  wait: ({ ms }, { write, to }) => [`flow.Wait(${write.value(ms, 'number')})`, `return ${to('out')}`],

  setVariable({ variableId, value }, { write, variable, to, before, saved }) {
    const { variable: kept, name } = variable(variableId!)
    const code = keptCode(write.value(value, kept.type), kept)
    return [...before(variableId!), `${name} := ${code}`, ...saved(variableId!), `return ${to('out')}`]
  },

  // There is no log to write to outside of rout. What a live script writes is in `about` of space.ts.
  log: (_, { to }) => [`return ${to('out')}`],

  click({ button, count, at, modifiers, mode, holdMs, gapMs }, { write, to }) {
    const number = (value: Value | undefined) => value && write.value(value, 'number')
    const place = at && write.value(at, 'position')
    const held = modifiers.length ? listCode(modifierNames(modifiers)) : undefined
    const name = quoted(buttonOf(button))
    const line = mode === 'click'
      ? call('Click', name, number(count), place, held, number(holdMs), number(gapMs))
      : call(mode === 'down' ? 'ButtonDown' : 'ButtonUp', name, place, held)
    return [line, `return ${to('out')}`]
  },

  moveMouse({ to: target, motion, pathId, pathFromCursor }, { write, settings, to, addPath }) {
    const line = motion === 'path'
      ? call('MoveAlong', addPath(pathId!), pathFromCursor ? 'true' : undefined)
      : call(motion === 'glide' ? 'GlideTo' : 'MoveTo', write.value(target, 'position'), ...glideOf(motion, settings))
    return [line, `return ${to('out')}`]
  },

  drag({ button, from, to: target, modifiers, motion, pathId, pathFromCursor }, { write, settings, to, addPath }) {
    const name = quoted(buttonOf(button))
    const held = modifiers.length ? listCode(modifierNames(modifiers)) : undefined
    const line = motion === 'path'
      ? call('DragAlong', name, addPath(pathId!), pathFromCursor ? 'true' : undefined, held)
      : call('Drag', name, from ? write.value(from, 'position') : '""', write.value(target, 'position'), held, ...glideOf(motion, settings))
    return [line, `return ${to('out')}`]
  },

  scroll({ direction, amount, at, modifiers }, { write, to }) {
    const held = modifiers.length ? listCode(modifierNames(modifiers)) : undefined
    return [call('Scroll', quoted(direction), write.value(amount, 'number'), at && write.value(at, 'position'), held), `return ${to('out')}`]
  },

  pressKeys({ keys, mode, holdMs, gapMs, timings }, { write, settings, to }) {
    const presses = splitKeys(keys)
    const list = `[${presses.map(press => listCode(heldKeys(press))).join(', ')}]`
    if (mode !== 'press') return [`flow.${mode === 'down' ? 'KeysDown' : 'KeysUp'}(${list})`, `return ${to('out')}`]
    const hold = holdMs ? write.value(holdMs, 'number') : String(settings.keyHoldMs)
    const gap = gapMs ? write.value(gapMs, 'number') : String(settings.keyGapMs)
    const rows = timings?.length
      ? presses.map((_, index) => `[${timings[index]?.holdMs ?? settings.keyHoldMs}, ${timings[index]?.gapMs ?? settings.keyGapMs}]`)
      : undefined
    return [call('Press', list, hold, gap, rows && `[${rows.join(', ')}]`), `return ${to('out')}`]
  },

  typeText({ text, gapMs, method }, { write, settings, to }) {
    const code = write.value(text, 'text')
    const line = method === 'paste'
      ? `flow.Paste(${code})`
      : `flow.Type(${code}, ${gapMs ? write.value(gapMs, 'number') : settings.typingGapMs})`
    return [line, `return ${to('out')}`]
  },

  focusWindow: ({ find, waitTimeoutMS }, context) => attempt('RoutWindow', 'Focus', ['flow', windowsCode(find), String(waitTimeoutMS)], context),

  focusScreen: ({ screen }, context) => attempt('RoutWindow', 'FocusScreen', ['flow', quoted(screen ?? 'main')], context),

  openProgram({ path, args, workingDir, waitForExit }, context) {
    const { write } = context
    const texts = `[${args.map(arg => write.value(arg, 'text')).join(', ')}]`
    return attempt('RoutProgram', 'Open', ['flow', write.value(path, 'text'), texts, workingDir ? write.value(workingDir, 'text') : '""', String(waitForExit)], context)
  },

  openUrl: ({ url }, context) => attempt('RoutProgram', 'OpenUrl', [context.write.value(url, 'text')], context),

  killProcess: ({ match, all }, context) => attempt('RoutProgram', 'Close', [quoted(match.compare), quoted(match.text), String(all)], context),

  runCommand({ shell, command, hidden, saveOutputTo, waitTimeoutMS }, context) {
    const args = ['flow', quoted(shell), context.write.value(command, 'text'), String(hidden), String(waitTimeoutMS), String(!!saveOutputTo)]
    return attempt('RoutProgram', 'Command', args, context, saveOutputTo)
  },

  copyPath: ({ from, to, overwrite }, context) =>
    attempt('RoutFile', 'Copy', [context.write.value(from, 'text'), context.write.value(to, 'text'), String(overwrite)], context),
  movePath: ({ from, to, overwrite }, context) =>
    attempt('RoutFile', 'Move', [context.write.value(from, 'text'), context.write.value(to, 'text'), String(overwrite)], context),
  deletePath: ({ path, permanent }, context) => attempt('RoutFile', 'Delete', [context.write.value(path, 'text'), String(permanent)], context),
  createFolder: ({ path }, context) => attempt('RoutFile', 'CreateFolder', [context.write.value(path, 'text')], context),
  readFile: ({ path, saveTo }, context) => attempt('RoutFile', 'Read', [context.write.value(path, 'text')], context, saveTo),
  writeFile: ({ path, text, mode }, context) =>
    attempt('RoutFile', 'Write', [context.write.value(path, 'text'), context.write.value(text, 'text'), String(mode === 'append')], context),

  script: ({ code }, { to, addScript }) => [...(code.trim() ? [`${addScript(code)}(this.vars)`] : []), `return ${to('out')}`],

  detectPixel: lookFor,
  detectImage: lookFor,
  detectText: lookFor
}

export const supports = (kind: NodeKind) => kind in ACTIONS || ['switch', 'goTo', 'function', 'functionCall', 'group', 'comment'].includes(kind)
