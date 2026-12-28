/**
 * Geometry for Act 1: the industry as a workbench of stations joined by conveyors.
 *
 * Built once per map from the value chain (pure, no React). Every stage becomes a machine
 * of its own trade (a mine's headframe, coke ovens, a blast furnace, a rolling mill, a
 * port crane, a store...; see motifs/) on a plinth with a groove, screws and a label plate,
 * and a coin stack whose height is the stage's margin pool. The company's station carries
 * the one lit accent. World units: x along the chain, y back to front, z up.
 */
import {
  cylinder, depthOf, fitProjection, insetPlan, iso, onTop, pathOf, planOutline, ring, slabOf, topTicks,
  type Flat, type Plan, type Point3, type Projection, type SolidPaths,
} from '../iso/kit'
import type { Stage, StageKind } from '@/lib/learn'
import { builder, type Item } from './motifs/build'
import { MOTIFS, motifOf, type Motif } from './motifs'

export const VIEW = { w: 1400, h: 470 }
const PITCH = 104      // station spacing along x: a short conveyor between plinths
const PLINTH = { w: 80, d: 66 }
const BENCH_Z = 10
const COINS = { thin: 2, moderate: 4, fat: 7 } as const

export interface Part { key: string; paths: SolidPaths; tone?: 'hi' | 'mid' | 'lo'; halo?: boolean }
export interface StationArt {
  id: string; index: number; kind: StageKind; motif: Motif
  plinth: Part; plate: { paths: SolidPaths; rules: string; groove: string; screws: string; screwDots: Flat[] }
  items: Item[]; smoke: Flat[]
  anchor: Flat          // on the bench's front edge, below the station: where its label line starts
  footprint: string     // the plinth's outline on the bench, drawn while the station is still to come
  /** Screen box round the plinth and everything on it: the close-up's viewBox. */
  box: [number, number, number, number]
}
export interface BenchArt {
  P: Projection; bench: Part[]; feet: Part[]
  ruler: { paths: SolidPaths; minor: string; major: string }
  belts: { paths: SolidPaths; flow: string; rails: string; rollers: Flat[] }[]
  stations: StationArt[]
  /** Top and height of what is drawn, so the figure takes no more room than it needs. */
  crop: { y: number; h: number }
  pitch: number         // screen distance between two stations
}

export function buildBench(stages: Stage[]): BenchArt {
  const n = Math.max(stages.length, 1)
  const benchPlan: Plan = { x: -14, y: -12, w: (n - 1) * PITCH + PLINTH.w + 28, d: PLINTH.d + 34, r: 4 }
  // Fit as if there were at least five stations, so a short chain is not blown up to giant size.
  const fitW = Math.max(benchPlan.w, 4 * PITCH + PLINTH.w + 28)
  const fx = benchPlan.x - (fitW - benchPlan.w) / 2
  const P = fitProjection(
    [[fx, benchPlan.y, 0], [fx + fitW, benchPlan.y + benchPlan.d, 0],
     [fx, benchPlan.y, 64], [fx + fitW, benchPlan.y, 64], [fx, benchPlan.y + benchPlan.d, -8], [fx + fitW, benchPlan.y + benchPlan.d, -8]],
    VIEW.w, VIEW.h, { pad: 14, azimuth: 80, elevation: 30 },
  )
  const at = (p: Point3) => depthOf(p, P)

  const bench = [{ key: 'bench', paths: slabOf(benchPlan, 0, BENCH_Z, P, 8, 1.2), tone: 'lo' as const, halo: true }]
  const feet = [[benchPlan.x + 10, benchPlan.y + 10], [benchPlan.x + benchPlan.w - 10, benchPlan.y + 10],
    [benchPlan.x + 10, benchPlan.y + benchPlan.d - 10], [benchPlan.x + benchPlan.w - 10, benchPlan.y + benchPlan.d - 10]]
    .sort((a, b) => at([a[0], a[1], 0]) - at([b[0], b[1], 0]))
    .flatMap(([fx, fy], i) => [
      { key: `flange-${i}`, paths: cylinder(fx, fy, 6, -8, 1.6, P, 24), tone: 'lo' as const },
      { key: `foot-${i}`, paths: cylinder(fx, fy, 4.4, -6.4, 6.4, P, 24), tone: 'mid' as const },
    ])

  // A ruler strip along the bench's front edge: minor ticks every 4 units, a major every 5th.
  const strip: Plan = { x: benchPlan.x + 8, y: benchPlan.y + benchPlan.d - 9, w: benchPlan.w - 16, d: 5, r: 1 }
  const t = topTicks(strip.x + 3, strip.x + strip.w - 3, 4, 5, strip.y + 0.6, BENCH_Z + 0.6, [1.6, 2.8], P)
  const ruler = { paths: slabOf(strip, BENCH_Z, 0.6, P, 3), minor: t.minor, major: t.major }

  const stations: StationArt[] = stages.map((st, i) => {
    const x = i * PITCH, y = 0
    const lit = st.kind === 'company'
    const plinthH = lit ? 9 : 7
    const z0 = BENCH_Z + plinthH
    const plan: Plan = { x, y, w: PLINTH.w, d: PLINTH.d, r: 3 }
    const motif = motifOf(st)
    const b = builder(P, x, y, z0, lit)
    MOTIFS[motif](b)
    // The margin pool: a coin stack in the plinth's front-right corner.
    for (let c = 0; c < COINS[st.margin]; c++) b.cyl(`coin-${c}`, 72, 58, 4.4, c * 2, 1.8, { tone: 'hi', seam: [0.9] })
    const built = b.done()
    // Label plate on the plinth's front face... the top's front-left corner, flush, with three rule lines.
    const lp: Plan = { x: x + 3, y: y + PLINTH.d - 6, w: 14, d: 4.4, r: 0.6 }
    const rules = [10, 7, 8.6].map((len, r) => onTop([[lp.x + 2, lp.y + 1.1 + r * 1.1], [lp.x + 2 + len, lp.y + 1.1 + r * 1.1]], z0 + 0.6, P)).join('')
    const screwsAt: [number, number][] = [[x + 4, y + 4], [x + PLINTH.w - 4, y + 4], [x + PLINTH.w - 4, y + PLINTH.d - 4], [x + 22, y + PLINTH.d - 4]]
    return {
      id: st.id, index: i, kind: st.kind, motif,
      plinth: { key: 'plinth', paths: slabOf(plan, BENCH_Z, plinthH, P, 8, 0.8), tone: 'mid', halo: true },
      plate: {
        paths: slabOf(lp, z0, 0.6, P, 3), rules,
        groove: planOutline(insetPlan(plan, 2.2), z0, P),
        screws: screwsAt.map(([sx, sy]) => ring(sx, sy, 1.4, z0, P, 14)).join(''),
        screwDots: screwsAt.map(([sx, sy]) => iso([sx, sy, z0], P)),
      },
      items: built.items, smoke: built.smoke,
      anchor: iso([x + PLINTH.w / 2, benchPlan.y + benchPlan.d, 0], P),
      footprint: planOutline(plan, BENCH_Z, P),
      box: screenBox(built.items, [[x, y, BENCH_Z], [x + PLINTH.w, y, BENCH_Z], [x, y + PLINTH.d, BENCH_Z], [x + PLINTH.w, y + PLINTH.d, BENCH_Z]].map((p) => iso(p as Point3, P))),
    }
  })

  // Conveyors between neighbours: a belt with side rails, rollers, and goods riding it.
  const belts = stages.slice(0, -1).map((_, i) => {
    const x0 = i * PITCH + PLINTH.w, x1 = (i + 1) * PITCH, yb = PLINTH.d / 2 - 5
    const paths = slabOf({ x: x0 - 2, y: yb, w: x1 - x0 + 4, d: 10, r: 1 }, BENCH_Z, 4, P, 4, 0.3)
    const flow = pathOf([iso([x0, yb + 5, BENCH_Z + 4], P), iso([x1, yb + 5, BENCH_Z + 4], P)])
    const rails = [yb, yb + 10].map((ry) => onTop([[x0 - 2, ry], [x1 + 2, ry]], BENCH_Z + 5.4, P)).join('')
    const rollers: Flat[] = []
    for (let rx = x0 + 3; rx < x1 - 1; rx += 6) rollers.push(iso([rx, yb + 10, BENCH_Z + 2], P))
    return { paths, flow, rails, rollers }
  })

  const top = Math.min(...stations.map((s) => s.box[1]), iso([benchPlan.x, benchPlan.y, BENCH_Z], P)[1], iso([benchPlan.x + benchPlan.w, benchPlan.y, BENCH_Z], P)[1])
  const bottom = Math.max(...stations.map((s) => s.anchor[1])) + 26
  const pitch = iso([PITCH, 0, 0], P)[0] - iso([0, 0, 0], P)[0]
  return { P, bench, feet, ruler, belts, stations, crop: { y: top, h: bottom - top }, pitch }
}

/** The screen box of a station: its plinth corners and every point its items draw through. */
function screenBox(items: Item[], corners: Flat[]): [number, number, number, number] {
  const xs: number[] = corners.map((c) => c[0]), ys: number[] = corners.map((c) => c[1])
  for (const it of items) {
    const d = it.kind === 'solid' ? it.paths.fill : it.kind === 'line' ? it.d : it.points.map(([x, y]) => `M${x} ${y}`).join('')
    for (const m of d.matchAll(/(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g)) { xs.push(+m[1]); ys.push(+m[2]) }
  }
  const pad = 8
  return [Math.min(...xs) - pad, Math.min(...ys) - pad - 24, Math.max(...xs) + pad, Math.max(...ys) + pad]
}
