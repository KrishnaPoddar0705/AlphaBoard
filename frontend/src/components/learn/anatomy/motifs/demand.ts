/** End-demand stations: a construction site, a town, a hospital, a car dealership. */
import type { B } from './build'
import { lattice, truck, wheels, windowsFront, windowsSide } from './parts'

export function construction(b: B) {
  // A frame going up: floor slabs on columns, the top floor still open.
  for (let f = 0; f < 4; f++) {
    const z = f * 8
    b.box(`floor-${f}`, 6, 8, z, 30, 22, 1.2, { tone: f === 3 ? 'hi' : 'mid', lit: f === 3 })
    if (f < 3) for (const [cx, cy] of [[7.5, 9.5], [34.5, 9.5], [7.5, 28.5], [34.5, 28.5], [21, 28.5]]) b.cyl(`col-${f}-${cx}-${cy}`, cx, cy, 0.8, z + 1.2, 6.8, { tone: 'lo' })
  }
  for (let x = 8; x <= 34; x += 3.25) b.line(`rebar-${x}`, [[x, 28.5, 25.2], [x, 28.5, 29]], 'faint')
  // Tower crane: mast, jib, counter-jib with its weight, trolley, hook and load.
  lattice(b, 'mast', 46, 14, 4, 4, 46)
  b.line('jib', [[22, 14, 46], [66, 14, 46]], 'mid')
  b.line('jib-tie', [[46, 14, 52], [24, 14, 46]], 'lo'); b.line('jib-tie-b', [[46, 14, 52], [64, 14, 46]], 'lo')
  b.box('cab', 44, 16, 42, 4, 3, 3, { tone: 'hi' })
  b.box('counterweight', 60, 12, 42, 6, 4, 4, { tone: 'lo' })
  b.box('trolley', 27, 13, 44.6, 3, 2, 1.4, { tone: 'hi' })
  b.line('hook', [[28.5, 14, 44.6], [28.5, 14, 30]], 'faint')
  b.box('load', 25, 12, 27, 8, 4, 3, { lit: true })
  // A mixer truck and stacked materials at the gate.
  b.box('mixer-chassis', 8, 50, 2.4, 24, 8, 1.4, { tone: 'lo' })
  b.box('mixer-cab', 26, 50, 3.8, 6, 8, 7, { r: 1.2 })
  b.cone('mixer-drum', 16, 54, 4.6, 2, 3.8, 9, { tone: 'hi' })
  wheels(b, 'mixer-w1', 12, 50, 58, 2.4); wheels(b, 'mixer-w2', 28, 50, 58, 2.4)
  for (let i = 0; i < 3; i++) b.drum(`pipes-${i}`, [48, 38 + i * 2.6, 1.3 + (i === 1 ? 2.2 : 0)], 1.3, 18, 'x', { tone: 'mid' })
  b.box('bricks', 40, 46, 0, 10, 6, 4, { tone: 'hi', seam: [1.3, 2.6] })
}

export function town(b: B) {
  // Blocks of different heights with lit windows, a road with cars, street trees.
  const blocks: [number, number, number, number, number][] = [[4, 4, 14, 12, 30], [22, 6, 12, 10, 20], [38, 4, 12, 12, 26], [54, 6, 14, 10, 16], [6, 22, 12, 10, 14], [40, 22, 14, 10, 12]]
  blocks.forEach(([x, y, w, d, h], i) => {
    b.box(`block-${i}`, x, y, 0, w, d, h, { tone: i === 0 ? 'hi' : 'mid', seam: [h - 2] })
    windowsFront(b, `block-win-${i}`, x + 2, y + d, 3, Math.floor((w - 2) / 3.4), Math.floor((h - 4) / 5), 1.6, 2.4, 3.4, 5)
  })
  b.box('road', 2, 36, 0, 70, 10, 0.4, { tone: 'lo' })
  for (let x = 5; x < 70; x += 8) b.line(`lane-${x}`, [[x, 41, 0.4], [x + 4, 41, 0.4]], 'faint')
  for (const [k, x, y] of [['a', 10, 37.5], ['b', 34, 42], ['c', 52, 37.5]] as const) {
    b.box(`car-${k}`, x, y, 1.2, 9, 4.4, 2.2, { tone: 'hi' })
    b.box(`car-top-${k}`, x + 2, y + 0.4, 3.4, 5, 3.6, 1.6, { tone: 'mid' })
    wheels(b, `car-${k}-w`, x + 2, y - 0.2, y + 4.4, 1.1)
  }
  for (let i = 0; i < 5; i++) {
    b.cyl(`tree-trunk-${i}`, 6 + i * 12, 52, 0.5, 0, 3, { tone: 'lo' })
    b.ball(`tree-${i}`, [6 + i * 12, 52, 5], 2.6, { tone: 'mid' })
  }
}

export function hospital(b: B) {
  // A main block with a canopy and a helipad, a wing, an ambulance at the doors.
  b.box('main', 6, 6, 0, 36, 22, 24, { lit: true, seam: [12] })
  windowsFront(b, 'main-win', 9, 28, 4, 8, 3, 2.4, 3.2, 4, 6.4)
  windowsSide(b, 'main-win-side', 42, 9, 4, 4, 3, 3, 3.2, 4.6, 6.4)
  b.cyl('helipad', 24, 17, 8, 24, 0.8, { tone: 'hi' })
  b.line('helipad-h1', [[21, 14.5, 24.8], [21, 19.5, 24.8]], 'mid'); b.line('helipad-h2', [[27, 14.5, 24.8], [27, 19.5, 24.8]], 'mid')
  b.line('helipad-h3', [[21, 17, 24.8], [27, 17, 24.8]], 'mid')
  b.box('wing', 46, 10, 0, 24, 16, 12, { seam: [6] })
  windowsFront(b, 'wing-win', 48, 26, 3, 5, 1, 2.4, 3, 4.4, 0)
  b.box('cross-v', 66, 26, 6.4, 1.4, 0.6, 5, { tone: 'hi' }); b.box('cross-h', 64.4, 26, 8.2, 4.6, 0.6, 1.4, { tone: 'hi' })
  b.box('canopy', 14, 28, 6, 20, 8, 1, { tone: 'lo' })
  b.cyl('canopy-post-a', 15, 35, 0.5, 0, 6, { tone: 'lo' }); b.cyl('canopy-post-b', 33, 35, 0.5, 0, 6, { tone: 'lo' })
  truck(b, 'ambulance', 8, 44, 22)
  b.box('ambulance-band', 8, 51.9, 6.4, 14, 0.4, 1.2, { tone: 'hi' })
  b.dots('beacon', [[18, 48, 12.4]], 'hi', 0.8, true)
}

export function dealer(b: B) {
  // A glass showroom with cars on display and a forecourt row.
  b.box('showroom', 6, 6, 0, 44, 22, 14, { seam: [11] })
  b.box('showroom-roof', 5, 5, 14, 46, 24, 1.6, { tone: 'lo' })
  for (let i = 0; i < 6; i++) b.line(`mullion-${i}`, [[8 + i * 8, 28, 0], [8 + i * 8, 28, 11]], 'lo')
  windowsSide(b, 'side-glass', 50, 8, 1, 3, 1, 5, 9, 6.4, 0)
  b.box('pylon', 58, 10, 0, 3, 3, 26, { tone: 'hi', seam: [20] })
  const car = (k: string, x: number, y: number, lit = false) => {
    b.box(`${k}-body`, x, y, 1.2, 11, 5, 2.6, { tone: 'hi', lit })
    b.box(`${k}-roof`, x + 2.6, y + 0.4, 3.8, 5.6, 4.2, 2, { tone: 'mid', lit })
    wheels(b, `${k}-wf`, x + 8.6, y - 0.2, y + 5, 1.2); wheels(b, `${k}-wr`, x + 2.2, y - 0.2, y + 5, 1.2)
  }
  car('show-a', 12, 18, true); car('show-b', 30, 18)
  for (let i = 0; i < 3; i++) car(`lot-${i}`, 8 + i * 16, 40)
  for (let i = 0; i < 4; i++) b.line(`bay-${i}`, [[6 + i * 16, 38, 0.1], [6 + i * 16, 48, 0.1]], 'faint')
}
