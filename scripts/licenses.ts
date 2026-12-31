// Collects the licenses of everything that is built into the app, for the installer and the release:
// `bun scripts/licenses.ts`. Fails when something doesn't say what its license is.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

interface Part {
  name: string
  license: string
  texts: string[]
}

const root = join(import.meta.dirname, '..')

// `LICENSE`, `COPYING.txt`, `NOTICE`, but not a folder or `license.rs`.
function textsIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter(file => file.isFile() && /^(licen[cs]e|copying|notice|unlicense)([-._ ][\w.-]*)?$/i.test(file.name) && !/\.(rs|js|ts|json|html)$/i.test(file.name))
    .map(file => readFileSync(join(folder, file.name), 'utf8').trim())
}

// For Windows, since that is what gets released.
function crates(): Part[] {
  const { stdout, stderr, status } = spawnSync(
    'cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'],
    { cwd: join(root, 'src-tauri'), encoding: 'utf8', maxBuffer: 1 << 28 }
  )
  if (status !== 0) throw new Error(stderr)
  const { packages, resolve } = JSON.parse(stdout) as {
    packages: { id: string, name: string, version: string, license: string | null, source: string | null, manifest_path: string }[]
    resolve: { nodes: { id: string }[] }
  }
  const used = new Set(resolve.nodes.map(({ id }) => id))
  return packages.filter(({ id, source }) => source && used.has(id)).map(({ name, version, license, manifest_path: manifest }) => {
    const texts = textsIn(dirname(manifest))
    return { name: `${name} ${version}`, license: license ?? (texts.length ? 'See below' : ''), texts }
  })
}

// What package.json needs to run, and everything those need.
function packages(): Part[] {
  const found = new Map<string, Part>()
  function visit(name: string, from: string, isOptional: boolean) {
    let folder = from
    while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
      if (folder === dirname(folder)) {
        if (isOptional) return
        throw new Error(`${name} isn't installed`)
      }
      folder = dirname(folder)
    }
    const path = join(folder, 'node_modules', name)
    if (found.has(path)) return
    const { version, license, licenses, dependencies = {}, optionalDependencies = {} } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
    const texts = textsIn(path)
    const said = typeof license === 'string' ? license : license?.type ?? licenses?.map(({ type }: { type: string }) => type).join(' OR ')
    found.set(path, { name: `${name} ${version}`, license: said ?? (texts.length ? 'See below' : ''), texts })
    for (const other of Object.keys(dependencies)) visit(other, path, other in optionalDependencies)
  }
  for (const name of Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies)) visit(name, root, false)
  return [...found.values()]
}

// Not from a package manager.
const others: Part[] = [
  { name: 'PP-OCRv6_det_tiny and en_PP-OCRv5_rec_mobile, from PaddleOCR and RapidOCR', license: 'Apache-2.0', texts: ['Copyright Baidu and/or the PaddleOCR rights holders. See Apache-2.0.txt.'] },
  { name: 'ONNX Runtime', license: 'MIT', texts: ['Copyright (c) Microsoft Corporation. The parts it is made of are listed at https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt'] },
  { name: 'Public Sans', license: 'OFL-1.1', texts: ['Copyright 2015 The Public Sans Project Authors (https://github.com/uswds/public-sans)'] },
  { name: 'JetBrains Mono', license: 'OFL-1.1', texts: ['Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)'] }
]

const parts = [...others, ...[...crates(), ...packages()].sort((a, b) => a.name.localeCompare(b.name))]
// Its package says nothing, but its repository does: https://github.com/unovue/vaul-vue
for (const part of parts) if (part.name.startsWith('vaul-vue ') && !part.license) part.license = 'MIT'

const unknown = parts.filter(({ license }) => !license)
if (unknown.length) throw new Error(`No license found for ${unknown.map(({ name }) => name).join(', ')}`)

// Many share the same text, which is then only there once.
const byText = new Map<string, string[]>()
for (const { name, texts } of parts) {
  for (const text of texts) byText.set(text, [...byText.get(text) ?? [], name])
}
const line = '-'.repeat(80)
const text = [
  'rout is built with the software below. The app as a whole is distributed under version 3 of the GNU General',
  'Public License, see GPL-3.0.txt.',
  '',
  ...parts.map(({ name, license }) => `${name}: ${license}`),
  ...[...byText].flatMap(([text, names]) => ['', line, [...new Set(names)].join(', '), line, '', text])
].join('\n')

const folder = join(root, 'src-tauri/target/licenses')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, 'THIRD-PARTY.txt'), `${text}\n`)
const kinds = new Map<string, number>()
for (const { license } of parts) kinds.set(license, (kinds.get(license) ?? 0) + 1)
console.log(`${parts.length} parts: ${[...kinds].sort((a, b) => b[1] - a[1]).map(([license, count]) => `${license} ${count}`).join(', ')}`)
