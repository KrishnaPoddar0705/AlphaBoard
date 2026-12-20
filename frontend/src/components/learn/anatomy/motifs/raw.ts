/** Raw source stations: a mine, an oil well, a farm, a forest. Footprint 80 × 66; the
 *  front-right corner (x > 62, y > 48) is kept clear for the margin coins. */
import type { B } from './build'
import { ladder, legs, truck, wheels } from './parts'

export function mine(b: B) {
  // Headframe over the shaft: two A-frames, a head beam and the sheave wheel.
  b.box('collar', 8, 6, 0, 24, 18, 3, { tone: 'lo' })
  for (const [k, x] of [['l', 10], ['r', 28]] as const) {
    b.box(`post-${k}`, x, 10, 3, 2.4, 2.4, 44, { lit: true })
    b.line(`brace-${k}`, [[x + 1.2, 22, 3], [x + 1.2, 11.2, 40]], 'mid')
  }
  b.line('strut', [[11.2, 11.2, 26], [29.2, 11.2, 26]], 'lo')
  b.box('beam', 8, 8, 47, 24, 7, 3.4, { lit: true, seam: [1.7] })
  b.drum('sheave', [20, 11.5, 55], 6, 1.4, 'y', { lit: true })
  for (let a = 0; a < 6; a++) {
    const t = (a / 6) * Math.PI
    b.line(`spoke-${a}`, [[20 - 5.6 * Math.cos(t), 12.3, 55 - 5.6 * Math.sin(t)], [20 + 5.6 * Math.cos(t), 12.3, 55 + 5.6 * Math.sin(t)]], 'lo')
  }
  b.dots('sheave-hub', [[20, 12.4, 55]], 'hi', 0.8)
  b.line('cage-rope', [[14.4, 11.5, 55], [14.4, 11.5, 14]], 'mid')
  b.box('cage', 12, 9, 6, 5, 5, 8, { tone: 'hi', seam: [4] })
  ladder(b, 'ladder', 31, 12.4, 3, 46, 'y')
  // Winder house, its rope running up to the wheel.
  b.box('winder', 4, 30, 0, 18, 14, 12, { seam: [8], bevel: 0.6 })
  b.box('winder-roof', 3, 29, 12, 20, 16, 2, { tone: 'lo' })
  b.line('winder-rope', [[13, 30, 13], [25.5, 11.5, 55]], 'mid')
  // Ore conveyor climbing to the heap, on two trestles.
  b.line('belt-a', [[30, 40, 2], [52, 26, 22]], 'mid')
  b.line('belt-b', [[30, 44, 2], [52, 30, 22]], 'mid')
  for (const t of [0.35, 0.7]) b.cyl(`trestle-${t}`, 30 + 22 * t, 42 - 14 * t, 0.8, 0, 2 + 20 * t, { tone: 'lo' })
  b.cone('heap', 56, 20, 14, 2, 0, 14, { tone: 'hi' })
  b.cone('heap-2', 46, 6, 8, 1, 0, 7, { tone: 'mid' })
  // Track and an ore tub at the front.
  b.line('rail-a', [[2, 56, 0.2], [58, 56, 0.2]], 'lo')
  b.line('rail-b', [[2, 61, 0.2], [58, 61, 0.2]], 'lo')
  for (let x = 4; x < 58; x += 5) b.line(`sleeper-${x}`, [[x, 54.6, 0.2], [x, 62.4, 0.2]], 'faint')
  b.box('tub', 18, 55, 2.6, 14, 7, 6, { seam: [3] })
  b.cone('tub-ore', 25, 58.5, 5, 1, 8.6, 3, { tone: 'hi' })
  wheels(b, 'tub-w1', 21, 55, 62, 1.8)
  wheels(b, 'tub-w2', 29, 55, 62, 1.8)
}

export function oilwell(b: B) {
  // Pump jack: skid, samson post, walking beam, horsehead, crank and counterweights.
  b.box('skid', 6, 22, 0, 46, 12, 2.4, { tone: 'lo' })
  b.line('samson-a', [[26, 24, 2.4], [30, 28, 26]], 'mid')
  b.line('samson-b', [[34, 24, 2.4], [30, 28, 26]], 'mid')
  b.line('samson-c', [[26, 32, 2.4], [30, 28, 26]], 'mid')
  b.line('samson-d', [[34, 32, 2.4], [30, 28, 26]], 'mid')
  b.box('beam', 10, 26, 25, 40, 4, 3, { lit: true, seam: [1.5] })
  b.box('horsehead', 6, 25, 18, 6, 6, 12, { lit: true, r: 2 })
  b.line('bridle', [[7, 28, 18], [7, 28, 6]], 'hi')
  b.cyl('wellhead', 7, 28, 2, 2.4, 4, { seam: [2] })
  b.drum('crank', [46, 28, 9], 5, 9, 'y', { tone: 'mid' })
  b.box('weight', 42, 22, 6, 7, 2, 9, { tone: 'lo' })
  b.box('weight-2', 42, 34, 6, 7, 2, 9, { tone: 'lo' })
  b.line('pitman', [[46, 33, 9], [46, 30, 25]], 'mid')
  b.box('motor', 50, 24, 2.4, 8, 8, 6, { seam: [3] })
  b.drum('motor-sheave', [49.4, 28, 6], 2.2, 1, 'x')
  b.dots('bolts', [[8, 33, 2.4], [20, 33, 2.4], [40, 33, 2.4], [51, 33, 2.4]], 'mid', 0.5)
  // Tank battery at the back: two tanks with roofs, a walkway and a ladder.
  for (const [k, x] of [['a', 12], ['b', 32]] as const) {
    b.cyl(`tank-${k}`, x, 9, 8, 0, 16, { seam: [5, 10.5] })
    b.cone(`roof-${k}`, x, 9, 8, 1, 16, 3, { tone: 'hi' })
  }
  b.line('walkway', [[12, 9, 19], [32, 9, 19]], 'mid')
  ladder(b, 'tank-ladder', 40, 10, 0, 16, 'y')
  b.line('flowline', [[7, 31, 4], [7, 40, 1], [60, 40, 1], [60, 14, 1], [40, 9, 3]], 'mid')
  truck(b, 'tanker', 22, 50, 30, 'tank')
}

export function farm(b: B) {
  // Field: tilled rows of young plants.
  b.box('field', 4, 32, 0, 44, 30, 1, { tone: 'lo' })
  for (let r = 0; r < 4; r++) {
    b.line(`furrow-${r}`, [[5, 36 + r * 7, 1], [47, 36 + r * 7, 1]], 'faint')
    for (let c = 0; c < 7; c++) b.cone(`plant-${r}-${c}`, 8 + c * 6, 36 + r * 7, 2.2, 0, 1, 4 + ((r + c) % 3), { tone: 'hi' })
  }
  // Silos with domed roofs and a conveyor leg between them.
  for (const [k, x, r, h] of [['a', 54, 8, 30], ['b', 70, 6, 24]] as const) {
    b.cyl(`silo-${k}`, x, 12, r, 0, h, { seam: [h * 0.33, h * 0.66], lit: k === 'a' })
    b.cone(`silo-roof-${k}`, x, 12, r, 1, h, 5, { tone: 'hi' })
  }
  b.line('leg', [[60, 14, 32], [64, 14, 28]], 'mid')
  // Barn with a deep roof.
  b.box('barn', 6, 6, 0, 26, 18, 12, { seam: [6], bevel: 0.6 })
  b.box('barn-roof', 5, 5, 12, 28, 20, 4, { tone: 'lo' })
  b.line('barn-door', [[14, 24, 0], [14, 24, 8], [22, 24, 8], [22, 24, 0]], 'lo')
  b.line('barn-door-x', [[14, 24, 0], [22, 24, 8]], 'faint')
  // Tractor in the near rows.
  b.box('tractor-body', 50, 44, 4, 12, 7, 5, { lit: true })
  b.box('tractor-cab', 50, 44, 9, 6, 7, 6, { r: 1, tone: 'hi' })
  b.drum('tractor-rear-l', [52, 43.4, 4], 4, 2, 'y', { tone: 'lo' })
  b.drum('tractor-rear-r', [52, 51.6, 4], 4, 2, 'y', { tone: 'lo' })
  b.drum('tractor-front', [60, 51.4, 2.4], 2.4, 1.6, 'y', { tone: 'lo' })
  b.cyl('exhaust', 58, 46, 0.6, 9, 6, { tone: 'lo' })
}

export function forest(b: B) {
  const tree = (k: string, x: number, y: number, s: number) => {
    b.cyl(`${k}-trunk`, x, y, 1.2 * s, 0, 6 * s, { tone: 'lo' })
    b.cone(`${k}-c1`, x, y, 6 * s, 2 * s, 5 * s, 9 * s, { tone: 'hi' })
    b.cone(`${k}-c2`, x, y, 4.6 * s, 0, 12 * s, 9 * s, { tone: 'hi' })
  }
  tree('t1', 10, 8, 1.2); tree('t2', 26, 6, 1); tree('t3', 40, 10, 1.3); tree('t4', 8, 26, 0.9); tree('t5', 56, 6, 1)
  // Sawmill shed with its blade housing and a log deck.
  b.box('mill', 30, 24, 0, 26, 16, 11, { seam: [5.5] })
  b.box('mill-roof', 29, 23, 11, 28, 18, 2, { tone: 'lo' })
  b.drum('blade', [57, 32, 6], 4, 0.6, 'x', { lit: true })
  // A pile of logs, three courses.
  const logs: [number, number, number][] = [[46, 0, 0], [46, 6, 0], [46, 12, 0], [46, 3, 1], [46, 9, 1], [46, 6, 2]]
  logs.forEach(([y, o, c], i) => b.drum(`log-${i}`, [20, y + o - 2, 2.6 + c * 4.6], 2.6, 26, 'x', { tone: c === 2 ? 'hi' : 'mid' }))
  b.cyl('stake-a', 6, 44, 0.6, 0, 14, { tone: 'lo' })
  b.cyl('stake-b', 6, 58, 0.6, 0, 14, { tone: 'lo' })
  legs(b, 'bench', 60, 42, 14, 6, 4)
  b.box('bench-top', 60, 42, 4, 14, 6, 1.2, { tone: 'lo' })
}
