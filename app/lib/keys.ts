// Writes a key press in Neovim's notation: `g`, `G`, `<C-s>`, `<F5>`.
// See docs/design/node-structure.md, Keyboard.

const NAMES: Record<string, string> = {
  ' ': 'Space',
  '<': 'lt',
  'Enter': 'CR',
  'Escape': 'Esc',
  'Tab': 'Tab',
  'Backspace': 'BS',
  'Delete': 'Del',
  'Insert': 'Insert',
  'Home': 'Home',
  'End': 'End',
  'PageUp': 'PageUp',
  'PageDown': 'PageDown',
  'ArrowUp': 'Up',
  'ArrowDown': 'Down',
  'ArrowLeft': 'Left',
  'ArrowRight': 'Right'
}

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>

// With a modifier held, `key` can be another character (Alt+t is † on a Mac), so the place of the key
// on the keyboard counts instead.
function characterOf({ key, code, ctrlKey, altKey, metaKey }: KeyPress): string {
  if (!ctrlKey && !altKey && !metaKey && key !== 'Dead') return key
  return /^(?:Key|Digit)(.)$/.exec(code)?.[1]?.toLowerCase() ?? key
}

// Null for a modifier on its own, and for keys without a name here.
export function toNotation(press: KeyPress): string | null {
  const { key, ctrlKey, altKey, shiftKey, metaKey } = press
  const character = characterOf(press)
  const name = NAMES[key] ?? (/^F\d{1,2}$/.test(key) ? key : undefined)
  if (!name && [...character].length !== 1) return null

  const others = [ctrlKey && 'C', altKey && 'A', metaKey && 'D'].filter(Boolean)
  // Shift already shows in a plain character: G, or !.
  const shift = shiftKey && key !== '<' && (name || others.length) ? ['S'] : []
  const parts = [...others, ...shift, name ?? character]
  return parts.length > 1 || name ? `<${parts.join('-')}>` : character
}
