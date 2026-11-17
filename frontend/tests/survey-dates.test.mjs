import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

// Bundle the real component in memory, including its React runtime. No source
// rewrites or app server are needed to exercise the date form and API payload.
const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
const NativeMessageChannel = globalThis.MessageChannel
const channels = []
// React's browser build uses message ports for async act(). Node keeps those
// ports alive, so track and close them when this isolated test file finishes.
globalThis.MessageChannel = class extends NativeMessageChannel {
  constructor() { super(); channels.push(this) }
}
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const bundle = await build({
  stdin: { contents: "export {SurveyModal} from './src/components/DataPage.tsx'; export {act,createElement} from 'react'; export {createRoot} from 'react-dom/client';", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'tsx' },
  bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"test"' },
})
const { SurveyModal, act, createElement, createRoot } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const site = { id: 'site', name: 'Test site' }
const survey = { id: 'survey', name: 'Imported inspection', acquired_at: '', notes: '', status: 'draft', revision: 1 }

async function mount(existing) {
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(createElement(SurveyModal, { site, existing, canReview: true, onClose() {}, onSaved() {} })))
  return async () => { await act(async () => root.unmount()) }
}

test('editing an undated survey does not prefill today and submits an explicit unknown date', async () => {
  const cleanup = await mount(survey)
  const oldFetch = globalThis.fetch
  let payload
  globalThis.fetch = async (_url, options) => { payload = JSON.parse(options.body); return { ok: true, status: 200, json: async () => ({}) } }
  try {
    const date = document.querySelector('input[type="date"]')
    assert.equal(date.value, '')
    assert.equal(date.disabled, true)
    assert.equal(document.querySelector('input[type="checkbox"]').checked, true)
    assert.equal(document.querySelector('option[value="approved"]').disabled, true)
    await act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
    assert.equal(payload.acquired_at, null)
    assert.equal(payload.status, 'draft')
  } finally { globalThis.fetch = oldFetch; await cleanup() }
})

test('known dates are preserved; withdrawing a date from an approved survey requires draft status', async () => {
  const cleanup = await mount({ ...survey, acquired_at: '2026-09-15', status: 'approved' })
  try {
    assert.equal(document.querySelector('input[type="date"]').value, '2026-09-15')
    await act(async () => document.querySelector('input[type="checkbox"]').click())
    assert.equal(document.querySelector('.modal-actions .primary').disabled, true)
    assert.match(document.querySelector('[role="alert"]').textContent, /draf/)
    const status = document.querySelector('select')
    await act(async () => { status.value = 'draft'; status.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
    assert.equal(document.querySelector('.modal-actions .primary').disabled, false)
  } finally { await cleanup() }
})

test('a new survey requires an explicit acquisition date or unknown-date choice', async () => {
  const cleanup = await mount(undefined)
  try {
    const date = document.querySelector('input[type="date"]')
    assert.equal(date.value, '')
    assert.equal(date.required, true)
    assert.equal(document.querySelector('input[type="checkbox"]').checked, false)
    await act(async () => document.querySelector('input[type="checkbox"]').click())
    assert.equal(date.disabled, true)
    assert.equal(date.required, false)
  } finally { await cleanup() }
})

test.after(() => {
  for (const channel of channels) { channel.port1.close(); channel.port2.close() }
  globalThis.MessageChannel = NativeMessageChannel
  dom.window.close()
})
