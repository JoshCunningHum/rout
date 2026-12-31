import { nodeOutputs } from '~/lib/nodes/registry'
import { draft, emptyCondition } from '~/lib/nodes/values'
import type { Branch, CanvasNode, Case, Condition, Value } from '~/types/space'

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

// The branches of an If or the cases of a Switch, in the order they are checked. Both the form and the
// dialog edit them. See docs/design/conditions.md.
export function useBranchRows(node: () => CanvasNode) {
  const details = useDetails()

  const list = computed<{ path: string, items: (Branch | Case)[] }>(() => {
    const current = node()
    if (current.kind === 'if') return { path: 'branches', items: current.branches }
    if (current.kind === 'switch') return { path: 'cases', items: current.cases }
    return { path: '', items: [] }
  })

  const rows = computed(() => {
    const outputs = nodeOutputs(node())
    return list.value.items.map((item, index): BranchRow => {
      const row = { id: item.id, label: item.label ?? '' }
      if ('comparand' in item) return { ...row, placeholder: 'Name', value: item.comparand }
      return { ...row, placeholder: item.label ? '' : outputs[index]!.label, condition: item.condition }
    })
  })

  function set(index: number, path: string, value: unknown, typing = false) {
    details.edit({ type: 'field', id: node().id, path: `${list.value.path}.${index}.${path}`, value, typing })
  }

  function setItems(items: (Branch | Case)[]) {
    details.edit({ type: 'field', id: node().id, path: list.value.path, value: items })
  }

  function add() {
    const id = crypto.randomUUID()
    setItems([...list.value.items, node().kind === 'switch' ? { id, comparand: draft(), matchCase: false } : { id, condition: emptyCondition() }])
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
