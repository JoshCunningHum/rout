// What scripts/release.ts and scripts/release-build.ts both need.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const root = join(import.meta.dirname, '..')

// Something that the user can read and fix, so it's shown without a stack.
export class Stop extends Error {}

export async function main(run: () => Promise<void>) {
  try {
    await run()
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    console.error(`\n${error.message}`)
    process.exitCode = 1
  }
}

// What a command prints.
export function read(command: string, ...options: string[]): string {
  const { status, stdout, stderr, error } = spawnSync(command, options, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (error) throw new Stop((error as NodeJS.ErrnoException).code === 'ENOENT' ? `${command} isn't installed` : error.message)
  if (status !== 0) throw new Stop(`${command} ${options.join(' ')} failed:\n${stderr.trim()}`)
  return stdout.trim()
}

// PowerShell 7 puts the folders of its modules in PSModulePath. Windows PowerShell can't load those, and finds its own without it.
// Deleting it from process.env isn't enough, since Bun still gives it to what it starts.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'))

// Shows what it prints.
export function run(command: string, ...options: string[]) {
  console.log(`\n> ${command} ${options.join(' ')}`)
  const { status, error } = spawnSync(command, options, { cwd: root, stdio: 'inherit', env })
  if (error || status !== 0) throw new Stop(`${command} ${options.join(' ')} failed${error ? `: ${error.message}` : ''}`)
}

export const packageVersion = () => (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version

export const isVersion = (text: string) => /^\d+\.\d+\.\d+$/.test(text)

export function compareVersions(one: string, two: string): number {
  const [first, second] = [one, two].map(version => version.split('.').map(Number)) as [number[], number[]]
  return first[0]! - second[0]! || first[1]! - second[1]! || first[2]! - second[2]!
}

export function checkNothingChanged() {
  const changed = read('git', 'status', '--porcelain', '--untracked-files=no')
  if (changed) throw new Stop(`Commit or undo these changes first:\n${changed}`)
}

export function checkAccount() {
  const { nameWithOwner, viewerPermission } = JSON.parse(read('gh', 'repo', 'view', '--json', 'nameWithOwner,viewerPermission')) as Record<string, string>
  if (!['ADMIN', 'MAINTAIN', 'WRITE'].includes(viewerPermission!)) {
    throw new Stop(`gh is on an account that can't make releases of ${nameWithOwner}. Switch it with \`gh auth switch\``)
  }
}

export interface Release {
  tagName: string
  isDraft: boolean
}

// With drafts, the newest version first.
export function releases(): Release[] {
  const all = JSON.parse(read('gh', 'release', 'list', '--limit', '100', '--json', 'tagName,isDraft')) as Release[]
  return all
    .filter(({ tagName }) => tagName.startsWith('v') && isVersion(tagName.slice(1)))
    .sort((one, two) => compareVersions(two.tagName.slice(1), one.tagName.slice(1)))
}
