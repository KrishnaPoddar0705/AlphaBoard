/**
 * The drawing context one station's machine is built with: solids, lines and dots in the
 * station's own coordinates (x along the chain, y back to front, z up from the plinth top),
 * each an item with a depth so the whole station paints back to front.
 */
import { cylinder, depthOf, iso, pathOf, sideArc, slabOf, type Flat, type Point3, type Projection, type SolidPaths, type Tone } from '../../iso/kit'
import { ball, drum, frustum } from '../../iso/shapes'

export type Item =
  | { kind: 'solid'; key: string; depth: number; paths: SolidPaths; tone: Tone; lit?: boolean; halo?: boolean; inner?: string }
  | { kind: 'line'; key: string; depth: number; d: string; tone: Tone | 'lit'; dashed?: boolean }
  | { kind: 'dots'; key: string; depth: number; points: Flat[]; tone: Tone; size: number; pulse?: boolean }

export interface Opts { tone?: Tone; lit?: boolean; bevel?: number; r?: number; halo?: boolean; seam?: number[] }

export interface B {
  /** A box from (x, y, z) of size w × d × h. `seam` draws trim lines round it at those heights. */
  box(key: string, x: number, y: number, z: number, w: number, d: number, h: number, o?: Opts): void
  cyl(key: string, cx: number, cy: number, r: number, z: number, h: number, o?: Opts): void
  cone(key: string, cx: number, cy: number, r0: number, r1: number, z: number, h: number, o?: Opts): void
  drum(key: string, c: Point3, r: number, len: number, axis: 'x' | 'y', o?: Opts): void
  ball(key: string, c: Point3, r: number, o?: Opts): void
  line(key: string, pts: Point3[], tone?: Tone | 'lit', dashed?: boolean): void
  dots(key: string, pts: Point3[], tone?: Tone, size?: number, pulse?: boolean): void
  /** A chimney mouth that puffs smoke (drawn by the figure, not part of the paint order). */
  smoke(x: number, y: number, z: number): void
  /** The parts the reader should watch are lit only on the company's own station. */
  readonly lit: boolean
}

export interface Built { items: Item[]; smoke: Flat[] }

export function builder(P: Projection, ox: number, oy: number, oz: number, lit: boolean): B & { done(): Built } {
  const items: Item[] = []
  const smoke: Flat[] = []
  const W = ([x, y, z]: Point3): Point3 => [ox + x, oy + y, oz + z]
  const depth = (p: Point3) => depthOf(W(p), P)
  const tone = (o: Opts | undefined, fallback: Tone) => o?.tone ?? (o?.lit && lit ? 'hi' : fallback)
  const solid = (key: string, paths: SolidPaths, at: Point3, o: Opts | undefined, fallback: Tone, inner = '') =>
    items.push({ kind: 'solid', key, depth: depth(at), paths, tone: tone(o, fallback), lit: !!o?.lit && lit, halo: o?.halo, inner })

  return {
    lit,
    box(key, x, y, z, w, d, h, o) {
      const plan = { x: ox + x, y: oy + y, w, d, r: o?.r ?? Math.min(1, w / 4, d / 4) }
      const paths = slabOf(plan, oz + z, h, P, 6, o?.bevel ?? 0.4)
      const inner = (o?.seam ?? []).map((s) => sideSeamOf(plan, oz + z + s, P)).join('')
      solid(key, paths, [x + w / 2, y + d / 2, z + h / 2], o, 'mid', inner)
    },
    cyl(key, cx, cy, r, z, h, o) {
      const paths = cylinder(ox + cx, oy + cy, r, oz + z, h, P, r > 6 ? 36 : 20, o?.bevel ?? 0)
      const inner = (o?.seam ?? []).map((s) => sideArc(ox + cx, oy + cy, r, oz + z + s, P, 20)).join('')
      solid(key, paths, [cx, cy, z + h / 2], o, 'mid', inner)
    },
    cone(key, cx, cy, r0, r1, z, h, o) {
      solid(key, frustum(ox + cx, oy + cy, r0, r1, oz + z, h, P, 28), [cx, cy, z + h / 3], o, 'mid')
    },
    drum(key, c, r, len, axis, o) {
      solid(key, drum(W(c), r, len, axis, P), c, o, 'mid')
    },
    ball(key, c, r, o) {
      solid(key, ball(W(c), r, P), c, o, 'hi')
    },
    line(key, pts, t = 'lo', dashed) {
      const mid = pts[Math.floor(pts.length / 2)]
      items.push({ kind: 'line', key, depth: depth(mid) + 0.01, d: pathOf(pts.map((p) => iso(W(p), P))), tone: t, dashed })
    },
    dots(key, pts, t = 'mid', size = 0.6, pulse) {
      const mid = pts[Math.floor(pts.length / 2)]
      items.push({ kind: 'dots', key, depth: depth(mid) + 0.02, points: pts.map((p) => iso(W(p), P)), tone: t, size, pulse })
    },
    smoke(x, y, z) { smoke.push(iso(W([x, y, z]), P)) },
    done: () => ({ items: items.sort((a, b) => a.depth - b.depth), smoke }),
  }
}

/** The visible near half of a box's outline at height z: a trim line that wraps its corners. */
function sideSeamOf(plan: { x: number; y: number; w: number; d: number }, z: number, P: Projection) {
  const { x, y, w, d } = plan
  const c: Point3[] = [[x, y + d, z], [x + w, y + d, z], [x + w, y, z]]
  return pathOf(c.map((p) => iso(p, P)))
}
