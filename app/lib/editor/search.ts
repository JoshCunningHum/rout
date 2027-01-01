import Fuse from 'fuse.js'
import { allFields, definitionOf, nodeInputs, nodeOutputs, nodeSummary, nodeTitle, parameterFields, type NodeField, type SummaryContext } from '~/lib/nodes/registry'
import { conditionLabel, formulaText, screenText, windowText } from '~/lib/nodes/values'
import { literalText } from '~/lib/nodes/variables'
import type { Case, Branch, CanvasNode, Condition, Value, Variable, WindowMatch } from '~/types/space'
import { getPath } from './paths'
import { namesPoints } from './stacks'

// Finds nodes by what they are called and what is in them. See docs/design/node-structure.md, Finding a node.

// From the first character up to, but not with, the last one.
export type Range = readonly [from: number, to: number]

// Something to find in a node. `place` says where it is on the canvas: `title`, `summary`, or `in.`, `out.` or `point.` with
// the id of a point. The canvas doesn't show `type` and `field`.
export interface NodeText {
  place: string
  text: string
  // The name of the field.
  label?: string
}

export interface FoundText extends NodeText {
  ranges: Range[]
}

export interface NodeMatch {
  node: CanvasNode
  // The best one first.
  found: FoundText[]
}

function conditionTexts(condition: Condition): string[] {
  return condition.kind === 'group' ? condition.conditions.flatMap(conditionTexts) : [conditionLabel(condition)]
}

function fieldTexts(node: CanvasNode, { path, input, options }: NodeField, { variableName }: SummaryContext): string[] {
  const value = getPath(node, path)
  if (value === undefined || value === null) return []
  switch (input) {
    case 'text':
    case 'keys':
    case 'programName':
    case 'time':
    case 'dateTime':
    case 'number':
      return [String(value)]
    case 'choice':
      return (Array.isArray(value) ? value : [value]).flatMap(one => options?.find(option => option.value === String(one))?.label ?? [])
    case 'variable': {
      const name = variableName(value as string)
      return name ? [`$${name}`] : []
    }
    case 'formula':
    case 'numberFormula':
    case 'position':
    case 'region':
    case 'color':
    case 'program':
    case 'path':
    case 'regex':
      return [formulaText(value as Value)]
    case 'formulas': return (value as Value[]).map(formulaText)
    case 'condition': return conditionTexts(value as Condition)
    case 'branches': return (value as (Branch | Case)[]).flatMap(one => 'condition' in one ? conditionTexts(one.condition) : formulaText(one.comparand))
    case 'windows': return (value as WindowMatch[]).map(windowText)
    case 'screen': return [screenText(value as string)]
    case 'parameters': return (value as Variable[]).flatMap(({ name, type, initial }) => [`$${name}`, literalText(initial, type)])
    // What is left is shown in another way, such as the points, or has nothing to read, such as a switch or a recording.
    default: return []
  }
}

// The name of the kind is only there when the title says something else.
export function textsOf(node: CanvasNode, context: SummaryContext): NodeText[] {
  const [title, type] = [nodeTitle(node, context), definitionOf(node.kind).label]
  const inputs = nodeInputs(node, context)
  const outputs = nodeOutputs(node, context)
  const called = node.kind === 'functionCall' ? context.functionOf(node.functionId) : undefined
  const fields = [...allFields(node), ...parameterFields(called?.parameters ?? [])].filter(({ when }) => !when || when(node))
  const texts: NodeText[] = [
    { place: 'title', text: title },
    ...(type === title ? [] : [{ place: 'type', text: type }]),
    { place: 'summary', text: nodeSummary(node, context) },
    ...(node.kind === 'function'
      ? node.points.map(({ id, label }) => ({ place: `point.${id}`, text: label }))
      : [
          ...(namesPoints(node, inputs.length) ? inputs.map(({ id, label }) => ({ place: `in.${id}`, text: label })) : []),
          ...(namesPoints(node, outputs.length) ? outputs.map(({ id, label }) => ({ place: `out.${id}`, text: label })) : [])
        ]),
    ...fields.flatMap(field => fieldTexts(node, field, context).map(text => ({ place: 'field', text, label: field.label })))
  ]
  return texts.filter(({ text }) => text.trim())
}

// Which place counts more.
const WEIGHTS: Record<string, number> = { title: 0, type: 2, summary: 3, in: 3, out: 3, point: 3, field: 4 }
const weightOf = (place: string) => WEIGHTS[place.split('.')[0]!]!

function exactRanges(text: string, word: string): Range[] {
  // Some capitals turn into two small letters, which would move everything after them.
  const lower = text.toLowerCase().length === text.length ? text.toLowerCase() : text
  const ranges: Range[] = []
  for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) ranges.push([at, at + word.length])
  return ranges
}

function merged(ranges: Range[]): Range[] {
  const result: [number, number][] = []
  for (const [from, to] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = result.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else result.push([from, to])
  }
  return result
}

// Every word has to be somewhere in the node. A word that is nowhere in the space is taken for a typo, and finds what looks
// like it.
export function findNodes(nodes: Iterable<CanvasNode>, search: string, context: SummaryContext): NodeMatch[] {
  const phrase = search.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!phrase) return []
  const all = [...nodes].map(node => ({ node, texts: textsOf(node, context) }))
  const texts = all.flatMap(({ texts }) => texts)

  const byWord = phrase.split(' ').map((word): Map<NodeText, Range[]> => {
    const exact = texts.flatMap((text) => {
      const ranges = exactRanges(text.text, word)
      return ranges.length ? [[text, ranges] as const] : []
    })
    if (exact.length) return new Map(exact)
    const similar = new Fuse(texts, { keys: ['text'], threshold: 0.3, ignoreLocation: true, includeMatches: true })
    return new Map(similar.search(word).map(({ item, matches }) => {
      const ranges = (matches?.[0]?.indices ?? []).map(([from, to]): Range => [from, to + 1])
      // Single letters are mostly there by chance.
      const long = ranges.filter(([from, to]) => to - from > 1)
      return [item, long.length ? long : ranges]
    }))
  })

  return all
    .flatMap(({ node, texts }) => {
      if (!byWord.every(found => texts.some(text => found.has(text)))) return []
      const found = texts.flatMap((text): FoundText[] => {
        const ranges = merged(byWord.flatMap(found => found.get(text) ?? []))
        return ranges.length ? [{ ...text, ranges }] : []
      }).sort((a, b) => weightOf(a.place) - weightOf(b.place))

      const title = nodeTitle(node, context).toLowerCase()
      const bonus = title === phrase ? 3 : title.startsWith(phrase) ? 2 : title.includes(phrase) ? 1 : 0
      const cost = byWord.reduce((sum, found) => sum + Math.min(...texts.filter(text => found.has(text)).map(({ place }) => weightOf(place))), 0)
      return [{ node, found, cost: cost - bonus }]
    })
    .sort((a, b) => a.cost - b.cost)
    .map(({ node, found }) => ({ node, found }))
}

// The part around the first match, in one line.
export function excerpt(text: string, ranges: readonly Range[], longest = 60): { text: string, ranges: Range[] } {
  const first = ranges[0]?.[0] ?? 0
  const lineStart = text.lastIndexOf('\n', first - 1) + 1
  const lineEnd = text.indexOf('\n', first)
  const line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd)
  const indent = line.length - line.trimStart().length
  // Far into a long line, it starts a little before the match.
  const start = lineStart + Math.max(indent, first - lineStart > longest / 2 ? first - lineStart - 15 : 0)
  const end = lineStart + line.length
  const before = start > lineStart + indent ? '…' : ''
  return {
    text: before + text.slice(start, end),
    ranges: ranges.flatMap(([from, to]): Range[] => {
      const [a, b] = [Math.max(from, start), Math.min(to, end)]
      return a < b ? [[a - start + before.length, b - start + before.length]] : []
    })
  }
}

// The ranges of a text that is drawn in parts, for one of the parts.
export const rangesIn = (ranges: readonly Range[], from: number, length: number): Range[] => ranges.flatMap(([a, b]): Range[] => {
  const [start, end] = [Math.max(a - from, 0), Math.min(b - from, length)]
  return start < end ? [[start, end]] : []
})
