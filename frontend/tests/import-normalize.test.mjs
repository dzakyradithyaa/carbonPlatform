import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'

// Bundle the real spreadsheet normalizer used by the import modal.
const bundle = await build({
  stdin: { contents: "export {normalizeSpreadsheetFile} from './src/components/DataImportModal.tsx'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'tsx' },
  bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'error',
})
const { normalizeSpreadsheetFile } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))
const site = { longitude: 110.5, latitude: -7.95 }

test('LiDAR tree inventory keeps only columns the backend accepts', async () => {
  const csv = '﻿tree_id,x,y,pos_x,pos_y,z_hag,crown_area_m2,dbh_cm,dbh_method,tile_id,agb_kg,sample_id_grid\n' +
    '1,444176.32,9120908.36,444177.05,9120912.80,19.531003,18.72,15.702278,direct_circle,0_0,115.9,\n' +
    '2,444178.72,9120902.31,444181.00,9120902.58,19.624004,14.11,45.808062,taper_extrap,0_0,1073.0,K1E\n'
  const { table, notes } = await normalizeSpreadsheetFile(new File([csv], 'pohon.csv'), site)
  assert.deepEqual(table.headers, ['tag', 'longitude', 'latitude', 'height_m', 'dbh_cm', 'agb_kg', 'plot', 'location_source', 'measurement_method'])
  const [first, second] = table.records
  assert.equal(first.tag, '1')
  assert.equal(first.height_m, '19.53')
  assert.equal(first.dbh_cm, '15.7')
  assert.equal(first.measurement_method, 'lidar_direct_circle')
  assert.equal(first.location_source, 'lidar')
  // Position uses the stem base (pos_x/pos_y), converted from UTM 49S.
  assert.ok(Math.abs(Number(first.longitude) - 110.4935007) < 1e-6)
  assert.ok(Math.abs(Number(first.latitude) - -7.9525579) < 1e-6)
  assert.equal(second.tag, 'K1E-2')
  assert.equal(second.plot, 'K1E')
  assert.ok(notes.some((n) => n.startsWith('4 kolom lain diabaikan')))
})

test('ordinary field sheets keep x/y as coordinates', async () => {
  const csv = 'tag,x,y,dbh_cm\nA,110.285,-7.885,20\n'
  const { table } = await normalizeSpreadsheetFile(new File([csv], 'lapangan.csv'), site)
  assert.deepEqual(table.headers, ['tag', 'longitude', 'latitude', 'dbh_cm'])
  assert.equal(table.records[0].longitude, '110.285')
})
