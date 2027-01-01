// Builds routd for the app: `bun scripts/build-routd.ts` for `just up`, which finds it next to its own program,
// and with `--release` for an installer, which takes it from src-tauri/binaries.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const release = process.argv.includes('--release')
const root = join(import.meta.dirname, '../src-tauri')
const exe = process.platform === 'win32' ? '.exe' : ''
const built = join(root, 'target', release ? 'release' : 'debug', `routd${exe}`)

// Windows can't replace a program that is running. The one for an installer isn't run from there, and there is only one
// `routd` for each user, so quitting it would stop the spaces of the installed rout.
if (!release && existsSync(built)) spawnSync(built, ['quit'], { stdio: 'ignore' })

const { status } = spawnSync('cargo', ['build', '-p', 'routd', ...(release ? ['--release'] : [])], { cwd: root, stdio: 'inherit' })
if (status !== 0) process.exit(status ?? 1)

// The AHK that routd runs the spaces with, from scripts/fetch-ahk.ts.
const ahk = join(root, 'binaries/AutoHotkey64.exe')
if (process.platform === 'win32') {
  if (!existsSync(ahk)) throw new Error('AutoHotkey is missing. Run `bun scripts/fetch-ahk.ts` first')
  copyFileSync(ahk, join(root, 'target', release ? 'release' : 'debug', 'AutoHotkey64.exe'))
}

if (release) {
  const { stdout } = spawnSync('rustc', ['-vV'], { encoding: 'utf8' })
  const target = /^host: (\S+)$/m.exec(stdout)?.[1]
  if (!target) throw new Error('rustc didn\'t say which computer this is')
  mkdirSync(join(root, 'binaries'), { recursive: true })
  // Tauri wants the target in the name, and takes it off again.
  copyFileSync(built, join(root, 'binaries', `routd-${target}${exe}`))
}
