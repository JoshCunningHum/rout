// The list shown by `?`. The handlers are in components/canvas/SpaceCanvas.vue.
// `meta` is Cmd on macOS and Ctrl elsewhere.
export const CANVAS_SHORTCUTS: { title: string, items: { label: string, keys: string[][] }[] }[] = [
  {
    title: 'Nodes',
    items: [
      { label: 'Add a node at the cursor', keys: [['N'], ['/'], ['Double-click the canvas or a group']] },
      { label: 'Add the next one', keys: [['Drop a wire']] },
      { label: 'Replace a wire', keys: [['Drag it']] },
      { label: 'Move a wire to a new node', keys: [['Drag it', 'Right-click']] },
      { label: 'Edit', keys: [['Double-click']] },
      { label: 'Rename', keys: [['F2'], ['Double-click the name']] },
      { label: 'Group nodes, or make a function', keys: [['Drag a box over them']] },
      { label: 'Add a point to a function', keys: [['Drop a wire on its border']] },
      { label: 'Move a point', keys: [['Drag its name']] },
      { label: 'Turn on or off', keys: [['E']] },
      { label: 'Delete', keys: [['delete'], ['backspace']] },
      { label: 'Move by one step, or five', keys: [['arrowup'], ['shift', 'arrowup']] },
      { label: 'Stack nodes', keys: [['Drag onto a node']] },
      { label: 'Move a stack\'s connection', keys: [['Drag the dashed line']] },
      { label: 'Use an input for the stack', keys: [['Drag it to the top of its node']] },
      { label: 'Duplicate by dragging', keys: [['alt', 'Drag']] }
    ]
  },
  {
    title: 'Editing',
    items: [
      { label: 'Undo, redo', keys: [['meta', 'Z'], ['meta', 'shift', 'Z']] },
      { label: 'Copy, cut, paste', keys: [['meta', 'C'], ['meta', 'X'], ['meta', 'V']] },
      { label: 'Duplicate', keys: [['meta', 'D']] },
      { label: 'Select all', keys: [['meta', 'A']] },
      { label: 'Add to the selection', keys: [['shift', 'Click']] },
      { label: 'Clear the selection', keys: [['escape']] }
    ]
  },
  {
    title: 'View',
    items: [
      { label: 'Pan', keys: [['Space', 'Drag'], ['Scroll']] },
      { label: 'Zoom', keys: [['meta', 'Scroll'], ['Pinch']] },
      { label: 'Find a node', keys: [['meta', 'F']] },
      { label: 'Go to a trigger', keys: [['T']] },
      { label: 'Problems', keys: [['P']] },
      { label: 'Variables, at the cursor', keys: [['V']] },
      { label: 'Log', keys: [['L']] },
      { label: 'Fit everything', keys: [['shift', '1']] },
      { label: 'Fit the selection', keys: [['shift', '2']] },
      { label: 'Zoom to 100%', keys: [['meta', '0']] },
      { label: 'Sidebar', keys: [['meta', 'B']] },
      { label: 'Find a space', keys: [['meta', 'K']] },
      { label: 'Space settings', keys: [['meta', ',']] },
      { label: 'Shortcuts and functions', keys: [['?']] }
    ]
  }
]
