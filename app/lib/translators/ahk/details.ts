import { writtenCondition, writtenValue } from '~/lib/analyzer/outline'
import type { Action, Program, Shared, Step } from '~/lib/analyzer/program'
import { getPath } from '~/lib/editor/paths'
import type { FormulaType } from '~/lib/formula/functions'
import { allFields } from '~/lib/nodes/registry'
import type { LoggedPart } from '~/lib/run-log'
import type { Condition, Value, Variable } from '~/types/space'
import type { ActionContext } from './actions'
import type { Watch, Writer } from './values'

// What a step of a live script says about itself in the log. Every formula goes through `flow.Show`, which gives back the
// same value, so nothing is worked out twice. See docs/design/running.md, Logs.

export const LONGEST_WRITTEN = 500

interface Field { key: string, label: string, value: unknown }

const isFormula = (value: unknown): value is Value =>
  typeof value === 'object' && value !== null && 'kind' in value && ['variable', 'call', 'operation'].includes(String(value.kind))

// The formulas of a node, with the names they have in its form.
function fieldsOf(action: Action, nodeId: string, nameOf: (id: string) => string | undefined): Field[] {
  if (action.kind === 'if' || action.kind === 'seen') return []
  if (action.kind === 'call') {
    return Object.entries(action.values ?? {}).map(([id, value]) => ({ key: `${nodeId} ${id}`, label: `$${nameOf(id)}`, value }))
  }
  return allFields(action).flatMap(({ path, label }) => {
    const value = getPath(action, path)
    return Array.isArray(value)
      ? value.map((one, index) => ({ key: `${action.id} ${path} ${index}`, label: `${label} ${index + 1}`, value: one }))
      : [{ key: `${action.id} ${path}`, label, value }]
  })
}

// As they were typed, by node and by field or branch. Optimizing turns what never changes into plain values.
export function typedIn({ steps, variables, parameters }: Program): Map<string, string> {
  const names = new Map([...variables, ...parameters].map(({ id, name }) => [id, name]))
  const nameOf = (id: string) => names.get(id)
  const typed = new Map<string, string>()
  for (const { action, nodeIds } of steps) {
    if (action.kind === 'if') {
      for (const { id, condition } of action.branches) typed.set(`${nodeIds[0]} ${id}`, writtenCondition(condition, nameOf, action.shared))
      continue
    }
    if (action.kind === 'loop' && action.repeat.kind === 'while') typed.set(`${action.id} while`, writtenCondition(action.repeat.condition, nameOf))
    for (const { key, value } of fieldsOf(action, nodeIds[0]!, nameOf)) {
      if (isFormula(value)) typed.set(key, writtenValue(value, nameOf))
    }
  }
  return typed
}

export function createDetails({ action, nodeIds }: Step, write: Writer, variable: ActionContext['variable'], typed: ReadonlyMap<string, string> = new Map()) {
  const nameOf = (id: string) => variable(id)?.variable.name
  const fields = fieldsOf(action, nodeIds[0]!, nameOf)
  // For each call of `flow.Show`, what is known about it already: the start of a JSON object.
  const told: string[] = []

  function show(part: LoggedPart, code: string, type?: FormulaType): string {
    told.push(JSON.stringify(part).slice(1, -1))
    // AHK has no true and false of its own.
    return `flow.Show(${told.length}, ${code}${type === 'boolean' ? ', true' : ''})`
  }

  // Of a branch, or of a loop.
  function typedCondition(condition: Condition): string | undefined {
    if (action.kind !== 'if') return typed.get(`${nodeIds[0]} while`)
    const branch = action.branches.find(branch => branch.condition === condition)
    return nodeIds.map(id => typed.get(`${id} ${branch?.id}`)).find(text => text !== undefined)
  }

  const cut = (text: string) => text.length > LONGEST_WRITTEN ? `${text.slice(0, LONGEST_WRITTEN)}…` : text

  function showing(shared: readonly Shared[]): Writer {
    const watch: Watch = (value, code, type) => show({ kind: 'part', written: cut(writtenValue(value, nameOf, shared)) }, code, type)
    const plain = write.withShared(shared)
    const watched = write.withShared(shared, watch)
    return {
      ...plain,
      value(value: Value, wanted?: FormulaType) {
        const code = plain.value(value, wanted)
        const field = fields.find(field => field.value === value)
        if (!field) return code
        const written = typed.get(field.key) ?? (isFormula(value) ? writtenValue(value, nameOf, shared) : undefined)
        return show({ kind: 'field', name: field.label, written: written && cut(written) }, code, wanted ?? plain.typeOf(value))
      },
      condition(condition) {
        // Its parts are told first, so they come before it.
        const code = watched.condition(condition)
        const short = cut(writtenCondition(condition, nameOf, shared))
        const written = cut(typedCondition(condition) ?? short)
        return show({ kind: 'check', written, ...(short !== written && { short }) }, code, 'boolean')
      },
      withShared: showing
    }
  }

  function tell(kind: 'before' | 'saved', id: string): string[] {
    const { variable: { name, type }, name: code } = variable(id) as { variable: Variable, name: string }
    return [show({ kind, name: `$${name}` }, code, type)]
  }

  return { write: showing([]), tell, told }
}
