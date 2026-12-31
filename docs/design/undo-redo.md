# Undo and redo

The history is a list of small changes, not copies of the whole graph.

```mermaid
classDiagram
  direction LR
  class History {
    undoStack
    redoStack
    commit()
    undo()
    redo()
  }
  class HistoryEntry {
    label
  }
  class Change {
    target: node | edge | variable | onlyIn | overrides
    id
    before?
    after?
  }
  History o-- "*" HistoryEntry
  HistoryEntry *-- "1..*" Change
```

One user action is one entry. Undo puts back every `before` in the entry, last change first. Redo applies every `after`.

| Action | Changes in the entry |
| --- | --- |
| Add a node | One, with no `before` |
| Remove a node | One with no `after`, plus one for each of its edges and child nodes |
| Edit a field, or turn a node on or off | One |
| Move nodes | One per node, recorded when the drag ends |
| Connect or disconnect | One, on the edge |
| Change the apps a space works in | One, on `onlyIn` |
| Change a space's own settings | One, on `overrides` |
| Stack nodes, or break a stack | The edges and positions that change |

## Rules

- Typing in a field becomes one entry, not one per letter.
- A new edit clears the redo stack.
- The history is kept in memory for each open space, up to 100 entries, and is gone when the space closes.
- Pan, zoom and selection aren't recorded. Neither are changes outside the graph, such as renaming the space or moving
  it to another folder.
- Undo and redo save the space and [re-check it](./pipeline.md) like any other edit.
