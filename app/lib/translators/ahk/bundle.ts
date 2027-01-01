import type { ScriptSettings } from '~/constants/script-settings'
import type { Translation } from '../translator'
import { hotkeyOf } from './keys'
import clock from './runtime/clock.ahk?raw'
import files from './runtime/files.ahk?raw'
import flow from './runtime/flow.ahk?raw'
import input from './runtime/input.ahk?raw'
import live from './runtime/live.ahk?raw'
import motion from './runtime/motion.ahk?raw'
import overlay from './runtime/overlay.ahk?raw'
import pipe from './runtime/pipe.ahk?raw'
import process from './runtime/process.ahk?raw'
import programs from './runtime/programs.ahk?raw'
import rout from './runtime/rout.ahk?raw'
import screen from './runtime/screen.ahk?raw'
import sequence from './runtime/sequence.ahk?raw'
import tools from './runtime/tools.ahk?raw'
import values from './runtime/values.ahk?raw'
import vars from './runtime/vars.ahk?raw'
import watch from './runtime/watch.ahk?raw'
import windows from './runtime/windows.ahk?raw'
import { quoted } from './text'

export const HEADER = `#Requires AutoHotkey v2.0
#SingleInstance Force
; Each trigger pauses the flow that was running, so many can be waiting at once.
#MaxThreads 255`

// routd starts and stops these itself, and has the only icon.
const LIVE_HEADER = HEADER.replace('#SingleInstance Force', '#SingleInstance Off\n#NoTrayIcon')

export const RUNTIME = [rout, flow, sequence, clock, motion, input, values, vars, screen, windows, tools, pipe, watch, process, programs, files, overlay, live].map(text => text.trim()).join('\n\n')

export function bundle(translations: Translation[], { panicKey, sequenceGapMs }: ScriptSettings, { isLive = false } = {}): string {
  const names = translations.map(({ code }) => /^class (\w+)/m.exec(code)![1])
  return `${[
    '; Made with rout.',
    isLive ? LIVE_HEADER : HEADER,
    ...(isLive ? translations.map(({ about }) => about.join('\n')) : []),
    `RoutSequence.gap := ${sequenceGapMs}\nRout.Start([${names.join(', ')}], ${quoted(hotkeyOf(panicKey))}${isLive ? ', true' : ''})`,
    ...translations.map(({ code, liveCode }) => isLive ? liveCode : code),
    RUNTIME
  ].join('\n\n')}\n`
}
