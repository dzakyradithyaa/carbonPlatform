import { test, expect } from '@playwright/test'

const scan = { id: 'fixture', site_id: 'fixture-site', survey_id: 'fixture-survey', name: 'Classified inspection', point_count: 39116261, bounds: [444577, 9120851, 148, 444777, 9121051, 188], attributes: ['red', 'green', 'blue', 'classification'], crs: 'EPSG:32749', coordinate_state: 'referenced', units: 'm', is_demo: false, registration_version: 0, quality_status: 'position declared', vertical_reference: 'unknown' }
const origin = [444677, 9120951, 168]
const legend = [{ code: 2, label: 'Ground', color: [180 / 255, 125 / 255, 73 / 255] }, { code: 5, label: 'High vegetation', color: [21 / 255, 128 / 255, 61 / 255] }]

async function mockWorkspace(page: any) {
  const requests: URL[] = []
  const errors: string[] = []
  page.on('pageerror', (error: Error) => errors.push(error.message))
  await page.route('**/api/**', async (route: any) => {
    const url = new URL(route.request().url()), path = url.pathname
    let body: any = []
    if (path === '/api/bootstrap') body = { user: { id: 'tester', name: 'Tester', role: 'researcher' }, sites: [{ id: scan.site_id, name: 'Real-data fixture', longitude: 110.5, latitude: -7.95, is_demo: false }], surveys: [{ id: scan.survey_id, site_id: scan.site_id, name: 'Undated inspection', acquired_at: '', status: 'draft', revision: 1 }] }
    if (path === '/api/auth/me') body = { role: 'researcher' }
    if (path === '/api/scans') body = [scan]
    if (path === '/api/scans/fixture') body = scan
    if (path === '/api/scans/fixture/points') {
      requests.push(url)
      const b = url.searchParams.get('bounds')?.split(',').map(Number) || scan.bounds
      const filter = url.searchParams.has('classes') ? url.searchParams.get('classes')!.split(',').filter(Boolean).map(Number) : null
      const positions: number[] = [], colors: number[] = [], ids: number[] = [], classifications: number[] = []
      // Stable original IDs and a deliberately sparse overview; filtering/cropping
      // selects the source grid, never renumbers its points.
      for (let i = 0; i < 2601; i++) {
        const xyz = [scan.bounds[0] + (i % 51) * 4, scan.bounds[1] + Math.floor(i / 51) * 4, i % 2 ? 180 : 150]
        const code = i % 2 ? 5 : 2
        if (filter && !filter.includes(code)) continue
        if (xyz.some((v, axis) => v < b[axis] || v > b[axis + 3])) continue
        positions.push(...xyz.map((v, axis) => v - origin[axis])); colors.push(...legend[code === 2 ? 0 : 1].color); ids.push(i); classifications.push(code)
      }
      body = { ...scan, origin, positions, colors, point_indices: ids, classifications, classification_legend: legend, total: scan.point_count, matched_total: ids.length * 100, sample_total: ids.length, next_offset: null, is_decimated: true }
    }
    await route.fulfill({ json: body })
  })
  await page.goto(`/?page=lidar&site=${scan.site_id}&survey=${scan.survey_id}`)
  await expect(page.getByRole('button', { name: 'Select area', exact: true })).toBeEnabled()
  await expect(page.locator('.lidar-status')).toContainText('2,601')
  return { requests, errors }
}

test('zoom requests regional detail, settles without camera reset loops, and restores overview', async ({ page }) => {
  const { requests, errors } = await mockWorkspace(page)
  // In the wide oblique viewport, four steps still cover nearly the full scan.
  // Refine only once the conservative visible footprint is meaningfully smaller.
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect.poll(() => requests.some(url => url.searchParams.has('bounds'))).toBe(true)
  await expect(page.locator('.lidar-region-note')).toContainText('Visible-area detail')
  await expect(page.locator('.lidar-region-note')).not.toContainText('loading points')
  const settled = requests.length
  await page.waitForTimeout(1300) // Verify absence of the camera-reset/refetch feedback loop.
  expect(requests.length).toBe(settled)
  await page.getByRole('button', { name: 'Overview', exact: true }).click()
  await expect(page.locator('.lidar-region-note')).toContainText('Whole-scan overview')
  await expect(page.locator('.lidar-status')).toContainText('2,601')
  expect(requests.at(-1)!.searchParams.has('bounds')).toBe(false)
  expect(errors).toEqual([])
})

test('free-area dragging, cancellation and class filters work without tree inventory', async ({ page }) => {
  const { requests, errors } = await mockWorkspace(page)
  await page.getByRole('button', { name: 'Top', exact: true }).click()
  await page.getByRole('button', { name: 'Select area', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Select area', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Select area', exact: true }).click()
  const box = await page.locator('.lidar-canvas canvas').boundingBox()
  await page.mouse.move(box!.x + box!.width * .4, box!.y + box!.height * .4)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width * .6, box!.y + box!.height * .6, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.lidar-region-note')).toContainText('Selected area')
  await expect.poll(() => requests.at(-1)!.searchParams.has('bounds')).toBe(true)
  const bounds = requests.at(-1)!.searchParams.get('bounds')!.split(',').map(Number)
  expect(bounds[2]).toBe(scan.bounds[2]); expect(bounds[5]).toBe(scan.bounds[5])
  expect(bounds[3] - bounds[0]).toBeLessThan(200)
  await page.locator('.lidar-legend summary').click()
  const panel = await page.locator('.lidar-view').boundingBox()
  const footer = await page.locator('.lidar-footer').boundingBox()
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(panel!.y + panel!.height + 1)
  expect((await page.locator('.lidar-stage').boundingBox())!.height).toBeGreaterThanOrEqual(300)
  await page.getByRole('button', { name: 'Vegetation only', exact: true }).click()
  await expect.poll(() => requests.at(-1)!.searchParams.get('classes')).toBe('3,4,5')
  await page.getByRole('button', { name: 'Hide all', exact: true }).click()
  await expect(page.getByText('No points match this area and class filter.')).toBeVisible()
  expect(requests.at(-1)!.searchParams.has('classes')).toBe(true)
  expect(requests.at(-1)!.searchParams.get('classes')).toBe('')
  await page.getByRole('button', { name: 'All classes', exact: true }).click()
  await expect.poll(() => requests.at(-1)!.searchParams.has('classes')).toBe(false)
  expect(errors).toEqual([])
})

test('adaptive detail can be paused and inspect-view remains keyboard accessible', async ({ page }) => {
  const { requests, errors } = await mockWorkspace(page)
  await page.getByRole('checkbox', { name: 'Adaptive detail' }).uncheck()
  const count = requests.length
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await page.waitForTimeout(700)
  expect(requests.length).toBe(count)
  await page.getByRole('button', { name: 'Inspect view', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.lidar-region-note')).toContainText('Selected area')
  await expect.poll(() => requests.length).toBeGreaterThan(count)
  expect(errors).toEqual([])
})
