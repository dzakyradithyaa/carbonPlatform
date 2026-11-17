// Production-only regression: the MapLibre worker must be a bundled asset.
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'

const directory = new URL('../dist/assets/', import.meta.url)
const files = await readdir(directory)
const workers = files.filter(name => /^maplibre-gl-worker-[\w-]+\.js$/.test(name))
assert.equal(workers.length, 1, 'MapLibre worker must be emitted by the Vite worker pipeline')
assert.ok((await stat(new URL(workers[0], directory))).size > 1000)
const mapChunks = files.filter(name => /^TreeMap-.*\.js$/.test(name))
assert.equal(mapChunks.length, 1)
assert.ok((await readFile(new URL(mapChunks[0], directory), 'utf8')).includes(workers[0]),
  'TreeMap must reference the emitted worker, not a missing library-relative file')
const worker = await readFile(new URL(workers[0], directory), 'utf8')
assert.doesNotMatch(worker, /from\s*["']\.\/maplibre-gl-shared\.mjs["']/,
  'Worker dependencies must be bundled too')
console.log('Production MapLibre worker and dependency bundle verified.')
