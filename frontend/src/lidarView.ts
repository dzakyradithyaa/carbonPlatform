import * as THREE from 'three'

export type ScreenRegion = { left: number; top: number; right: number; bottom: number }

/** Intersect the camera frustum with the scan, in local coordinates for UTM precision.
 * Return an XY inspection prism retaining the scan's full vertical range.
 * Plane intersections handle top, oblique, side and camera-inside-scan views.
 */
export function visibleRegion(camera: THREE.PerspectiveCamera, bounds: number[], origin: number[], screen?: ScreenRegion): number[] | null {
  const view = camera.clone()
  if (screen) {
    if (screen.right - screen.left <= 0 || screen.bottom - screen.top <= 0) return null
    view.setViewOffset(1, 1, screen.left, screen.top, screen.right - screen.left, screen.bottom - screen.top)
  }
  view.updateMatrixWorld(true)
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse))
  const lo = bounds.slice(0, 3).map((v, i) => v - origin[i])
  const hi = bounds.slice(3).map((v, i) => v - origin[i])
  const planes = [...frustum.planes]
  for (let axis = 0; axis < 3; axis++) {
    const direction = new THREE.Vector3().setComponent(axis, 1)
    planes.push(new THREE.Plane(direction, -lo[axis]), new THREE.Plane(direction.clone().negate(), hi[axis]))
  }
  const box = new THREE.Box3()
  for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
    const a = planes[i], b = planes[j], c = planes[k]
    const bc = new THREE.Vector3().crossVectors(b.normal, c.normal)
    const determinant = a.normal.dot(bc)
    if (Math.abs(determinant) < 1e-10) continue
    const point = bc.multiplyScalar(-a.constant)
      .addScaledVector(new THREE.Vector3().crossVectors(c.normal, a.normal), -b.constant)
      .addScaledVector(new THREE.Vector3().crossVectors(a.normal, b.normal), -c.constant).divideScalar(determinant)
    if (planes.every(plane => plane.distanceToPoint(point) >= -1e-6)) box.expandByPoint(point)
  }
  if (box.isEmpty()) return null
  const result = [box.min.x + origin[0], box.min.y + origin[1], bounds[2], box.max.x + origin[0], box.max.y + origin[1], bounds[5]]
  return result[3] - result[0] > 1e-6 && result[4] - result[1] > 1e-6 ? result : null
}

/** Small outward padding and quantization avoid requests for sub-pixel camera jitter. */
export function adaptiveRegion(camera: THREE.PerspectiveCamera, bounds: number[], origin: number[]): number[] | null {
  const visible = visibleRegion(camera, bounds, origin)
  if (!visible) return null
  const result = [...visible]
  for (const axis of [0, 1]) {
    const step = Math.max(.05, (bounds[axis + 3] - bounds[axis]) / 256)
    const padding = (visible[axis + 3] - visible[axis]) * .08
    result[axis] = Math.max(bounds[axis], bounds[axis] + Math.floor((visible[axis] - padding - bounds[axis]) / step) * step)
    result[axis + 3] = Math.min(bounds[axis + 3], bounds[axis] + Math.ceil((visible[axis + 3] + padding - bounds[axis]) / step) * step)
  }
  const fraction = ((result[3] - result[0]) * (result[4] - result[1])) / Math.max(1e-9, (bounds[3] - bounds[0]) * (bounds[4] - bounds[1]))
  return fraction < .8 ? result : null
}

export function normalizedRegion(start: { x: number; y: number }, end: { x: number; y: number }, width: number, height: number): ScreenRegion {
  const x = (v: number) => Math.max(0, Math.min(1, v / width))
  const y = (v: number) => Math.max(0, Math.min(1, v / height))
  return { left: x(Math.min(start.x, end.x)), top: y(Math.min(start.y, end.y)), right: x(Math.max(start.x, end.x)), bottom: y(Math.max(start.y, end.y)) }
}
