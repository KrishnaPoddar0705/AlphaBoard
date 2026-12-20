/** Route-to-market stations: a port, a warehouse, a store, a bank, a data centre. */
import type { B } from './build'
import { lattice, legs, truck, wheels, windowsSide } from './parts'

export function port(b: B) {
  // Quay, a ship at berth with its container bays, a gantry crane, the stacking yard.
  b.box('quay', 2, 2, 0, 74, 24, 2, { tone: 'lo' })
  b.box('hull', 4, 4, 2, 50, 12, 6, { r: 3, seam: [3] })
  b.box('bridge', 46, 5, 8, 7, 10, 9, { tone: 'hi', seam: [4.5] })
  windowsSide(b, 'bridge-win', 53, 6, 14, 3, 1, 2, 2, 3, 0)
  for (let c = 0; c < 4; c++) for (let h = 0; h < 2; h++) {
    b.box(`ship-box-${c}-${h}`, 8 + c * 9, 5, 8 + h * 4, 8, 10, 4, { tone: (c + h) % 2 ? 'mid' : 'hi', seam: [2] })
  }
  // Gantry crane straddling the quay edge.
  for (const [k, x] of [['a', 24], ['b', 38]] as const) {
    b.box(`crane-leg-${k}-1`, x, 18, 2, 2, 2, 34, { lit: true })
    b.box(`crane-leg-${k}-2`, x, 26, 2, 2, 2, 34, { lit: true })
  }
  b.box('crane-boom', 22, 2, 36, 20, 26, 2.6, { lit: true })
  b.box('crane-trolley', 28, 8, 33, 6, 6, 3, { tone: 'hi' })
  b.line('crane-spreader', [[31, 11, 33], [31, 11, 20]], 'mid')
  b.box('lifted-box', 27, 8.6, 16, 8, 5, 4, { tone: 'hi', seam: [2] })
  // Yard stacks and a truck waiting to take a box away.
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) for (let h = 0; h < 1 + ((r + c) % 3); h++) {
    b.box(`yard-${r}-${c}-${h}`, 46 + c * 9, 30 + r * 7, 2 + h * 4, 8, 6, 4, { tone: (r + c + h) % 2 ? 'mid' : 'hi', seam: [2] })
  }
  truck(b, 'truck', 6, 48, 30, 'flat')
  b.box('truck-box', 7, 48.5, 5.2, 20, 7, 5, { tone: 'hi', seam: [2.5] })
}

export function warehouse(b: B) {
  // Distribution shed with roller doors, pallet racking, a forklift, a dispatch truck.
  b.box('shed', 4, 4, 0, 46, 26, 16, { seam: [8], bevel: 0.6 })
  b.box('shed-roof', 3, 3, 16, 48, 28, 2, { tone: 'lo' })
  for (let i = 0; i < 3; i++) {
    const x = 8 + i * 14
    b.line(`door-${i}`, [[x, 30, 0], [x, 30, 10], [x + 9, 30, 10], [x + 9, 30, 0]], 'mid')
    for (let z = 2; z < 10; z += 2) b.line(`door-${i}-${z}`, [[x, 30, z], [x + 9, 30, z]], 'faint')
  }
  windowsSide(b, 'shed-win', 50, 8, 11, 4, 1, 3, 2, 5, 0)
  // Pallet racking with cartons on three levels.
  for (let x = 54; x <= 74; x += 10) for (const y of [6, 16]) b.cyl(`upright-${x}-${y}`, x, y, 0.6, 0, 22, { tone: 'lo' })
  for (let l = 0; l < 3; l++) {
    b.box(`beam-${l}`, 54, 6, 1 + l * 7, 20, 10, 0.8, { tone: 'lo' })
    for (let c = 0; c < 2; c++) b.box(`carton-${l}-${c}`, 55.5 + c * 10, 8, 1.8 + l * 7, 7, 6, 4.6, { tone: (l + c) % 2 ? 'hi' : 'mid', seam: [2.3] })
  }
  // Forklift lifting a pallet.
  b.box('fork-body', 32, 38, 1.8, 10, 7, 5, { lit: true })
  b.box('fork-guard', 32, 38, 6.8, 6, 7, 0.8, { tone: 'lo' })
  for (const y of [38.4, 44.6]) b.cyl(`guard-post-${y}`, 32.4, y, 0.4, 6.8, 5, { tone: 'lo' })
  b.line('mast-a', [[30.8, 39, 0], [30.8, 39, 16]], 'mid'); b.line('mast-b', [[30.8, 44, 0], [30.8, 44, 16]], 'mid')
  b.box('pallet', 22, 37.5, 7, 8, 8, 1, { tone: 'lo' })
  b.box('pallet-load', 22.5, 38, 8, 7, 7, 5, { tone: 'hi', seam: [2.5] })
  wheels(b, 'fork-w1', 34, 37.4, 45.2, 1.8); wheels(b, 'fork-w2', 40, 37.4, 45.2, 1.8)
  truck(b, 'truck', 6, 52, 28)
}

export function store(b: B) {
  // A shopfront with an awning and display windows, shelves inside, a delivery scooter.
  b.box('shop', 6, 6, 0, 40, 24, 14, { lit: true, seam: [10] })
  b.box('sign', 8, 30, 14, 36, 1.2, 4, { tone: 'hi' })
  b.box('awning', 6, 30, 9.4, 40, 5, 0.8, { tone: 'lo' })
  for (let i = 0; i < 8; i++) b.line(`awning-stripe-${i}`, [[8 + i * 5, 30, 10.2], [8 + i * 5, 35, 10.2]], 'faint')
  b.line('window-a', [[9, 30, 1], [21, 30, 1], [21, 30, 8], [9, 30, 8], [9, 30, 1]], 'lo')
  b.line('window-b', [[31, 30, 1], [43, 30, 1], [43, 30, 8], [31, 30, 8], [31, 30, 1]], 'lo')
  b.line('door', [[23.5, 30, 0], [23.5, 30, 8], [28.5, 30, 8], [28.5, 30, 0]], 'mid')
  for (const x of [10, 14, 18, 34, 38, 42]) b.box(`display-${x}`, x, 28.6, 1, 2.4, 1.4, 2 + (x % 3), { tone: 'hi' })
  windowsSide(b, 'shop-win', 46, 10, 4, 3, 1, 4, 6, 6.4, 0)
  // A second, smaller kiosk and the delivery scooter with a parcel.
  b.box('kiosk', 52, 8, 0, 16, 14, 10, { seam: [5] })
  b.box('kiosk-roof', 51, 7, 10, 18, 16, 1.4, { tone: 'lo' })
  b.box('scooter', 16, 46, 2.4, 10, 4, 3, { tone: 'mid' })
  b.cyl('scooter-stem', 25, 48, 0.4, 5.4, 5, { tone: 'lo' })
  b.box('parcel', 14.5, 45.5, 5.4, 6, 5, 5, { tone: 'hi', seam: [2.5] })
  wheels(b, 'scooter-w', 18, 45.4, 50.6, 2.2); wheels(b, 'scooter-w2', 25, 45.4, 50.6, 2.2)
  for (let i = 0; i < 4; i++) b.box(`stack-${i}`, 38 + (i % 2) * 6, 44, Math.floor(i / 2) * 5, 5, 5, 5, { tone: i === 3 ? 'hi' : 'mid' })
}

export function bank(b: B) {
  // Steps, a colonnade under a pediment, the vault door and stacks of money beside.
  b.box('step-1', 4, 30, 0, 44, 10, 1.4, { tone: 'lo' })
  b.box('step-2', 5, 30, 1.4, 42, 7, 1.4, { tone: 'lo' })
  b.box('hall', 6, 6, 0, 40, 24, 18, { seam: [14] })
  for (let i = 0; i < 6; i++) b.cyl(`column-${i}`, 9 + i * 7, 33, 1.4, 2.8, 14, { tone: 'hi', lit: true })
  b.box('entablature', 6, 30, 16.8, 40, 6, 3, { lit: true, seam: [1.5] })
  b.box('pediment', 8, 31, 19.8, 36, 4, 3, { tone: 'hi' })
  windowsSide(b, 'hall-win', 46, 10, 5, 3, 2, 3, 4, 6, 6)
  b.drum('vault', [60, 20, 10], 9, 3, 'y', { lit: true })
  b.drum('vault-wheel', [60, 22, 10], 3, 1, 'y', { tone: 'hi' })
  for (let a = 0; a < 4; a++) {
    const t = (a / 4) * Math.PI
    b.line(`vault-spoke-${a}`, [[60 - 5 * Math.cos(t), 23, 10 - 5 * Math.sin(t)], [60 + 5 * Math.cos(t), 23, 10 + 5 * Math.sin(t)]], 'lo')
  }
  const bolts = []
  for (let a = 0; a < 12; a++) bolts.push([60 + 7.6 * Math.cos((a / 12) * Math.PI * 2), 21.6, 10 + 7.6 * Math.sin((a / 12) * Math.PI * 2)] as [number, number, number])
  b.dots('vault-bolts', bolts, 'mid', 0.5)
  b.box('vault-frame', 49, 16, 0, 22, 4, 1, { tone: 'lo' })
  for (let i = 0; i < 4; i++) b.cyl(`coins-${i}`, 52 + (i % 2) * 6, 34 + Math.floor(i / 2) * 6, 2.4, 0, 3 + i * 1.6, { tone: 'hi', seam: [1, 2] })
  for (let i = 0; i < 3; i++) b.box(`notes-${i}`, 8 + i * 8, 46, 0, 6, 4, 2 + i, { tone: 'mid', seam: [1] })
  b.box('atm', 36, 44, 0, 6, 5, 10, { seam: [6] })
  b.dots('atm-screen', [[39, 49.1, 7]], 'hi', 0.8, true)
}

export function datacenter(b: B) {
  // A hall of server racks with blinking lights, chillers on the slab, a telecom mast.
  b.box('slab', 4, 4, 0, 50, 32, 1.4, { tone: 'lo' })
  for (let r = 0; r < 2; r++) for (let c = 0; c < 5; c++) {
    const x = 7 + c * 9, y = 7 + r * 14
    b.box(`rack-${r}-${c}`, x, y, 1.4, 7, 8, 20, { lit: r === 1 && c === 2, seam: [6.6, 13.2] })
    const leds = []
    for (let z = 3.4; z < 21; z += 2.2) leds.push([x + 1.2 + ((z * 3) % 4), y + 8.05, z] as [number, number, number])
    b.dots(`leds-${r}-${c}`, leds, 'hi', 0.45, true)
  }
  b.line('tray', [[7, 22, 23], [52, 22, 23]], 'mid')
  for (let i = 0; i < 3; i++) {
    b.box(`chiller-${i}`, 8 + i * 15, 42, 0, 12, 8, 6, { seam: [3] })
    b.cyl(`chiller-fan-${i}`, 11 + i * 15, 46, 2.2, 6, 0.6, { tone: 'hi' })
    b.cyl(`chiller-fan2-${i}`, 17 + i * 15, 46, 2.2, 6, 0.6, { tone: 'hi' })
  }
  lattice(b, 'mast', 66, 16, 8, 2, 44)
  b.ball('dish', [63, 18, 34], 2.6, { tone: 'hi' })
  b.box('antenna-a', 64.2, 14, 40, 1.4, 1, 5, { tone: 'hi' })
  b.box('antenna-b', 67.4, 14, 40, 1.4, 1, 5, { tone: 'hi' })
  b.line('feed', [[66, 16, 30], [52, 22, 23]], 'faint')
  legs(b, 'gen', 60, 36, 12, 8, 2)
  b.box('generator', 60, 36, 2, 12, 8, 7, { seam: [3.5] })
}
