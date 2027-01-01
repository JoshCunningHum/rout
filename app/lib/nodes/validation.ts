import { z } from 'zod'
import { getPath } from '~/lib/editor/paths'
import { checkFormula, TYPE_NAMES } from '~/lib/formula/check'
import { LineError, startsOf } from '~/lib/formula/evaluate'
import type { FormulaType } from '~/lib/formula/functions'
import { tryParse, type Span } from '~/lib/formula/parse'
import { tryRegex } from '~/lib/regex'
import type { CanvasNode, Condition, SwitchNode, TextMatch, Value, ValueType, Variable, WindowMatch } from '~/types/space'
import { isDrawn } from './detection'
import { allFields, parameterFields, soughtNames, type NodeField } from './registry'
import { findOf, isDetection } from './sought'
import { conditionText, formulaText } from './values'
import type { ReadVariable } from './variables'

// Finds values that don't fit their field, before the script runs. Mistakes are still saved as typed.
// Something empty isn't a mistake here, so a new node doesn't start out with errors. The exception is Find
// image, which has no field that shows what is missing.

type Variables = readonly ReadVariable[]

export interface FormulaRule {
  type: FormulaType
  // What the values of a dictionary have to be.
  values?: ValueType[]
  // Only for a plain number. What a formula gives isn't known yet.
  min?: number
  max?: number
  // What is wrong with leaving it empty, and with plain text.
  required?: string
  literal?: (text: string) => string | undefined
}

export type FormulaProblem = { message: string } & Span

function numberSchema({ min = -Infinity, max = Infinity }: Pick<FormulaRule, 'min' | 'max'>) {
  return z.number('This needs a number').min(min, `Use ${min} or more`).max(max, `Use ${max} or less`)
}

function formulaSchema(variables: Variables, rule: FormulaRule) {
  return z.string().superRefine((text, context) => {
    const report = (message: string, span: Span = { start: 0, end: text.length }) =>
      context.addIssue({ code: 'custom', message, params: { start: span.start, end: span.end } })

    if (!text.trim()) return rule.required ? report(rule.required) : undefined
    const { error } = checkFormula(text, variables, rule.type, rule.values)
    if (error) return report(error.message, error)
    const literal = rule.literal && tryParse(text)
    if (literal?.kind === 'literal' && literal.type === 'text') {
      const problem = rule.literal!(String(literal.value))
      if (problem) return report(problem)
    }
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

function variableSchema(variables: Variables, { creates: type }: NodeField) {
  return z.string().superRefine((id, context) => {
    const report = (message: string) => context.addIssue({ code: 'custom', message })
    const variable = variables.find(other => other.id === id)
    if (!variable) return report('This variable was deleted, or belongs to another function')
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

// The first mistake in a condition, however deep it is.
export function conditionProblem(condition: Condition, variables: Variables): string | undefined {
  if (condition.kind === 'group') return condition.conditions.map(inner => conditionProblem(inner, variables)).find(Boolean)
  if (condition.kind === 'activeWindow') return windowsProblem(condition.windows)
  return formulaProblem(conditionText(condition), variables, { type: 'boolean' })?.message
}

// What a formula field needs. Nothing for the other fields.
export function fieldRule(node: CanvasNode, field: NodeField, variables: Variables): FormulaRule | undefined {
  switch (field.input) {
    case 'numberFormula': return { type: 'number', min: field.min, max: field.max }
    case 'position':
    case 'region':
    case 'color': return { type: field.input }
    case 'program':
    case 'path': return { type: 'text', required: field.required, literal: field.literal }
    case 'formula': {
      const variable = node.kind === 'setVariable' && variables.find(({ id }) => id === node.variableId)
      return { type: variable ? variable.type : field.wants ?? 'any', values: variable ? variable.values : field.wantsValues, required: field.required, literal: field.literal }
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
    case 'variable': return variableSchema(variables, field)
    case 'node': return z.object({ nodeId: z.string(), handleId: z.string() })
    case 'time': return z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 18:00')
    case 'dateTime': return z.string().refine(date => !date || !Number.isNaN(Date.parse(date)), 'This isn\'t a date and time')
    case 'text':
    case 'programName':
    case 'screen':
    case 'keys': return z.string()
    default: return z.unknown()
  }
}

// The branches have several values each, so `rowProblems` checks those.
export function fieldProblem(node: CanvasNode, field: NodeField, variables: Variables): string | undefined {
  const value = getPath(node, field.path)
  if (value === undefined) return
  if (field.input === 'condition') return conditionProblem(value as Condition, variables)
  if (field.input === 'windows') return windowsProblem(value as WindowMatch[])
  if (field.input === 'formulas') {
    return (value as Value[]).map(item => formulaProblem(formulaText(item), variables, { type: field.wants ?? 'any' })?.message).find(Boolean)
  }
  const rule = fieldRule(node, field, variables)
  if (rule) {
    return formulaProblem(formulaText(value as Value), variables, rule)?.message
  }
  if (field.required && (Array.isArray(value) ? !value.length : !String(value).trim())) return field.required
  const result = field.input === 'regex'
    ? patternSchema.safeParse(formulaText(value as Value))
    : fieldSchema(field, variables).safeParse(value)
  return result.error?.issues[0]?.message
}

// A case is compared with the value of the Switch, so it has to give the same type.
export function caseRule(node: SwitchNode, variables: Variables): FormulaRule {
  return { type: checkFormula(formulaText(node.value), variables).type ?? 'any' }
}

function rowProblems(node: CanvasNode, variables: Variables): string[] {
  const rows = node.kind === 'if'
    ? node.branches.map(({ label, condition }) => ({ label, name: 'Condition', problem: conditionProblem(condition, variables) }))
    : node.kind === 'switch'
      ? node.cases.map(item => ({ label: item.label, name: 'Case', problem: formulaProblem(formulaText(item.comparand), variables, caseRule(node, variables))?.message }))
      : []
  return rows.flatMap(({ label, name, problem }, index) => problem ? [`${label || `${name} ${index + 1}`}: ${problem}`] : [])
}

function drawingProblems(node: CanvasNode): string[] {
  if (!isDetection(node)) return []
  const find = findOf(node)
  if (find.kind !== 'detectImage') return []
  const names = soughtNames(find)
  return find.images.flatMap((image, index) => isDrawn(image) ? [] : [`${names.length > 1 ? `${names[index]}: ` : ''}Draw what to find on a screenshot`])
}

// Everything wrong in a node, one line each. `parameters` are those of the function it calls.
export function nodeProblems(node: CanvasNode, variables: Variables, parameters: readonly Variable[] = []): string[] {
  const fields = [...allFields(node).filter(field => field.when?.(node) ?? true), ...parameterFields(parameters)]
  return [
    ...drawingProblems(node),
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
  list: z.array(z.unknown(), 'This needs a list'),
  dictionary: z.object({ kind: z.literal('draft'), text: z.string() }, 'This needs keys with their values')
}

export function variableProblems(variable: Variable, variables: Variables): { name?: string, initial?: string } {
  const taken = variables.find(other => other.id !== variable.id && other.name === variable.name)
  return {
    name: nameSchema.safeParse(variable.name).error?.issues[0]?.message ?? (taken && `Another ${taken.isParameter ? 'parameter' : 'variable'} has this name`),
    initial: INITIAL_SCHEMAS[variable.type].safeParse(variable.initial).error?.issues[0]?.message ?? startProblem(variable, variables)?.message
  }
}

// In the lines of a dictionary. Only a parameter can start with other parameters of its function.
export function startProblem(variable: Variable, variables: Variables): LineError | undefined {
  if (variable.type !== 'dictionary') return
  const isParameter = variables.find(({ id }) => id === variable.id)?.isParameter
  try {
    startsOf(variables.filter(other => isParameter || !other.isParameter))(variable)
  } catch (error) {
    if (error instanceof LineError) return error
    throw error
  }
}
