import type { ScriptSettings } from '~/constants/script-settings'
import type { Translation } from '../translator'
import { hotkeyOf } from './keys'
import flow from './runtime/flow.ahk?raw'
import input from './runtime/input.ahk?raw'
import live from './runtime/live.ahk?raw'
import motion from './runtime/motion.ahk?raw'
import rout from './runtime/rout.ahk?raw'
import screen from './runtime/screen.ahk?raw'
import tools from './runtime/tools.ahk?raw'
import values from './runtime/values.ahk?raw'
import { quoted } from './text'

export const HEADER = `#Requires AutoHotkey v2.0
#SingleInstance Force
; Each trigger pauses the flow that was running, so many can be waiting at once.
#MaxThreads 255`

// routd starts and stops these itself, and has the only icon.
const LIVE_HEADER = HEADER.replace('#SingleInstance Force', '#SingleInstance Off\n#NoTrayIcon')

export const RUNTIME = [rout, flow, motion, input, values, screen, tools, live].map(text => text.trim()).join('\n\n')

export function bundle(translations: Translation[], { panicKey }: ScriptSettings, { isLive = false } = {}): string {
  const names = translations.map(({ code }) => /^class (\w+)/m.exec(code)![1])
  return `${[
    '; Made with rout.',
    isLive ? LIVE_HEADER : HEADER,
    `Rout.Start([${names.join(', ')}], ${quoted(hotkeyOf(panicKey))}${isLive ? ', true' : ''})`,
    ...translations.map(({ code }) => code),
    RUNTIME
  ].join('\n\n')}\n`
}
