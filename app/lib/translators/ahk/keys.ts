import { splitKeys } from '~/lib/keys'
import type { Writer } from './values'
import type { KeyModifier, MouseButton, Schedule, Weekday } from '~/types/space'

// Neovim's notation as AHK writes it. See docs/design/node-structure.md, Keyboard.

// In the order AHK's own names have them, since `^+e` and `+^e` are the same hotkey.
const MODIFIERS = [
  { letter: 'C', symbol: '^', name: 'Ctrl', modifier: 'ctrl' },
  { letter: 'A', symbol: '!', name: 'Alt', modifier: 'alt' },
  { letter: 'S', symbol: '+', name: 'Shift', modifier: 'shift' },
  { letter: 'D', symbol: '#', name: 'LWin', modifier: 'win' }
] as const

const NAMES: Record<string, string> = {
  space: 'Space', lt: '<', cr: 'Enter', esc: 'Escape', tab: 'Tab', bs: 'Backspace', del: 'Delete', insert: 'Insert',
  home: 'Home', end: 'End', pageup: 'PgUp', pagedown: 'PgDn', up: 'Up', down: 'Down', left: 'Left', right: 'Right'
}

const BUTTONS: Record<MouseButton, string> = {
  left: 'LButton', right: 'RButton', middle: 'MButton', 4: 'XButton1', 5: 'XButton2'
}

interface Press {
  modifiers: typeof MODIFIERS[number][]
  key: string
}

// Nothing for a key that AHK has no name for.
function readPress(press: string): Press | undefined {
  const inner = press.length > 2 && press.startsWith('<') && press.endsWith('>') ? press.slice(1, -1) : undefined
  const parts = inner?.split(/-(?=.)/) ?? [press]
  const name = parts.pop()!
  const letters = parts.map(part => part.toUpperCase())
  if (!letters.every(letter => MODIFIERS.some(modifier => modifier.letter === letter))) return
  // On its own, `G` is Shift and g. AHK would take it for g.
  if (inner === undefined && /^[A-Z]$/.test(name)) letters.push('S')
  const key = [...name].length === 1
    ? name.toLowerCase()
    : NAMES[name.toLowerCase()] ?? (/^f([1-9]|1\d|2[0-4])$/i.test(name) ? name.toUpperCase() : undefined)
  return key === undefined ? undefined : { modifiers: MODIFIERS.filter(({ letter }) => letters.includes(letter)), key }
}

function pressOf(press: string): Press {
  const result = readPress(press)
  if (!result) throw new Error(`There is no key ${press}`)
  return result
}

export const unknownKeys = (keys: string) => splitKeys(keys).filter(press => !readPress(press))

// `<C-S-e>` is `^+e`.
export function hotkeyOf(press: string): string {
  const { modifiers, key } = pressOf(press)
  return modifiers.map(({ symbol }) => symbol).join('') + key
}

// What is pressed one after another: `<C-S-e>` is Ctrl, Shift, e.
export function heldKeys(press: string): string[] {
  const { modifiers, key } = pressOf(press)
  return [...modifiers.map(({ name }) => name), key]
}

export const buttonOf = (button: MouseButton) => BUTTONS[button]

export const modifierNames = (modifiers: readonly KeyModifier[]) =>
  MODIFIERS.filter(({ modifier }) => modifiers.includes(modifier)).map(({ name }) => name)

export const mouseHotkeyOf = (button: MouseButton, modifiers: readonly KeyModifier[]) =>
  MODIFIERS.filter(({ modifier }) => modifiers.includes(modifier)).map(({ symbol }) => symbol).join('') + BUTTONS[button]

// As AHK counts them.
const DAYS: Record<Weekday, number> = { sun: 1, mon: 2, tue: 3, wed: 4, thu: 5, fri: 6, sat: 7 }
const UNITS = { milliseconds: 1, seconds: 1000, minutes: 60_000, hours: 3_600_000 }

// In ms.
export function intervalCode({ amount, unit }: Schedule['every'], write: Pick<Writer, 'value'>): string {
  if (amount.kind === 'literal') return String(Number(amount.value) * UNITS[unit])
  const code = write.value(amount, 'number')
  return unit === 'milliseconds' ? code : `(${code}) * ${UNITS[unit]}`
}

// For `RoutClock`.
export function scheduleCode(schedule: Schedule, interval: string): string {
  const { kind, daily, once } = schedule
  if (kind === 'every') return `{ every: ${interval} }`
  if (kind === 'daily') return `{ daily: "${daily.time.replace(/\D/g, '')}", days: "${daily.weekdays.map(day => DAYS[day]).sort().join('')}" }`
  const digits = once.replace(/\D/g, '').slice(0, 14)
  return `{ once: "${digits && digits.padEnd(14, '0')}" }`
}
