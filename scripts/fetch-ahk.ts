// Downloads the AutoHotkey that runs the spaces, and checks it. Only for Windows, where AHK works. It ends up in
// src-tauri/binaries, and scripts/build-routd.ts puts it next to routd.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const VERSION = '2.0.36'
const ZIP_HASH = '1ee596f7ea09bef288de4576148b870ffc4a87927450efb0756e253d73fb545f'
const URL = `https://github.com/AutoHotkey/AutoHotkey/releases/download/v${VERSION}/AutoHotkey_${VERSION}.zip`

if (process.platform !== 'win32') {
  console.log('AutoHotkey only works on Windows, so it isn\'t downloaded')
  process.exit()
}

const folder = join(import.meta.dirname, '../src-tauri/binaries')
const files = [['AutoHotkey64.exe', 'AutoHotkey64.exe'], ['license.txt', 'AutoHotkey-license.txt']] as const
// Which download the files are from.
const marker = join(folder, 'AutoHotkey.hash')

if (existsSync(marker) && readFileSync(marker, 'utf8') === ZIP_HASH && files.every(([, name]) => existsSync(join(folder, name)))) {
  console.log(`AutoHotkey ${VERSION} is there already`)
  process.exit()
}

const response = await fetch(URL)
if (!response.ok) throw new Error(`AutoHotkey: ${response.status} ${response.statusText}`)
const bytes = new Uint8Array(await response.arrayBuffer())
if (createHash('sha256').update(bytes).digest('hex') !== ZIP_HASH) throw new Error('AutoHotkey isn\'t the file that was expected, so it wasn\'t saved')

const unpacked = mkdtempSync(join(tmpdir(), 'rout-ahk-'))
try {
  writeFileSync(join(unpacked, 'ahk.zip'), bytes)
  // The one of Windows can read a zip. Another one could come first in the path.
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  const { status } = spawnSync(tar, ['-xf', 'ahk.zip', ...files.map(([name]) => name)], { cwd: unpacked, stdio: 'inherit' })
  if (status !== 0) throw new Error('AutoHotkey couldn\'t be unpacked')
  mkdirSync(folder, { recursive: true })
  for (const [from, to] of files) copyFileSync(join(unpacked, from), join(folder, to))
  writeFileSync(marker, ZIP_HASH)
} finally {
  rmSync(unpacked, { recursive: true, force: true })
}
console.log(`AutoHotkey ${VERSION} downloaded`)
