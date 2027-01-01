import { newImage, newPixel } from '~/lib/nodes/detection'
import { nodeOutputs } from '~/lib/nodes/registry'
import { findOf, isDetection, soughtList } from '~/lib/nodes/sought'
import { draft, emptyCondition } from '~/lib/nodes/values'
import type { Branch, CanvasNode, Case, Condition, ImageToFind, PixelToFind, TextToFind, Value } from '~/types/space'

export interface BranchRow {
  id: string
  label: string
  // What the output of a condition is called without a label.
  placeholder: string
  // For an If.
  condition?: Condition
  // For a Switch.
  value?: Value
}

type Row = Branch | Case | ImageToFind | TextToFind | PixelToFind

// The branches of an If, the cases of a Switch, or what a detection node looks for, in the order they are checked. Both
// the form and the dialog edit them. See docs/design/conditions.md.
export function useBranchRows(node: () => CanvasNode) {
  const details = useDetails()

  const list = computed<{ path: string, items: Row[] }>(() => {
    const current = node()
    if (current.kind === 'if') return { path: 'branches', items: current.branches }
    if (current.kind === 'switch') return { path: 'cases', items: current.cases }
    if (isDetection(current)) return soughtList(current)
    return { path: '', items: [] }
  })

  const rows = computed(() => {
    const outputs = nodeOutputs(node())
    return list.value.items.map((item, index): BranchRow => {
      const row = { id: item.id, label: item.label ?? '' }
      if ('comparand' in item) return { ...row, placeholder: 'Name', value: item.comparand }
      const placeholder = item.label ? '' : outputs[index]!.label
      if ('condition' in item) return { ...row, placeholder, condition: item.condition }
      return { ...row, placeholder }
    })
  })

  function set(index: number, path: string, value: unknown, typing = false) {
    details.edit({ type: 'field', id: node().id, path: `${list.value.path}.${index}.${path}`, value, typing })
  }

  function setItems(items: Row[]) {
    details.edit({ type: 'field', id: node().id, path: list.value.path, value: items })
  }

  function add() {
    const item = newItem()
    setItems([...list.value.items, item])
    return item.id
  }

  function newItem(): Row {
    const id = crypto.randomUUID()
    const current = node()
    if (current.kind === 'switch') return { id, comparand: draft(), matchCase: false }
    if (!isDetection(current)) return { id, condition: emptyCondition() }
    const find = findOf(current)
    if (find.kind === 'detectImage') return newImage(find)
    return find.kind === 'detectPixel' ? newPixel(find) : { id }
  }

  function remove(index: number) {
    setItems(list.value.items.toSpliced(index, 1))
  }

  // `to` is its place afterwards.
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= list.value.items.length) return
    const items = [...list.value.items]
    items.splice(to, 0, ...items.splice(from, 1))
    setItems(items)
  }

  return { rows, set, add, remove, move }
}
