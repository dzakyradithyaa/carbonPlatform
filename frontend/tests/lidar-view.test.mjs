import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { adaptiveRegion, normalizedRegion, visibleRegion } from '../src/lidarView.ts'

const bounds = [444577, 9120851, 148, 444737, 9121052, 186]
const origin = [444657, 9120951.5, 167]
function cameraAt(x, y, z, target = new THREE.Vector3()) {
  const camera = new THREE.PerspectiveCamera(50, 1.5, .03, 10000)
  camera.up.set(0, 0, 1)
  camera.position.set(x, y, z)
  camera.lookAt(target)
  camera.updateMatrixWorld(true)
  return camera
}
test('overview uses full sample; zoom fetches a smaller, denser prism', () => {
  assert.equal(adaptiveRegion(cameraAt(.001, -.001, 500), bounds, origin), null)
  const crop = adaptiveRegion(cameraAt(.001, -.001, 40), bounds, origin)
  assert.ok(crop)
  // A near-vertical camera may be rolled; the conservative XY box contains the
  // rotated footprint. It must still refine substantially, not clip visible edges.
  assert.ok((crop[3] - crop[0]) * (crop[4] - crop[1]) < .5 * 160 * 201)
  assert.equal(crop[2], bounds[2]); assert.equal(crop[5], bounds[5])
  assert.ok(crop.every(Number.isFinite))
})
test('free selection needs no tree and retains absolute source coordinates and full Z', () => {
  const camera = cameraAt(.001, -.001, 200)
  const crop = visibleRegion(camera, bounds, origin, { left: .4, right: .6, top: .4, bottom: .6 })
  assert.ok(crop[0] > bounds[0] && crop[3] < bounds[3])
  assert.ok(crop[1] > bounds[1] && crop[4] < bounds[4])
  assert.ok(crop[0] < origin[0] && crop[3] > origin[0])
  assert.equal(crop[2], 148); assert.equal(crop[5], 186)
})
test('pan updates ROI, while small camera jitter stays in the padded cell', () => {
  const first = adaptiveRegion(cameraAt(.001, -.001, 40), bounds, origin)
  const moved = adaptiveRegion(cameraAt(30, -.001, 40, new THREE.Vector3(30, 0, 0)), bounds, origin)
  assert.ok(moved[0] > first[0])
  const jitter = adaptiveRegion(cameraAt(.00101, -.001, 40, new THREE.Vector3(.00001, 0, 0)), bounds, origin)
  assert.deepEqual(jitter, first)
})
test('oblique, side and camera-inside views produce bounded valid regions', () => {
  for (const camera of [cameraAt(40, -50, 35), cameraAt(0, -40, 0), cameraAt(0, 0, 5)]) {
    const crop = visibleRegion(camera, bounds, origin)
    assert.ok(crop)
    for (let i = 0; i < 3; i++) {
      assert.ok(crop[i] >= bounds[i] - 1e-5)
      assert.ok(crop[i + 3] <= bounds[i + 3] + 1e-5)
    }
  }
})
test('empty/off-scan selections return no region; reversed drags are clamped', () => {
  const camera = cameraAt(0, 0, 500, new THREE.Vector3(10000, 10000, 500))
  assert.equal(visibleRegion(camera, bounds, origin), null)
  assert.equal(visibleRegion(cameraAt(0, 0, 100), bounds, origin, { left: .5, right: .5, top: .1, bottom: .8 }), null)
  assert.deepEqual(normalizedRegion({ x: 90, y: 80 }, { x: -10, y: 20 }, 100, 100), { left: 0, right: .9, top: .2, bottom: .8 })
})
