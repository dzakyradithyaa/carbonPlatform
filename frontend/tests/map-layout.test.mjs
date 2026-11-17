import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const appCss = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const libraryCss = readFileSync(fileURLToPath(import.meta.resolve('maplibre-gl/dist/maplibre-gl.css')), 'utf8')

// Exercise the actual conflicting layout rules. Leave unrelated fonts, SVG
// data URLs and animations out of this DOM-only cascade regression.
function containerRules(css) {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => selector.split(',').some(part => /(?:^|[ >])\.map-canvas$/.test(part.trim()) || part.trim() === '.maplibregl-map'))
    .map(([, selector, declarations]) => `${selector}{${declarations}}`).join('\n')
}

for (const libraryLoadsLast of [true, false]) {
  test(`map keeps a full-size drawing surface when library CSS loads ${libraryLoadsLast ? 'last' : 'first'}`, () => {
    // MapLibre adds its class during initialization. Its canvas and controls are
    // absolutely positioned, so a relative container without height collapses.
    const dom = new JSDOM('<div class="map-view-area"><div class="map-wrap"><div class="map-canvas maplibregl-map"><canvas class="maplibregl-canvas"></canvas></div></div></div>')
    try {
      const { document } = dom.window
      for (const css of libraryLoadsLast ? [appCss, libraryCss] : [libraryCss, appCss]) {
        const style = document.createElement('style')
        style.textContent = containerRules(css)
        document.head.append(style)
      }
      const style = dom.window.getComputedStyle(document.querySelector('.map-canvas'))
      assert.equal(style.position, 'absolute', 'The lazy-loaded library must not collapse the map container into normal flow')
      assert.equal(style.width, '100%', 'The surface must fill the map pane')
      assert.equal(style.height, '100%', 'Absolutely positioned map children must have a sized parent')
    } finally {
      dom.window.close()
    }
  })
}
