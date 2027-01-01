import type { Action, Entry, Guard, Link, ParameterValues, Program } from '~/lib/analyzer/program'
import { writtenIn } from '~/lib/analyzer/optimize'
import { variablesIn } from '~/lib/analyzer/values'
import { splitKeys } from '~/lib/keys'
import { fromOrigin } from '~/lib/nodes/coordinates'
import { soughtNames } from '~/lib/nodes/registry'
import { isDetection, soughtIn, soughtList } from '~/lib/nodes/sought'
import type { ImageToFind, OverlayPlace, Sought, Variable } from '~/types/space'
import type { ScriptPicture, TranslateOptions, Translation } from '../translator'
import { ACTIONS, placeOf, soughtCode, type ActionContext } from './actions'
import { createDetails, LONGEST_WRITTEN } from './details'
import { hotkeyOf, intervalCode, mouseHotkeyOf, scheduleCode } from './keys'
import { comment, quoted, uniqueNames } from './text'
import { createWriter, keptCode, literalCode, matchCode, windowsCode, type Writer } from './values'

// AHK can't read a line that is too long, and a path of ten seconds has 40 000 characters.
const PATH_PART = 4000

// How far across and down the main screen.
const OVERLAY: Record<OverlayPlace, string> = {
  topLeft: '[0, 0]',
  top: '[0.5, 0]',
  topRight: '[1, 0]',
  bottomLeft: '[0, 1]',
  bottom: '[0.5, 1]',
  bottomRight: '[1, 1]'
}

// One space as a class of its own, so several fit in one script. `RoutFlow` in runtime/flow.ahk runs it.

const indented = (lines: string[], by = 1) => lines.map(line => line && '  '.repeat(by) + line)

// The id, since names can be the same or have anything in them.
export const classNameOf = (spaceId: string) => `Space_${spaceId.replace(/\W/g, '_')}`

export function translateSpace(program: Program, { space, settings, titleOf, outputsOf, summaryOf, typed, paths }: TranslateOptions): Translation {
  const about = (nodeIds: string[]) => comment([...new Set(nodeIds.map(titleOf))].join(', '))
  const variables = uniqueNames(program.variables.map(({ name }) => name), 'v_')
  const variablesById = new Map(program.variables.map((variable, index): [string, { variable: Variable, name: string }] =>
    [variable.id, { variable, name: `this.${variables[index]}` }]))
  // Each call has its own, so they are with the flow.
  const parameterNames = uniqueNames(program.parameters.map(({ name }) => name), 'p_')
  const parameters = new Map(program.parameters.map((variable, index) => [variable.id, { variable, key: parameterNames[index]! }]))
  for (const [id, { variable, key }] of parameters) variablesById.set(id, { variable, name: `flow.parameters.${key}` })
  const write = createWriter([...program.variables, ...program.parameters], new Map([...variablesById].map(([id, { name }]) => [id, name])),
    (nodeId, output) => `this.${watchOf(nodeId)}.Is(${whichOf(nodeId, output)})`)

  const used = variablesIn(program.steps).union(writtenIn(program.steps))
  // Nothing when no step needs any. A live script has all of them, for the log, and a formula can always have a mistake in it.
  function parametersCode(values: ParameterValues | undefined, write: Writer, isLive = false): string | undefined {
    const parts = Object.entries(values ?? {}).flatMap(([id, value]) => {
      const parameter = parameters.get(id)
      if (!parameter || (!isLive && !used.has(id) && value.kind === 'literal')) return []
      const { variable, key } = parameter
      return [`${key}: ${keptCode(write.value(value, variable.type), variable)}`]
    })
    return parts.length ? `{ ${parts.join(', ')} }` : undefined
  }

  const steps = new Map(program.steps.map(({ id }, index) => [id, `s${index + 1}`]))
  const exits = new Map<string, string>()
  const exitOf = (id: string) => {
    if (!exits.has(id)) exits.set(id, `x${exits.size + 1}`)
    return exits.get(id)!
  }
  const linkCode = (link: Link) => quoted(!link ? '' : 'exit' in link ? `exit ${exitOf(link.exit)}` : steps.get(link.step)!)

  // What keeps looking at the screen. Nodes that look for the same share it.

  const pictures: ScriptPicture[] = []
  function addPicture({ screenshotId, target }: ImageToFind) {
    // The same picture is only there once.
    const same = pictures.find(picture => picture.screenshotId === screenshotId && JSON.stringify(picture.target) === JSON.stringify(target))
    if (same) return same
    const picture = { file: `${space.id.replace(/\W/g, '_')}-${pictures.length + 1}.png`, screenshotId: screenshotId!, target: target! }
    pictures.push(picture)
    return picture
  }
  const captureOf = (sought: Sought) => program.overrides?.capture?.[sought]

  const watches: { code: string, nodeIds: string[] }[] = []
  const watchNames = new Map<string, string>()
  function watchOf(nodeId: string): string {
    if (!watchNames.has(nodeId)) {
      const { node, every } = program.watches.find(watch => watch.nodeId === nodeId)!
      const { tool, goal, region } = soughtCode(node, { write, addPicture })
      const code = `RoutTool.Watching(RoutTool.${tool}Options(${goal}), ${region}, ${quoted(captureOf(soughtIn(node)) ?? '')}, ${write.value(every, 'number')})`
      let index = watches.findIndex(watch => watch.code === code)
      if (index < 0) index = watches.push({ code, nodeIds: [] }) - 1
      watches[index]!.nodeIds.push(nodeId)
      watchNames.set(nodeId, `w${index + 1}`)
    }
    return watchNames.get(nodeId)!
  }
  // Counted from 1, and 0 when it isn't there.
  function whichOf(nodeId: string, output: string): number {
    const { node } = program.watches.find(watch => watch.nodeId === nodeId)!
    return soughtList(node).items.findIndex(({ id }) => id === output) + 1
  }

  // Guards

  const guards = new Map<Guard, string>()
  const checks: string[] = []
  function addCheck(code: string, note: string): string {
    const name = `g${checks.length + 1}`
    checks.push(`static ${name}() => ${code} ${note}`)
    return name
  }
  function guardOf(guard: Guard): string {
    if (!guards.has(guard)) {
      const code = write.withShared(guard.shared).condition(guard.condition)
      guards.set(guard, addCheck(code, about(guard.nodeIds)))
    }
    return guards.get(guard)!
  }
  // What has to hold for a trigger, with the place of the mouse. Empty when it always works.
  function whenOf({ trigger, guard }: Entry): string {
    const name = guard ? guardOf(guard) : ''
    const place = trigger.kind === 'triggerMouse' ? placeOf(trigger, write) : undefined
    if (!place) return name
    return addCheck(`${name && `this.${name}() && `}RoutScreen.IsMouseAt(${place.region}, ${place.isInside})`, about([trigger.id]))
  }

  const keyOf = (trigger: Action | Entry['trigger']) => {
    if (trigger.kind === 'triggerKey') return hotkeyOf(splitKeys(trigger.keys)[0]!)
    if (trigger.kind === 'triggerMouse') return mouseHotkeyOf(trigger.button, trigger.modifiers)
  }

  // Steps

  const usedPaths: string[] = []
  const scripts: string[] = []
  const told = new Map<string, string[]>()
  const methodsOf = (isLive: boolean) => program.steps.flatMap((step): string[] => {
    const { id, nodeIds, action, next } = step
    const name = steps.get(id)!
    const details = isLive ? createDetails(step, write, id => variablesById.get(id)!, typed) : undefined
    const context: ActionContext = {
      id: name,
      write: details?.write ?? write,
      before: id => details?.tell('before', id) ?? [],
      saved: id => details?.tell('saved', id) ?? [],
      settings,
      to: output => linkCode(next[output]),
      variable: id => variablesById.get(id)!,
      addPicture,
      watch: watchOf,
      captureOf,
      addPath(pathId) {
        if (!usedPaths.includes(pathId)) usedPaths.push(pathId)
        return `this.p${usedPaths.indexOf(pathId) + 1}`
      },
      addScript(code) {
        if (!scripts.includes(code)) scripts.push(code)
        return `this.c${scripts.indexOf(code) + 1}`
      }
    }
    const lines = linesOf(action, context, next, isLive)
    if (details) told.set(id, details.told)
    return ['', about(nodeIds), `static ${name}(flow) {`, ...indented(lines), '}']
  })
  const [methods, liveMethods] = [methodsOf(false), methodsOf(true)]

  function linesOf(action: Action, context: ActionContext, next: Record<string, Link>, isLive: boolean): string[] {
    if (action.kind === 'call') {
      const entry = program.functions.find(({ id }) => id === action.functionId)!.entries[action.entry]
      const ways = Object.entries(next).filter(([, link]) => link).flatMap(([exit, link]) => [quoted(exitOf(exit)), linkCode(link)])
      const values = parametersCode(action.values, context.write, isLive)
      return [`return flow.Enter(${linkCode(entry)}, Map(${ways.join(', ')})${values ? `, ${values}` : ''})`]
    }
    const lines = ACTIONS[action.kind] as ((action: Action, context: ActionContext) => string[]) | undefined
    if (!lines) throw new Error(`${action.kind} can't be translated yet`)
    return lines(action, context)
  }

  // Runs once, when the script starts.
  const pathLines = usedPaths.flatMap((pathId, index) => {
    const { origin, rate, points } = paths.get(pathId)!
    const name = `this.p${index + 1}`
    // Only between two numbers.
    const parts = points.match(new RegExp(`[^,].{0,${PATH_PART}}(?=,|$)`, 'g')) ?? []
    return [`${name} := RoutPath(${quoted(fromOrigin(origin) || 'window')}, ${rate})`, ...parts.map(part => `${name}.Add(${quoted(part)})`)]
  })

  // A formula is worked out again for each interval.
  const intervals: string[] = []
  function everyOf(code: string, isFixed: boolean, nodeId: string): string {
    if (isFixed) return code
    const name = `e${intervals.length + 1}`
    intervals.push(`static ${name}() => ${code} ${about([nodeId])}`)
    return `ObjBindMethod(this, ${quoted(name)})`
  }

  function startOf({ trigger, output }: Entry): string {
    if (trigger.kind === 'triggerTime') {
      const { kind, every } = trigger.schedule
      return `schedule: ${scheduleCode(trigger.schedule, kind === 'every' ? everyOf(intervalCode(every, write), every.amount.kind === 'literal', trigger.id) : '')}`
    }
    if (trigger.kind === 'triggerScreen') {
      const names = soughtNames(trigger)
      const which = whichOf(trigger.id, output!)
      return `watch: ${quoted(watchOf(trigger.id))}, which: ${which}${names.length > 1 ? `, name: ${quoted(names[which - 1]!)}` : ''}`
    }
    const rest = trigger.kind === 'triggerKey' ? splitKeys(trigger.keys).slice(1).map(press => quoted(hotkeyOf(press))) : []
    return `key: ${quoted(keyOf(trigger)!)}${rest.length ? `, rest: [${rest.join(', ')}]` : ''}`
  }
  const triggers = program.entries.map((entry) => {
    const values = parametersCode(entry.values, write)
    return `{ ${startOf(entry)}, when: ${quoted(whenOf(entry))}, first: ${linkCode(entry.first)}${values ? `, parameters: ${values}` : ''} }`
  })
  const waits = [...new Set(program.steps.flatMap(({ action }) => keyOf(action) ?? []))]
  const titles = program.steps.map(({ id, nodeIds }) => `${quoted(steps.get(id)!)}, ${quoted(titleOf(nodeIds[0]!))}`)

  const listOf = (name: string, open: string, items: string[], close: string) =>
    items.length ? [`static ${name} := ${open}`, ...indented(items.map((item, index) => index < items.length - 1 ? `${item},` : item)), close] : [`static ${name} := ${open}${close}`]

  // The settings of the space. See `CheckWindow` and `MayPress` in runtime/flow.ahk, and runtime/overlay.ahk.
  const { clickRegion, unexpectedWindow, clearLog, overlay } = program.overrides ?? {}
  const rules = [
    ...(overlay ? [`static overlay := ${OVERLAY[overlay]}`] : []),
    ...(clickRegion ? [`static ClickRegion() => ${write.value(clickRegion, 'region')}`] : []),
    ...(unexpectedWindow
      ? [`static IsUnexpected(title) => ${unexpectedWindow.mode === 'allow' ? '!' : ''}RoutScreen.MatchesAny(title, [${unexpectedWindow.titles.map(matchCode).join(', ')}])`]
      : [])
  ]

  // Script nodes know a variable by its own name.
  const plainNames = uniqueNames(program.variables.map(({ name }) => name), '')
  const varLines = scripts.length
    ? listOf('vars', 'RoutVars(this, [', program.variables.map(({ type, values }, index) =>
        `[${[...[plainNames[index]!, variables[index]!, type].map(quoted), ...(values?.length ? [`[${values.map(quoted).join(', ')}]`] : [])].join(', ')}]`), '])')
    : []
  // As typed, since spaces can matter in a text over several lines.
  const scriptLines = scripts.flatMap((code, index) => ['', `static c${index + 1}(vars) {`, code, '}'])

  // For the log. A text can come from the screen, so a line only says that it changed.

  const waysOf = ({ nodeIds, next }: Program['steps'][number]) => {
    const ways = new Map<string, string[]>()
    for (const { id, label } of nodeIds.flatMap(id => outputsOf?.(id) ?? [])) {
      // Nothing is connected, so the flow ends there. A mistake ends it in another way, and of several nodes in one
      // step, some outputs lead to the next of them.
      if (!(id in next) && (id === 'failed' || nodeIds.length > 1)) continue
      const link = linkCode(next[id])
      ways.set(link, [...ways.get(link) ?? [], label])
    }
    return ways.size > 1 ? [`ways: Map(${[...ways].map(([link, labels]) => `${link}, ${quoted(labels.join(' or '))}`).join(', ')})`] : []
  }
  const savedIn = (action: Action) => {
    if (action.kind !== 'setVariable') return []
    const { variable, name } = variablesById.get(action.variableId!)!
    const isShown = ['number', 'boolean', 'position', 'region', 'color'].includes(variable.type)
    return [`saves: ${quoted(variable.name)}`, ...(isShown ? [`value: ${quoted(name.split('.').at(-1)!)}`, ...(parameters.has(variable.id) ? ['isParameter: true'] : [])] : [])]
  }
  const messageOf = (action: Action) =>
    action.kind === 'log' ? [`level: ${quoted(action.level)}`, `message: (this, flow) => ${write.value(action.message, 'text')}`] : []
  const aboutLine = (name: string, nodeId: string, more: string[] = []) =>
    `${classNameOf(space.id)}.about[${quoted(name)}] := { ${[`node: ${quoted(nodeId)}`, ...more].join(', ')} }`
  const summaryPart = (nodeId: string) => {
    const summary = summaryOf?.(nodeId).slice(0, LONGEST_WRITTEN)
    return summary ? [`summary: ${quoted(summary)}`] : []
  }
  const aboutLines = [
    `${classNameOf(space.id)}.id := ${quoted(space.id)}`,
    ...(clearLog ? [`${classNameOf(space.id)}.clearsLog := true`] : []),
    `${classNameOf(space.id)}.variables := []`,
    ...program.variables.map(({ id, type }, index) =>
      `${classNameOf(space.id)}.variables.Push({ id: ${quoted(id)}, name: ${quoted(variables[index]!)}, type: ${quoted(type)} })`),
    `${classNameOf(space.id)}.about := Map()`,
    ...program.entries.map(({ trigger }, index) => aboutLine(`t${index + 1}`, trigger.id, summaryPart(trigger.id))),
    ...program.steps.map(step => aboutLine(steps.get(step.id)!, step.nodeIds[0]!, [...(step.action.kind === 'call' ? ['isCall: true'] : []), ...waysOf(step), ...savedIn(step.action), ...messageOf(step.action), ...summaryPart(step.nodeIds[0]!)])),
    // One by one, since a line of a script can only be so long.
    ...program.steps.flatMap(({ id }) => {
      const list = `${classNameOf(space.id)}.about[${quoted(steps.get(id)!)}].told`
      const parts = told.get(id)!
      return parts.length ? [`${list} := []`, ...parts.map(part => `${list}.Push(${quoted(part)})`)] : []
    })
  ]

  const classOf = (methods: string[]) => [
    comment(space.name),
    `class ${classNameOf(space.id)} {`,
    ...indented([
      `static title := ${quoted(space.name)}`,
      // How many flows.
      'static running := 0',
      ...program.variables.map(({ initial }, index) => `static ${variables[index]} := ${literalCode(initial)}`),
      ...listOf('triggers', '[', triggers, ']'),
      `static waits := [${waits.map(quoted).join(', ')}]`,
      ...listOf('steps', 'Map(', titles, ')'),
      `static IsActive() => ${program.onlyIn ? `RoutScreen.IsActive(${windowsCode(program.onlyIn)})` : 'true'}`,
      ...(pathLines.length ? ['static __New() {', ...indented(pathLines), '}'] : []),
      ...varLines,
      ...rules,
      ...checks,
      ...intervals,
      ...watches.flatMap(({ code, nodeIds }, index) => [`static o${index + 1}() => ${code} ${about(nodeIds)}`, `static w${index + 1} := RoutWatch(this, ${quoted(`o${index + 1}`)})`]),
      ...methods
    ]),
    ...scriptLines,
    '}'
  ].join('\n')
  return {
    code: classOf(methods),
    liveCode: classOf(liveMethods),
    about: aboutLines,
    pictures,
    needsRoutd: program.watches.length > 0 || program.steps.some(({ action }) => isDetection(action))
  }
}
