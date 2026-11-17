import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

// Bundle the real tally forms with React and exercise manual entry against a
// stubbed API, as the survey-date test does for its modal.
const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
const NativeMessageChannel = globalThis.MessageChannel
const channels = []
globalThis.MessageChannel = class extends NativeMessageChannel {
  constructor() { super(); channels.push(this) }
}
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const bundle = await build({
  stdin: { contents: "export {TreeRowForm,SampleForm} from './src/components/FieldworkPage.tsx'; export * as helpers from './src/fieldwork.ts'; export {act,createElement} from 'react'; export {createRoot} from 'react-dom/client';", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'tsx' },
  bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"test"' },
})
const { TreeRowForm, SampleForm, helpers, act, createElement, createRoot } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`)
const design = helpers.DEFAULT_DESIGN
const plot = { id: 'plot', survey_id: 'survey', code: 'T1', longitude: 111.8, latitude: -2.84, bearing_deg: 90, large_plot_enabled: false, design, soil_type: 'peat', summary: {} }

async function mount(Component, props) {
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(createElement(Component, props)))
  return async () => { await act(async () => root.unmount()) }
}
function field(label) {
  const node = [...document.querySelectorAll('label.field, .field')].find(item => item.querySelector('span')?.textContent === label)
  return node.querySelector('input,select,textarea')
}
async function type(element, value) {
  const prototype = element.tagName === 'SELECT' ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
  await act(async () => element.dispatchEvent(new dom.window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })))
}
async function submit() {
  await act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
}
function stubFetch(response) {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => { calls.push({ url, method: options.method, body: JSON.parse(options.body) }); return { ok: true, status: 201, json: async () => response } }
  return { calls, restore: () => { globalThis.fetch = original } }
}

test('protocol helpers mirror the nested plot rules', () => {
  assert.equal(helpers.dbhFromCircumference(94.25), 30)
  assert.equal(helpers.resolveDbh(null, 94.25).dbh, 30)
  assert.match(helpers.resolveDbh(25, 100).error, /tidak sesuai/)
  assert.equal(helpers.protocolIssue(design, false, 5, 5, 24), '')
  assert.match(helpers.protocolIssue(design, false, 5, 5, 15), /DBH ≥ 20/)
  assert.match(helpers.protocolIssue(design, false, 30, 5, 40), /Aktifkan plot 20 × 50/)
  assert.match(helpers.protocolIssue(design, true, 30, 5, 25), /DBH ≥ 30/)
  assert.equal(helpers.protocolIssue(design, true, 30, 5, 31), '')
  assert.match(helpers.protocolIssue(design, false, 5, 21, 25), /lebar plot/)
  assert.match(helpers.protocolIssue(design, false, 5, 5, null), /alasan/)
  assert.equal(helpers.protocolIssue(design, false, 5, 5, null, 'Batang patah'), '')
  assert.equal(helpers.socStock(0.12, 0, 30, 52.5), 189)
  assert.equal(helpers.socStock(0.12, 30, 0, 52.5), null)
  assert.match(helpers.textureIssue(50, 30, 30), /110/)
  assert.equal(helpers.toNumber('24,5'), 24.5)
  assert.equal(helpers.toNumber(''), null)
})

test('manual AGB entry sends circumference, warns before submission, and clears for the next tree', async () => {
  const cleanup = await mount(TreeRowForm, { plot, speciesOptions: ['Shorea sp.'], onSaved() {} })
  const api = stubFetch({ id: 'row', row_no: 1, tree: { tag: 'T1-001' } })
  try {
    await type(field('Nama jenis'), 'Shorea sp.')
    await type(document.querySelector('select[aria-label="Jenis ukuran diameter"]'), 'k')
    await type(document.querySelector('input[aria-label="Keliling (cm)"]'), '50')
    await type(field('x (m)'), '4')
    await type(field('y (m)'), '6')
    assert.match(document.querySelector('.warning-note').textContent, /DBH ≥ 20/)
    await type(document.querySelector('input[aria-label="Keliling (cm)"]'), '94.25')
    assert.equal(document.querySelector('.warning-note'), null)
    assert.match(document.querySelector('.tally-form').textContent, /K\/π = 30/)
    await type(field('Tinggi (m)'), '18.5')
    await submit()
    assert.equal(api.calls.length, 1)
    assert.equal(api.calls[0].url, '/api/fieldwork/plots/plot/trees')
    assert.deepEqual(api.calls[0].body, { species: 'Shorea sp.', x_m: 4, y_m: 6, dbh_cm: null, circumference_cm: 94.25, height_m: 18.5, height_method: 'range_finder', condition: 'alive', missing_reason: '', notes: '' })
    assert.equal(field('Nama jenis').value, '')
    assert.equal(field('x (m)').value, '')
  } finally { api.restore(); await cleanup() }
})

test('a tally correction requires a reason and patches with the row revision', async () => {
  const row = { id: 'row', row_no: 1, x_m: 4, y_m: 6, circumference_cm: null, height_method: 'clinometer', revision: 3, created_tree: true, tree: { id: 'tree', tag: 'T1-001', species: 'Belum teridentifikasi' }, observation: { dbh_cm: 24, height_m: 12, condition: 'alive', missing_reason: '', notes: '' } }
  const cleanup = await mount(TreeRowForm, { plot, existing: row, onSaved() {}, onCancel() {} })
  const api = stubFetch({})
  try {
    assert.equal(field('Nama jenis').value, '')
    assert.equal(document.querySelector('input[aria-label="DBH (cm)"]').value, '24')
    assert.equal(field('Alasan koreksi').required, true)
    await type(document.querySelector('input[aria-label="DBH (cm)"]'), '25.5')
    await submit()
    assert.equal(api.calls[0].url, '/api/fieldwork/plot-trees/row')
    assert.equal(api.calls[0].method, 'PATCH')
    assert.equal(api.calls[0].body.revision, 3)
    assert.equal(api.calls[0].body.dbh_cm, 25.5)
    assert.equal(api.calls[0].body.tag, 'T1-001')
    assert.equal(api.calls[0].body.height_method, 'clinometer')
  } finally { api.restore(); await cleanup() }
})

test('manual SOC entry defaults to the plot soil type and previews the stock', async () => {
  const cleanup = await mount(SampleForm, { plot, onSaved() {} })
  const api = stubFetch({ sample_code: 'T1-S01' })
  try {
    assert.equal(field('Jenis tanah').value, 'peat')
    await type(field('Kedalaman atas (cm)'), '0')
    await type(field('Kedalaman bawah (cm)'), '30')
    await type(field('Nilai BD (g/cm³)'), '0.12')
    await type(field('Nilai OC / C-organik (%)'), '52.5')
    assert.match(document.querySelector('.tally-info').textContent, /189/)
    await type(field('Pasir (%)'), '50')
    await type(field('Debu (%)'), '30')
    await type(field('Liat (%)'), '30')
    assert.match(document.querySelector('.warning-note').textContent, /100%/)
    await type(field('Liat (%)'), '20')
    await submit()
    assert.equal(api.calls[0].url, '/api/fieldwork/plots/plot/soil-samples')
    assert.equal(api.calls[0].body.soil_type, 'peat')
    assert.equal(api.calls[0].body.bulk_density_g_cm3, 0.12)
    assert.equal(api.calls[0].body.clay_pct, 20)
    assert.equal('sample_code' in api.calls[0].body, false)
  } finally { api.restore(); await cleanup() }
})

test.after(() => {
  for (const channel of channels) { channel.port1.close(); channel.port2.close() }
  globalThis.MessageChannel = NativeMessageChannel
  dom.window.close()
})
