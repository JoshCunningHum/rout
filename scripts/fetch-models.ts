// Downloads the text models that get built into routd, and checks them. Skips the ones that are already there.
// The addresses and hashes are from the rapidocr 3.10.1 package.
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const FOLDER = join(import.meta.dirname, '../src-tauri/crates/routd/models')
const SOURCE = 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx'
const MODELS = [
  { path: 'PP-OCRv6/det', name: 'PP-OCRv6_det_tiny.onnx', hash: 'f42c0fbd294d95eac1a550e131b277dac97462c8025fa4b6c3cec1b7894bd3d5' },
  { path: 'PP-OCRv5/rec', name: 'en_PP-OCRv5_rec_mobile.onnx', hash: 'c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8' }
]

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

for (const { path, name, hash } of MODELS) {
  const file = join(FOLDER, name)
  if (existsSync(file) && hashOf(await readFile(file)) === hash) {
    console.log(`${name} is there already`)
    continue
  }
  const response = await fetch(`${SOURCE}/${path}/${name}`)
  if (!response.ok) throw new Error(`${name}: ${response.status} ${response.statusText}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (hashOf(bytes) !== hash) throw new Error(`${name} isn't the file that was expected, so it wasn't saved`)
  await writeFile(file, bytes)
  console.log(`${name} downloaded`)
}
