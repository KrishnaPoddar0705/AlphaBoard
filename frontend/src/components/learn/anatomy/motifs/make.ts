/** Making stations: a factory, an assembly line, a pharma plant, an electronics fab. */
import type { B } from './build'
import { legs, pipe, truck, wheels, windowsFront, windowsSide } from './parts'

export function factory(b: B) {
  // Hall with a sawtooth roof, two stacks, a water tank and a loading dock.
  b.box('hall', 6, 8, 0, 50, 30, 16, { lit: true, seam: [8], bevel: 0.6 })
  for (let i = 0; i < 4; i++) {
    b.box(`saw-${i}`, 8 + i * 12, 10, 16, 9, 26, 4, { lit: true })
    b.line(`saw-glass-${i}`, [[17 + i * 12, 10.5, 20], [17 + i * 12, 35.5, 20]], 'lo')
  }
  windowsFront(b, 'win', 9, 38, 4, 8, 1, 3, 4, 5.6, 0)
  windowsSide(b, 'win-side', 56, 11, 4, 4, 1, 4, 4, 6.4, 0)
  for (const [k, x, y, h] of [['a', 62, 10, 48], ['b', 68, 18, 40]] as const) {
    b.cyl(`stack-${k}`, x, y, 2.6, 0, h, { seam: [h / 3, (2 * h) / 3] })
    b.smoke(x, y, h)
  }
  b.cyl('water-tank', 14, 4, 4, 22, 8, { tone: 'hi', seam: [4] })
  b.cone('water-roof', 14, 4, 4, 1, 30, 2, { tone: 'hi' })
  pipe(b, 'process-pipe', [[56, 24, 10], [62, 24, 10], [62, 14, 10]])
  b.box('dock', 14, 38, 0, 30, 6, 3, { tone: 'lo' })
  for (let i = 0; i < 3; i++) b.line(`door-${i}`, [[17 + i * 9, 38, 3], [17 + i * 9, 38, 10], [23 + i * 9, 38, 10], [23 + i * 9, 38, 3]], 'mid')
  truck(b, 'truck', 12, 50, 26)
  for (let i = 0; i < 3; i++) b.box(`crate-${i}`, 44 + (i % 2) * 6, 44 + Math.floor(i / 2) * 0, i === 2 ? 5 : 0, 5, 5, 5, { tone: 'hi' })
}

export function assembly(b: B) {
  // A line: conveyor, three robot cells, bodies in progress, the finished unit at the end.
  b.box('line', 4, 30, 0, 66, 10, 3, { tone: 'lo' })
  for (let x = 6; x < 70; x += 4) b.line(`slat-${x}`, [[x, 30.4, 3], [x, 39.6, 3]], 'faint')
  for (let i = 0; i < 3; i++) {
    const x = 10 + i * 20
    b.box(`body-${i}`, x, 31, 3, 12, 8, 4 + i * 0.6, { tone: i === 2 ? 'hi' : 'mid', lit: i === 2 })
    if (i > 0) b.box(`cabin-${i}`, x + 3, 32, 7 + i * 0.6, 6, 6, 3, { tone: 'hi', lit: i === 2 })
    if (i === 2) { wheels(b, 'car-front', x + 9, 30.6, 38.6, 1.8); wheels(b, 'car-rear', x + 3, 30.6, 38.6, 1.8) }
    // Robot: base, turret, two arm links reaching over the body, a tool dot.
    b.cyl(`robot-base-${i}`, x + 6, 20, 3, 0, 3, { tone: 'lo' })
    b.cyl(`robot-turret-${i}`, x + 6, 20, 2, 3, 4)
    b.line(`robot-arm1-${i}`, [[x + 6, 20, 7], [x + 4, 24, 16]], 'hi')
    b.line(`robot-arm2-${i}`, [[x + 4, 24, 16], [x + 6, 32, 11]], 'hi')
    b.dots(`robot-joints-${i}`, [[x + 6, 20, 7], [x + 4, 24, 16], [x + 6, 32, 11]], 'hi', 0.8, i === 1)
    b.box(`cell-fence-${i}`, x, 14, 0, 12, 0.6, 9, { tone: 'faint' })
  }
  // Gantry over the line and parts racks behind.
  b.box('gantry-a', 2, 28, 0, 2, 2, 24, { tone: 'lo' }); b.box('gantry-b', 70, 28, 0, 2, 2, 24, { tone: 'lo' })
  b.box('gantry-beam', 2, 28, 24, 70, 2, 2, { tone: 'mid' })
  for (let i = 0; i < 3; i++) {
    legs(b, `rack-${i}`, 8 + i * 20, 4, 12, 6, 10)
    b.box(`rack-top-${i}`, 8 + i * 20, 4, 10, 12, 6, 1, { tone: 'lo' })
    for (let j = 0; j < 3; j++) b.box(`bin-${i}-${j}`, 9 + i * 20 + j * 3.8, 5, 11, 3.2, 4, 2.4, { tone: 'hi' })
  }
  b.box('control', 4, 46, 0, 8, 5, 10, { seam: [5] })
  b.dots('control-leds', [[6, 51.1, 8], [8, 51.1, 8], [10, 51.1, 8]], 'hi', 0.5, true)
}

export function lab(b: B) {
  // Cleanroom block, three reactors on legs with stirrer drives, a packaging line.
  b.box('block', 4, 4, 0, 34, 20, 18, { seam: [9], bevel: 0.6 })
  windowsFront(b, 'win', 7, 24, 3, 6, 2, 3, 3, 5, 7)
  b.box('ahu', 8, 6, 18, 12, 8, 4, { tone: 'lo' })
  b.cyl('fan-a', 26, 10, 3, 18, 1.4, { tone: 'hi' }); b.cyl('fan-b', 33, 10, 3, 18, 1.4, { tone: 'hi' })
  for (let i = 0; i < 3; i++) {
    const x = 48 + i * 10
    legs(b, `reactor-legs-${i}`, x - 3, 8, 6, 6, 5)
    b.cone(`reactor-cone-${i}`, x, 11, 1, 4, 5, 4, { lit: i === 1 })
    b.cyl(`reactor-${i}`, x, 11, 4, 9, 12, { seam: [6], lit: i === 1 })
    b.cone(`reactor-head-${i}`, x, 11, 4, 1.4, 21, 2.4, { tone: 'hi' })
    b.box(`stirrer-${i}`, x - 1.2, 9.8, 23.4, 2.4, 2.4, 3, { tone: 'mid' })
  }
  pipe(b, 'header', [[48, 15, 18], [68, 15, 18], [68, 26, 4]])
  // Packaging: a belt of bottles running into a cartoner.
  b.box('belt', 6, 34, 0, 48, 5, 4, { tone: 'lo' })
  for (let i = 0; i < 10; i++) {
    b.cyl(`bottle-${i}`, 9 + i * 4, 36.5, 1.2, 4, 3.4, { tone: 'hi' })
    b.cyl(`cap-${i}`, 9 + i * 4, 36.5, 0.7, 7.4, 0.8, { tone: 'mid' })
  }
  b.box('cartoner', 52, 32, 0, 10, 10, 9, { seam: [4.5] })
  b.dots('cartoner-led', [[57, 42.1, 7]], 'hi', 0.6, true)
  for (let i = 0; i < 4; i++) b.box(`carton-${i}`, 12 + (i % 2) * 7, 48 + Math.floor(i / 2) * 0, Math.floor(i / 2) * 4, 6, 6, 4, { tone: i === 3 ? 'hi' : 'mid' })
}

export function fab(b: B) {
  // Fab building with rooftop air handling, a wafer stocker and a circuit board.
  b.box('fab', 4, 4, 0, 44, 26, 16, { lit: true, seam: [8] })
  for (let i = 0; i < 4; i++) {
    b.box(`ahu-${i}`, 7 + i * 10, 8, 16, 8, 8, 3, { tone: 'lo' })
    b.cyl(`ahu-fan-${i}`, 11 + i * 10, 12, 2.6, 19, 0.8, { tone: 'hi' })
  }
  windowsFront(b, 'fab-win', 7, 30, 4, 7, 1, 4, 3, 5.6, 0)
  b.cyl('gas-a', 56, 8, 3, 0, 20, { seam: [10] }); b.cyl('gas-b', 64, 8, 3, 0, 16, { seam: [8] })
  pipe(b, 'gas-line', [[56, 11, 6], [56, 18, 6], [48, 18, 6]])
  // Wafer stocker: a rack of discs.
  b.box('stocker', 54, 22, 0, 16, 10, 2, { tone: 'lo' })
  for (let i = 0; i < 5; i++) b.cyl(`wafer-${i}`, 62, 27, 4.4, 2 + i * 1.6, 0.5, { tone: i === 4 ? 'hi' : 'mid' })
  // Circuit board with chips and pins.
  b.box('pcb', 6, 38, 0, 40, 22, 1.4, { tone: 'lo' })
  for (const [k, x, y, w, d] of [['cpu', 14, 44, 10, 10], ['mem-a', 30, 42, 6, 4], ['mem-b', 30, 48, 6, 4], ['io', 38, 52, 6, 5]] as const) {
    b.box(`chip-${k}`, x, y, 1.4, w, d, 1.6, { tone: 'hi', lit: k === 'cpu' })
    const pins = []
    for (let p = x + 1; p < x + w; p += 1.6) pins.push([p, y + d + 0.6, 1.4] as [number, number, number])
    b.dots(`pins-${k}`, pins, 'mid', 0.35)
  }
  for (let i = 0; i < 4; i++) b.line(`trace-${i}`, [[8, 41 + i * 4, 1.4], [13, 41 + i * 4, 1.4], [14, 44 + i * 2.2, 1.4]], 'faint')
}
