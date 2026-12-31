// Builds routd for the app: `bun scripts/build-routd.ts` for `just up`, which finds it next to its own program,
// and with `--release` for an installer, which takes it from src-tauri/binaries.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const release = process.argv.includes('--release')
const root = join(import.meta.dirname, '../src-tauri')
const exe = process.platform === 'win32' ? '.exe' : ''
const built = join(root, 'target', release ? 'release' : 'debug', `routd${exe}`)

// Windows can't replace a program that is running.
if (existsSync(built)) spawnSync(built, ['quit'], { stdio: 'ignore' })

const { status } = spawnSync('cargo', ['build', '-p', 'routd', ...(release ? ['--release'] : [])], { cwd: root, stdio: 'inherit' })
if (status !== 0) process.exit(status ?? 1)

if (release) {
  const { stdout } = spawnSync('rustc', ['-vV'], { encoding: 'utf8' })
  const target = /^host: (\S+)$/m.exec(stdout)?.[1]
  if (!target) throw new Error('rustc didn\'t say which computer this is')
  mkdirSync(join(root, 'binaries'), { recursive: true })
  // Tauri wants the target in the name, and takes it off again.
  copyFileSync(built, join(root, 'binaries', `routd-${target}${exe}`))
}
