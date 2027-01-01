// `just release-build`: builds the newest release on Windows, uploads the files and publishes it. With `--try`, it only builds
// what is checked out. See docs/design/releasing.md.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Stop, checkAccount, checkNothingChanged, main, packageVersion, read, releases, root, run } from './release-tools'

// The one that runs this, since `bun` in the path can be a .cmd.
const bun = process.execPath
const SUMS = 'SHA256SUMS.txt'
const target = join(root, 'src-tauri/target')
const output = join(target, 'release-files')

// At the same time. Each one prints when it's done, so they don't get mixed up.
async function runTogether(...all: string[][]) {
  console.log(`\n> ${all.map(options => options.join(' ')).join('  |  ')}`)
  const failed = await Promise.all(all.map(options => new Promise<string>((resolve) => {
    const child = spawn(bun, options, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    const parts: Buffer[] = []
    child.stdout.on('data', (part: Buffer) => parts.push(part))
    child.stderr.on('data', (part: Buffer) => parts.push(part))
    child.on('error', error => resolve(`${options.join(' ')}: ${error.message}`))
    child.on('close', (status) => {
      console.log(`\n${status === 0 ? 'OK' : 'FAILED'}  ${options.join(' ')}\n${Buffer.concat(parts).toString().trim()}`)
      resolve(status === 0 ? '' : options.join(' '))
    })
  })))
  const names = failed.filter(Boolean)
  if (names.length) throw new Stop(`Failed: ${names.join(', ')}`)
}

async function build() {
  const manifest = 'src-tauri/Cargo.toml'
  run(bun, 'install', '--frozen-lockfile')
  run(bun, 'scripts/fetch-models.ts')
  run(bun, 'scripts/fetch-ahk.ts')
  await runTogether(['run', 'lint'], ['run', 'typecheck'], ['x', 'vitest', 'run'])
  // The Rust code reads the finished page while it's compiled.
  run(bun, 'run', 'generate')
  run('cargo', 'test', '--workspace', '--locked', '--manifest-path', manifest)
  run(bun, 'x', 'vite-node', '--config', 'vitest.config.ts', 'scripts/build-selftest.ts')
  run(bun, 'scripts/licenses.ts')
  run(bun, 'scripts/build-routd.ts', '--release')
  run(bun, 'run', 'tauri', 'build', '--config', 'src-tauri/tauri.bundle.conf.json', '--config', 'src-tauri/tauri.bundle.windows.conf.json', '--bundles', 'nsis')
  // From PowerShell 7, this has the folders of its modules. Windows PowerShell can't load those, and finds its own without it.
  for (const name of Object.keys(process.env)) if (name.toLowerCase() === 'psmodulepath') Reflect.deleteProperty(process.env, name)
  run('powershell.exe', '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', 'scripts/check-dlls.ps1')
}

// The names of the files, and the one with their hashes as the last.
async function collect(version: string): Promise<string[]> {
  rmSync(output, { recursive: true, force: true })
  const licenses = join(target, 'release-licenses')
  rmSync(licenses, { recursive: true, force: true })
  for (const folder of [output, licenses]) mkdirSync(folder, { recursive: true })

  // Older ones are in the same folder.
  const setup = `rout_${version}_x64-setup.exe`
  const built = join(target, 'release/bundle/nsis', setup)
  if (!existsSync(built)) throw new Stop(`${built} is missing`)
  copyFileSync(built, join(output, setup))
  copyFileSync(join(target, 'selftest/rout-selftest.ahk'), join(output, 'rout-selftest.ahk'))

  copyFileSync(join(root, 'LICENSE'), join(licenses, 'LICENSE'))
  for (const name of readdirSync(join(root, 'licenses'))) copyFileSync(join(root, 'licenses', name), join(licenses, name))
  copyFileSync(join(target, 'licenses/THIRD-PARTY.txt'), join(licenses, 'THIRD-PARTY.txt'))
  copyFileSync(join(root, 'src-tauri/binaries/AutoHotkey-license.txt'), join(licenses, 'AutoHotkey.txt'))
  // The one of Windows can write a zip. Another one could come first in the path.
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  run(tar, '-a', '-cf', join(output, 'licenses.zip'), '-C', licenses, ...readdirSync(licenses))

  // The GPL asks for the source of AutoHotkey next to the program.
  const ahk = /^const VERSION = '([\d.]+)'$/m.exec(readFileSync(join(root, 'scripts/fetch-ahk.ts'), 'utf8'))?.[1]
  if (!ahk) throw new Stop('scripts/fetch-ahk.ts doesn\'t say which AutoHotkey it is')
  const response = await fetch(`https://github.com/AutoHotkey/AutoHotkey/archive/refs/tags/v${ahk}.tar.gz`)
  if (!response.ok) throw new Stop(`The source of AutoHotkey: ${response.status} ${response.statusText}`)
  writeFileSync(join(output, `AutoHotkey-${ahk}-source.tar.gz`), new Uint8Array(await response.arrayBuffer()))

  const names = readdirSync(output)
  const sums = names.map(name => `${createHash('sha256').update(readFileSync(join(output, name))).digest('hex')}  ${name}\n`).join('')
  writeFileSync(join(output, SUMS), sums)
  console.log(`\n${sums}`)
  return [...names, SUMS]
}

// Goes back to where it was, whatever happens.
async function at(tag: string, work: () => Promise<void>) {
  if (read('git', 'rev-parse', 'HEAD') === read('git', 'rev-parse', `${tag}^{commit}`)) return work()
  const before = read('git', 'branch', '--show-current')
  const commit = read('git', 'rev-parse', 'HEAD')
  run('git', 'switch', '--detach', tag)
  try {
    await work()
  } finally {
    run('git', 'switch', ...(before ? [before] : ['--detach', commit]))
    if (read('git', 'diff', '--name-only', tag, 'HEAD', '--', 'bun.lock')) run(bun, 'install', '--frozen-lockfile')
  }
}

await main(async () => {
  if (process.platform !== 'win32') throw new Stop('The release is built on Windows')
  // Ctrl+C ends the command that runs, and then this goes back to the branch.
  process.on('SIGINT', () => {})

  const options = process.argv.slice(2)
  if (options.some(option => option !== '--try')) throw new Stop('Only --try can be added')
  if (options.length) {
    await build()
    await collect(packageVersion())
    console.log(`Nothing was uploaded. The files are in ${output}`)
    return
  }

  checkAccount()
  const release = releases()[0]
  if (!release) throw new Stop('There is no release yet. Make one with `just release`')
  const { tagName: tag, isDraft } = release
  const files = read('gh', 'release', 'view', tag, '--json', 'assets', '--jq', '.assets[].name').split('\n')
  // Uploaded last, so without it the others aren't complete.
  if (files.includes(SUMS)) {
    console.log(`Nothing to build: ${tag} has its files already.${isDraft ? ` It's still a draft. \`gh release edit ${tag} --draft=false\` publishes it.` : ''}`)
    return
  }

  checkNothingChanged()
  run('git', 'fetch', '--tags', 'origin')
  console.log(`\nBuilding ${tag}`)
  await at(tag, async () => {
    if (`v${packageVersion()}` !== tag) throw new Stop(`The tag is ${tag}, but package.json has ${packageVersion()}`)
    await build()
    const names = await collect(packageVersion())
    const paths = names.map(name => join(output, name))
    run('gh', 'release', 'upload', tag, ...paths.slice(0, -1), '--clobber')
    run('gh', 'release', 'upload', tag, paths.at(-1)!, '--clobber')
    if (isDraft) run('gh', 'release', 'edit', tag, '--draft=false')
  })
  console.log(`\n${tag} is published.`)
})
