/** Small parts every machine reuses: windows, ladders, legs, wheels, lattice masts, pipes. */
import type { Point3 } from '../../iso/kit'
import type { B } from './build'

/** A grid of closed window outlines on a box's front face (the +y face, at y = face). */
export function windowsFront(b: B, key: string, x0: number, face: number, z0: number, cols: number, rows: number, w: number, h: number, gx: number, gz: number) {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = x0 + c * gx, z = z0 + r * gz
    b.line(`${key}-${r}-${c}`, [[x, face, z], [x + w, face, z], [x + w, face, z + h], [x, face, z + h], [x, face, z]], 'lo')
  }
}

/** The same on the right face (the +x face, at x = face), running along y. */
export function windowsSide(b: B, key: string, face: number, y0: number, z0: number, cols: number, rows: number, w: number, h: number, gy: number, gz: number) {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const y = y0 + c * gy, z = z0 + r * gz
    b.line(`${key}-${r}-${c}`, [[face, y, z], [face, y + w, z], [face, y + w, z + h], [face, y, z + h], [face, y, z]], 'lo')
  }
}

/** A ladder up a face: two rails and rungs, from z0 to z1, standing just off the face. */
export function ladder(b: B, key: string, x: number, y: number, z0: number, z1: number, along: 'x' | 'y' = 'x') {
  const o = (d: number): [number, number] => (along === 'x' ? [x + d, y] : [x, y + d])
  const [ax, ay] = o(0), [bx, by] = o(2.4)
  b.line(`${key}-a`, [[ax, ay, z0], [ax, ay, z1]], 'lo')
  b.line(`${key}-b`, [[bx, by, z0], [bx, by, z1]], 'lo')
  for (let z = z0 + 2; z < z1; z += 3) b.line(`${key}-r${z}`, [[ax, ay, z], [bx, by, z]], 'faint')
}

/** Four thin legs under a body at height h, standing on z = 0. */
export function legs(b: B, key: string, x: number, y: number, w: number, d: number, h: number) {
  const pts: [number, number][] = [[x + 1, y + 1], [x + w - 1, y + 1], [x + 1, y + d - 1], [x + w - 1, y + d - 1]]
  pts.forEach(([lx, ly], i) => b.cyl(`${key}-leg${i}`, lx, ly, 0.7, 0, h, { tone: 'lo' }))
}

/** A wheel pair on an axle across y: two drums and a hub dot each. */
export function wheels(b: B, key: string, x: number, y0: number, y1: number, r: number) {
  b.drum(`${key}-l`, [x, y0, r], r, 1.6, 'y', { tone: 'lo' })
  b.drum(`${key}-r`, [x, y1, r], r, 1.6, 'y', { tone: 'lo' })
  b.dots(`${key}-hub`, [[x, y1 + 0.8, r]], 'mid', 0.5)
}

/** A lattice mast: four legs leaning in, cross braces every few units. */
export function lattice(b: B, key: string, cx: number, cy: number, base: number, top: number, h: number) {
  const corner = (s: number, z: number): Point3 => {
    const half = base / 2 - (base / 2 - top / 2) * (z / h)
    return [cx + (s & 1 ? half : -half), cy + (s & 2 ? half : -half), z]
  }
  for (let s = 0; s < 4; s++) b.line(`${key}-leg${s}`, [corner(s, 0), corner(s, h)], 'mid')
  const step = h / 6
  for (let z = step; z < h; z += step) {
    const ring = [corner(0, z), corner(1, z), corner(3, z), corner(2, z), corner(0, z)]
    b.line(`${key}-ring${Math.round(z)}`, ring, 'lo')
    b.line(`${key}-x${Math.round(z)}`, [corner(2, z - step), corner(3, z)], 'faint')
    b.line(`${key}-y${Math.round(z)}`, [corner(1, z - step), corner(3, z)], 'faint')
  }
}

/** A pipe run on supports: a polyline with a flange dot at each end. */
export function pipe(b: B, key: string, pts: Point3[]) {
  b.line(key, pts, 'mid')
  b.dots(`${key}-ends`, [pts[0], pts[pts.length - 1]], 'mid', 0.7)
}

/** A delivery truck facing +x: chassis, cab, box body and two axles. */
export function truck(b: B, key: string, x: number, y: number, len = 26, body: 'box' | 'tank' | 'flat' = 'box') {
  b.box(`${key}-chassis`, x, y, 2.4, len, 8, 1.4, { tone: 'lo' })
  b.box(`${key}-cab`, x + len - 7, y, 3.8, 7, 8, 7, { r: 1.2, seam: [4] })
  if (body === 'tank') b.drum(`${key}-tank`, [x + (len - 8) / 2, y + 4, 8], 4, len - 9, 'x')
  else if (body === 'box') b.box(`${key}-body`, x, y, 3.8, len - 8, 8, 8, { seam: [4] })
  b.line(`${key}-glass`, [[x + len, y + 1.5, 8], [x + len, y + 6.5, 8], [x + len, y + 6.5, 10], [x + len, y + 1.5, 10], [x + len, y + 1.5, 8]], 'lo')
  wheels(b, `${key}-w1`, x + 5, y, y + 8, 2.4)
  wheels(b, `${key}-w2`, x + len - 4, y, y + 8, 2.4)
}
