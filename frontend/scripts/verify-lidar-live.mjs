// Optional local acceptance check against the imported dataset and retained demo.
// Only reads survey/scan data. Login/logout use the existing public demo account.
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const base = 'http://127.0.0.1:8000'
const realScan = 'scan-crop-utm49s-a3c43f3450f6'
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } })
let csrf
try {
  const login = await context.request.post(`${base}/api/auth/login`, { data: { email: 'demo@primestep.local', password: 'PrimeStep2026!' } })
  assert.equal(login.status(), 200)
  csrf = (await login.json()).csrf_token
  const get = async path => {
    const response = await context.request.get(`${base}/api${path}`, { timeout: 120000 })
    assert.equal(response.status(), 200, `${path}: ${response.status()}`)
    return response.json()
  }
  const record = await get(`/scans/${realScan}`)
  assert.equal(record.point_count, 39116261)
  assert.equal(record.is_demo, false)
  assert.equal(record.acquired_at, '')
  const b = record.bounds, x = (b[0] + b[3]) / 2, y = (b[1] + b[4]) / 2
  const crop = [x - 5, y - 5, b[2], x + 5, y + 5, b[5]].join(',')
  const overview = await get(`/scans/${realScan}/points?limit=1000&budget=1000&color_by=classification`)
  const region = await get(`/scans/${realScan}/points?limit=1000&budget=1000&color_by=classification&classes=2&bounds=${crop}`)
  assert.ok(region.matched_total > 0 && region.matched_total < overview.matched_total)
  assert.ok(region.classifications.every(value => value === 2))
  const groundIndex = overview.classifications.indexOf(2)
  assert.ok(groundIndex >= 0)
  assert.deepEqual(overview.colors.slice(groundIndex * 3, groundIndex * 3 + 3), region.colors.slice(0, 3))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`${base}/?page=lidar&site=${record.site_id}&survey=${record.survey_id}`)
  await page.getByRole('button', { name: 'Select area', exact: true }).waitFor({ timeout: 60000 })
  await page.getByRole('combobox', { name: 'Point budget' }).selectOption('20000')
  await page.getByRole('combobox', { name: 'Point color' }).selectOption('classification')
  await page.waitForFunction(() => document.querySelector('.lidar-status')?.textContent.includes('20,000') && !document.querySelector('.lidar-region-note')?.textContent.includes('loading points'), undefined, { timeout: 120000 })
  await page.getByRole('button', { name: 'Top', exact: true }).click()
  const refinement = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname.endsWith(`/${realScan}/points`) && url.searchParams.has('bounds') && response.status() === 200
  }, { timeout: 120000 })
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const refined = await (await refinement).json()
  assert.ok(refined.matched_total < record.point_count)
  await page.waitForFunction(() => document.querySelector('.lidar-region-note')?.textContent.includes('Visible-area detail') && !document.querySelector('.lidar-region-note')?.textContent.includes('loading points'), undefined, { timeout: 120000 })
  await page.locator('.lidar-legend summary').click()
  // Opening the legend can resize the canvas and trigger its 400 ms detail debounce.
  await page.waitForTimeout(700)
  await page.waitForFunction(() => !document.querySelector('.lidar-region-note')?.textContent.includes('loading points') && !document.querySelector('.lidar-status')?.textContent.includes('refining'), undefined, { timeout: 120000 })
  const panel = await page.locator('.lidar-view').boundingBox()
  const footer = await page.locator('.lidar-footer').boundingBox()
  assert.ok(footer.y + footer.height <= panel.y + panel.height + 1)
  await page.screenshot({ path: fileURLToPath(new URL('../../../outputs/lidar-overview/app-lidar-improvements.png', import.meta.url)), fullPage: true })
  const realStatus = await page.locator('.lidar-status').textContent()
  const demo = await get('/scans?site_id=demo-site')
  assert.equal(demo.length, 2)
  assert.ok(demo.every(scan => scan.is_demo && scan.point_count === 56320))
  await page.goto(`${base}/?page=lidar&site=demo-site&survey=survey-october-2026`)
  await page.getByText('SYNTHETIC DEMONSTRATION', { exact: true }).waitFor({ timeout: 60000 })
  await page.waitForFunction(() => document.querySelector('.lidar-status')?.textContent.includes('56,320') && !document.querySelector('.lidar-region-note')?.textContent.includes('loading points'), undefined, { timeout: 120000 })
  await page.screenshot({ path: fileURLToPath(new URL('../../../outputs/lidar-overview/app-original-demo.png', import.meta.url)), fullPage: true })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ realScan: record.id, realPoints: record.point_count, realStatus, groundColorStable: true, groundRegionPoints: region.matched_total, demoScans: demo.map(scan => ({ id: scan.id, points: scan.point_count })), browserErrors: errors }, null, 2))
} finally {
  if (csrf) await context.request.post(`${base}/api/auth/logout`, { headers: { 'X-CSRF-Token': csrf } }).catch(() => {})
  await context.close()
  await browser.close()
}
