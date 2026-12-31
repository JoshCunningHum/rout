import { z } from 'zod'
import { getPath } from '~/lib/editor/paths'
import { checkFormula, TYPE_NAMES } from '~/lib/formula/check'
import type { FormulaType } from '~/lib/formula/functions'
import type { Span } from '~/lib/formula/parse'
import { tryRegex } from '~/lib/regex'
import type { CanvasNode, Case, Condition, SwitchNode, TextMatch, Value, ValueType, Variable, WindowMatch } from '~/types/space'
import { definitionOf, type NodeField } from './registry'
import { conditionText, formulaText, operatorText } from './values'

// Finds values that don't fit their field, before the script runs. Mistakes are still saved as typed.
// Something empty isn't a mistake here, so a new node doesn't start out with errors. The exception is Find
// image, which has no field that shows what is missing.

type Variables = readonly Variable[]

export interface FormulaRule {
  type: FormulaType
  // Only for a plain number. What a formula gives isn't known yet.
  min?: number
  max?: number
  // Something else that is wrong, whatever is typed.
  conflict?: string
}

export type FormulaProblem = { message: string } & Span

function numberSchema({ min = -Infinity, max = Infinity }: Pick<FormulaRule, 'min' | 'max'>) {
  return z.number('This needs a number').min(min, `Use ${min} or more`).max(max, `Use ${max} or less`)
}

function formulaSchema(variables: Variables, rule: FormulaRule) {
  return z.string().superRefine((text, context) => {
    const report = (message: string, span: Span = { start: 0, end: text.length }) =>
      context.addIssue({ code: 'custom', message, params: { start: span.start, end: span.end } })

    if (rule.conflict) return report(rule.conflict)
    if (!text.trim()) return
    const { error } = checkFormula(text, variables, rule.type)
    if (error) return report(error.message, error)
    if (rule.type !== 'number' || !Number.isFinite(Number(text))) return
    const limits = numberSchema(rule).safeParse(Number(text))
    if (!limits.success) report(limits.error.issues[0]!.message)
  })
}

export function formulaProblem(text: string, variables: Variables, rule: FormulaRule): FormulaProblem | undefined {
  const issue = formulaSchema(variables, rule).safeParse(text).error?.issues[0]
  if (!issue) return
  return { message: issue.message, ...(issue as unknown as { params: Span }).params }
}

const nameSchema = z.string().regex(/^[a-z_]\w*$/i, 'Use letters, digits and _, and don\'t start with a digit')

function variableSchema(variables: Variables, type: ValueType | undefined) {
  return z.string().superRefine((id, context) => {
    const report = (message: string) => context.addIssue({ code: 'custom', message })
    const variable = variables.find(other => other.id === id)
    if (!variable) return report('This variable was deleted')
    if (!nameSchema.safeParse(variable.name).success) return report(`Rename $${variable.name}, so formulas can use it`)
    if (type && variable.type !== type) report(`This needs a variable that holds ${TYPE_NAMES[type]}, but $${variable.name} holds ${TYPE_NAMES[variable.type]}`)
  })
}

const patternSchema = z.string().superRefine((pattern, context) => {
  const { error } = tryRegex(pattern, '', false)
  if (error) context.addIssue({ code: 'custom', message: error })
})

// Only a pattern can be wrong.
export function patternProblem({ compare, text }: TextMatch): string | undefined {
  return compare === 'regex' ? patternSchema.safeParse(text).error?.issues[0]?.message : undefined
}

export function windowsProblem(windows: readonly WindowMatch[]): string | undefined {
  return windows.flatMap(({ title, exe, class: windowClass }) => [title, exe, windowClass])
    .map(part => part && patternProblem(part))
    .find(Boolean)
}

// What a formula field needs. Nothing for the other fields.
export function fieldRule(node: CanvasNode, field: NodeField, variables: Variables): FormulaRule | undefined {
  switch (field.input) {
    case 'numberFormula': return { type: 'number', min: field.min, max: field.max }
    case 'position':
    case 'region':
    case 'color': return { type: field.input }
    case 'condition': return { type: 'boolean' }
    case 'program': return { type: 'text' }
    case 'formula': {
      const variable = node.kind === 'setVariable' && variables.find(({ id }) => id === node.variableId)
      return { type: variable ? variable.type : field.wants ?? 'any' }
    }
  }
}

function fieldSchema(field: NodeField, variables: Variables): z.ZodType {
  switch (field.input) {
    case 'number': return numberSchema(field).int('Use a whole number')
    case 'switch': return z.boolean()
    case 'choice':
    case 'swatch': {
      const option = z.enum(field.options!.map(({ value }) => value))
      return field.multiple ? z.array(option) : option
    }
    case 'variable': return variableSchema(variables, field.creates)
    case 'node': return z.object({ nodeId: z.string(), handleId: z.string() })
    case 'text':
    case 'screen':
    case 'keys': return z.string()
    default: return z.unknown()
  }
}

// The branches have several values each, so `rowProblems` checks those.
export function fieldProblem(node: CanvasNode, field: NodeField, variables: Variables): string | undefined {
  const value = getPath(node, field.path)
  if (value === undefined) return
  if (field.input === 'windows') return windowsProblem(value as WindowMatch[])
  if (field.input === 'formulas') {
    return (value as Value[]).map(item => formulaProblem(formulaText(item), variables, { type: field.wants ?? 'any' })?.message).find(Boolean)
  }
  const rule = fieldRule(node, field, variables)
  if (rule) {
    const text = field.input === 'condition' ? conditionText(value as Condition) : formulaText(value as Value)
    return formulaProblem(text, variables, rule)?.message
  }
  const result = field.input === 'regex'
    ? patternSchema.safeParse(formulaText(value as Value))
    : fieldSchema(field, variables).safeParse(value)
  return result.error?.issues[0]?.message
}

const OPERATOR_TYPES: Partial<Record<Case['operator'], ValueType>> = {
  '<': 'number',
  '<=': 'number',
  '>': 'number',
  '>=': 'number',
  'contains': 'text',
  'notContains': 'text',
  'startsWith': 'text',
  'endsWith': 'text'
}

// What the value of a case needs, which depends on what the Switch looks at.
export function caseRule(node: SwitchNode, { operator }: Case, variables: Variables): FormulaRule {
  const given = checkFormula(formulaText(node.value), variables).type ?? 'any'
  const needed = OPERATOR_TYPES[operator]
  if (!needed) return { type: given }
  const conflict = given === 'any' || given === needed
    ? undefined
    : `"${operatorText(operator)}" needs ${TYPE_NAMES[needed]}, but the value of this Switch is ${TYPE_NAMES[given]}`
  return { type: needed, conflict }
}

function rowProblems(node: CanvasNode, variables: Variables): string[] {
  const rows = node.kind === 'if'
    ? node.branches.map(branch => ({ label: branch.label, name: 'Condition', text: conditionText(branch.condition), rule: { type: 'boolean' } as FormulaRule }))
    : node.kind === 'switch'
      ? node.cases.map(item => ({ label: item.label, name: 'Case', text: formulaText(item.comparand), rule: caseRule(node, item, variables) }))
      : []
  return rows.flatMap(({ label, name, text, rule }, index) => {
    const problem = formulaProblem(text, variables, rule)
    return problem ? [`${label || `${name} ${index + 1}`}: ${problem.message}`] : []
  })
}

// Everything wrong in a node, one line each.
export function nodeProblems(node: CanvasNode, variables: Variables): string[] {
  const fields = definitionOf(node.kind).fields.filter(field => field.when?.(node) ?? true)
  return [
    ...(node.kind === 'detectImage' && !(node.screenshotId && node.target) ? ['Draw what to find on a screenshot'] : []),
    ...fields.flatMap((field) => {
      const problem = fieldProblem(node, field, variables)
      return problem ? [`${field.label}: ${problem}`] : []
    }),
    ...rowProblems(node, variables)
  ]
}

const numbers = (...names: string[]) => z.object(Object.fromEntries(names.map(name => [name, z.number('This needs numbers')])))

const INITIAL_SCHEMAS: Record<ValueType, z.ZodType> = {
  text: z.string('This needs text'),
  number: z.number('This needs a number'),
  boolean: z.boolean('This needs true or false'),
  position: numbers('x', 'y'),
  region: numbers('left', 'top', 'right', 'bottom'),
  color: z.string().regex(/^#[\da-f]{6}$/i, 'A color looks like #ff8800'),
  list: z.array(z.unknown(), 'This needs a list')
}

export function variableProblems(variable: Variable, variables: Variables): { name?: string, initial?: string } {
  const taken = variables.some(other => other.id !== variable.id && other.name === variable.name)
  return {
    name: nameSchema.safeParse(variable.name).error?.issues[0]?.message ?? (taken ? 'Another variable has this name' : undefined),
    initial: INITIAL_SCHEMAS[variable.type].safeParse(variable.initial).error?.issues[0]?.message
  }
}
