/** Processing stations: a blast furnace, a cement kiln, a refinery, a rolling mill, a power station. */
import type { B } from './build'
import { lattice, ladder, legs, pipe, windowsFront } from './parts'

export function furnace(b: B) {
  // Three hot stoves along the back, domed, joined by the hot-blast main.
  for (let i = 0; i < 3; i++) {
    b.cyl(`stove-${i}`, 8 + i * 11, 8, 4.6, 0, 30, { seam: [10, 20] })
    b.cone(`stove-dome-${i}`, 8 + i * 11, 8, 4.6, 1.5, 30, 4, { tone: 'hi' })
  }
  pipe(b, 'blast-main', [[8, 13, 22], [44, 13, 22], [44, 24, 22]])
  // The furnace: hearth, bosh, stack, throat, with a ring main and the downcomer.
  b.cyl('hearth', 46, 30, 9, 0, 10, { seam: [5], lit: true })
  b.cone('bosh', 46, 30, 9, 11, 10, 7, { lit: true })
  b.cone('stack', 46, 30, 11, 6, 17, 24, { lit: true })
  b.cyl('throat', 46, 30, 6, 41, 5, { lit: true, seam: [2.5] })
  b.cyl('ring-main', 46, 30, 12, 13, 1.6, { tone: 'lo' })
  b.cone('top', 46, 30, 4, 1.5, 46, 4, { tone: 'hi' })
  pipe(b, 'downcomer', [[46, 30, 50], [60, 18, 50], [64, 14, 22]])
  b.cyl('dustcatcher', 64, 14, 5, 0, 22, { seam: [8, 15] })
  b.cone('dustcatcher-cone', 64, 14, 5, 2, 22, 4, { tone: 'hi' })
  b.smoke(46, 30, 50)
  // Skip hoist feeding the top, and the cast house on the near side.
  b.line('skip-a', [[22, 50, 0], [44, 32, 46]], 'mid')
  b.line('skip-b', [[25, 52, 0], [47, 34, 46]], 'mid')
  b.box('skip-car', 30, 42, 15, 4, 4, 3, { tone: 'hi' })
  b.box('cast-house', 36, 42, 0, 22, 12, 8, { seam: [4] })
  b.box('cast-roof', 35, 41, 8, 24, 14, 1.6, { tone: 'lo' })
  // Torpedo ladle on the track out.
  b.line('rail-a', [[4, 58, 0.2], [60, 58, 0.2]], 'lo')
  b.line('rail-b', [[4, 62, 0.2], [60, 62, 0.2]], 'lo')
  b.drum('torpedo', [18, 60, 4.6], 3.6, 16, 'x', { tone: 'hi' })
  b.box('torpedo-bogie', 10, 58, 0.4, 16, 4, 1.4, { tone: 'lo' })
}

export function kiln(b: B) {
  // Preheater tower with its cyclones, the rotary kiln on piers, a clinker silo.
  b.box('tower', 4, 4, 0, 14, 14, 44, { seam: [11, 22, 33] })
  for (let i = 0; i < 3; i++) b.cone(`cyclone-${i}`, 20, 10, 3.4, 1.2, 12 + i * 11, 7, { tone: 'hi' })
  b.smoke(11, 11, 44)
  ladder(b, 'tower-ladder', 18.2, 15, 0, 44, 'y')
  b.drum('kiln', [40, 22, 9], 5, 44, 'x', { lit: true })
  for (const x of [26, 40, 54]) {
    b.box(`pier-${x}`, x - 2, 19, 0, 4, 6, 5, { tone: 'lo' })
    b.drum(`tyre-${x}`, [x, 22, 9], 5.8, 1.6, 'x', { tone: 'mid' })
  }
  b.drum('girth-gear', [48, 22, 9], 6.4, 1, 'x', { tone: 'lo' })
  b.box('drive', 46, 28, 0, 5, 5, 5, { seam: [2.5] })
  b.box('cooler', 60, 16, 0, 14, 12, 7, { seam: [3.5] })
  b.cyl('silo', 22, 44, 9, 0, 22, { seam: [7, 14] })
  b.cone('silo-top', 22, 44, 9, 2, 22, 3, { tone: 'hi' })
  b.line('belt', [[31, 44, 3], [60, 30, 7]], 'mid')
  legs(b, 'belt-legs', 44, 36, 4, 4, 5)
  b.cone('clinker', 46, 52, 8, 1, 0, 7, { tone: 'hi' })
}

export function refinery(b: B) {
  // Two distillation columns with platforms and ladders.
  for (const [k, x, r, h] of [['a', 12, 4.2, 46], ['b', 26, 3.2, 36]] as const) {
    b.cyl(`col-${k}`, x, 12, r, 0, h, { seam: [h * 0.25, h * 0.5, h * 0.75], lit: k === 'a' })
    b.cone(`col-top-${k}`, x, 12, r, 1, h, 3, { tone: 'hi' })
    for (const z of [h * 0.5, h * 0.85]) b.cyl(`deck-${k}-${Math.round(z)}`, x, 12, r + 2, z, 0.8, { tone: 'lo' })
    ladder(b, `col-ladder-${k}`, x + r + 0.6, 13, 0, h, 'y')
  }
  // Pipe rack across the plot.
  for (const x of [8, 22, 36, 50]) b.box(`rack-${x}`, x, 26, 0, 1.6, 8, 14, { tone: 'lo' })
  b.box('rack-beam', 8, 26, 14, 44, 8, 1, { tone: 'lo' })
  for (let i = 0; i < 4; i++) b.line(`rack-pipe-${i}`, [[6, 27 + i * 2, 15.6], [54, 27 + i * 2, 15.6]], i === 1 ? 'hi' : 'mid')
  pipe(b, 'overhead', [[12, 12, 46], [12, 20, 46], [12, 28, 16]])
  // Spheres on legs, a floating-roof tank, the flare.
  for (const [k, x] of [['a', 50], ['b', 64]] as const) {
    b.ball(`sphere-${k}`, [x, 12, 14], 7, { tone: 'hi' })
    for (const [dx, dy] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) b.line(`sphere-${k}-leg${dx}${dy}`, [[x + dx, 12 + dy, 0], [x + dx * 0.7, 12 + dy * 0.7, 10]], 'mid')
  }
  b.cyl('tank', 22, 50, 11, 0, 12, { seam: [6] })
  b.cyl('tank-roof', 22, 50, 10.4, 10, 1, { tone: 'hi' })
  b.cyl('flare', 58, 40, 1, 0, 40, { tone: 'mid', seam: [14, 28] })
  b.line('flare-guy-a', [[52, 34, 0], [58, 40, 30]], 'faint')
  b.line('flare-guy-b', [[64, 34, 0], [58, 40, 30]], 'faint')
  b.smoke(58, 40, 40)
}

export function mill(b: B) {
  // Reheat furnace, three roll stands with their motors, the strip and the coiler.
  b.box('reheat', 2, 22, 0, 14, 16, 10, { seam: [5] })
  b.cyl('reheat-stack', 6, 26, 1.6, 10, 24, { tone: 'mid' })
  b.smoke(6, 26, 34)
  b.box('table', 14, 28, 0, 52, 6, 3, { tone: 'lo' })
  b.box('strip', 14, 29, 3, 52, 4, 0.8, { lit: true })
  for (let i = 0; i < 3; i++) {
    const x = 22 + i * 13
    b.box(`housing-b-${i}`, x, 24, 0, 6, 3, 18, { seam: [9] })
    b.box(`housing-f-${i}`, x, 35, 0, 6, 3, 18, { seam: [9] })
    b.box(`crown-${i}`, x - 0.5, 24, 18, 7, 14, 2.4, { tone: 'hi' })
    b.drum(`roll-top-${i}`, [x + 3, 31, 6.6], 2.4, 9, 'y', { tone: 'hi' })
    b.drum(`roll-bot-${i}`, [x + 3, 31, 1.6], 2.4, 9, 'y', { tone: 'mid' })
    b.box(`motor-${i}`, x, 6, 0, 7, 9, 8, { seam: [4] })
    b.line(`spindle-${i}`, [[x + 3.5, 15, 4], [x + 3.5, 24, 4]], 'mid')
  }
  b.drum('coil', [70, 31, 8], 8, 8, 'x', { lit: true })
  b.drum('coil-eye', [74.2, 31, 8], 2.4, 0.4, 'x', { tone: 'lo' })
  b.box('coil-saddle', 64, 25, 0, 12, 12, 1.6, { tone: 'lo' })
  // Finished coils waiting on the near apron.
  for (let i = 0; i < 3; i++) b.drum(`stock-${i}`, [12 + i * 13, 52, 5], 5, 7, 'y', { tone: 'mid' })
  b.line('crane-rail', [[2, 46, 26], [60, 46, 26]], 'lo')
  b.box('crane', 26, 42, 26, 10, 8, 3, { tone: 'mid' })
  b.line('crane-hook', [[31, 46, 26], [31, 46, 14]], 'faint')
}

export function power(b: B) {
  // Cooling tower with its plume, turbine hall, stack, switchyard and a pylon.
  b.cone('tower-lower', 16, 16, 14, 8.4, 0, 24, { lit: true })
  b.cone('tower-upper', 16, 16, 8.4, 9.6, 24, 8, { lit: true })
  b.smoke(16, 16, 32)
  b.box('hall', 30, 6, 0, 26, 16, 14, { seam: [7] })
  windowsFront(b, 'hall-win', 32, 22, 3, 6, 2, 2.4, 3, 4, 5)
  b.box('boiler', 38, 4, 14, 10, 10, 10, { seam: [5] })
  b.cyl('stack', 60, 10, 2.6, 0, 44, { seam: [15, 30] })
  b.smoke(60, 10, 44)
  for (let i = 0; i < 3; i++) {
    b.box(`xfmr-${i}`, 30 + i * 9, 32, 0, 6, 6, 6, { seam: [3] })
    b.dots(`bushings-${i}`, [[31 + i * 9, 33, 7.4], [33 + i * 9, 33, 7.4], [35 + i * 9, 33, 7.4]], 'hi', 0.6)
  }
  lattice(b, 'pylon', 12, 50, 8, 1.6, 34)
  b.line('arm', [[6, 50, 30], [18, 50, 30]], 'mid')
  b.line('wire-a', [[6, 50, 30], [33, 33, 7.4]], 'lo')
  b.line('wire-b', [[18, 50, 30], [51, 33, 7.4]], 'lo')
  b.box('coal', 50, 44, 0, 10, 10, 2, { tone: 'lo' })
  b.cone('coal-pile', 55, 49, 5, 1, 2, 5, { tone: 'hi' })
}

export function coke(b: B) {
  // A coke oven battery: a long block of narrow ovens with doors, the charging car on top,
  // the quench tower and its steam; a pellet drum and stockpile beside.
  b.box('battery', 4, 10, 0, 50, 16, 18, { lit: true, seam: [3, 15] })
  for (let x = 7; x < 54; x += 3.4) b.line(`door-${x}`, [[x, 26, 3], [x, 26, 15]], 'lo')
  b.line('top-rail-a', [[4, 12, 18.2], [54, 12, 18.2]], 'mid'); b.line('top-rail-b', [[4, 24, 18.2], [54, 24, 18.2]], 'mid')
  b.box('larry-car', 20, 11, 18.2, 8, 14, 5, { tone: 'hi', seam: [2.5] })
  for (let i = 0; i < 3; i++) b.cone(`hopper-${i}`, 22 + i * 2.2, 18, 1, 1.4, 23.2, 2.4, { tone: 'mid' })
  for (let x = 8; x < 54; x += 9) b.cyl(`ascension-${x}`, x, 12, 0.8, 18, 6, { tone: 'lo' })
  b.line('collecting-main', [[8, 12, 24], [53, 12, 24]], 'mid')
  b.box('quench', 60, 8, 0, 10, 10, 30, { seam: [10, 20] })
  b.cone('quench-cap', 65, 13, 6, 2, 30, 5, { tone: 'hi' })
  b.smoke(65, 13, 35)
  b.cyl('stack', 2, 4, 2.2, 0, 40, { seam: [13, 26] })
  b.smoke(2, 4, 40)
  b.line('quench-rail-a', [[4, 30, 0.2], [72, 30, 0.2]], 'lo'); b.line('quench-rail-b', [[4, 34, 0.2], [72, 34, 0.2]], 'lo')
  b.box('quench-car', 40, 29.5, 1, 14, 5, 5, { seam: [2.5] })
  b.drum('pellet-drum', [20, 46, 6], 5, 18, 'x', { tone: 'mid' })
  b.box('drum-frame', 11, 41, 0, 18, 10, 1.6, { tone: 'lo' })
  b.cone('pellets', 46, 50, 9, 1, 0, 8, { tone: 'hi' })
}
