/**
 * Geometry for Act 1: the industry as a workbench of stations joined by conveyors.
 *
 * Built once per map from the value chain (pure, no React): every stage becomes a
 * small machine on a plinth whose shape says what the stage does, with a coin stack
 * whose height is the stage's margin pool. The company's station is the one lit part.
 * World units: x along the chain, y front-to-back, z up (anatomy kit conventions).
 */
import {
  cylinder, depthOf, fitProjection, iso, onTop, pathOf, slabOf, type Flat, type Plan, type Point3,
  type Projection, type SolidPaths,
} from '../iso/kit'
import type { Stage, StageKind } from '@/lib/learn'

export const VIEW = { w: 1200, h: 470 }
const PITCH = 120      // station spacing along x
const PLINTH = { w: 76, d: 64 }
const BENCH_Z = 10

export interface Part { key: string; paths: SolidPaths; depth: number; lit?: boolean; tone?: 'hi' | 'mid' | 'lo'; flat?: boolean; halo?: boolean }
export interface StationArt {
  id: string; index: number; kind: StageKind; parts: Part[]; screws: Flat[]
  anchor: Flat          // screen point under the plinth's front edge, for the label tick
  top: Flat             // screen point above the tallest part, for the lift highlight
}
export interface BenchArt {
  P: Projection; bench: Part[]; feet: Part[]; belts: { paths: SolidPaths; flow: string; rollers: Flat[] }[]
  stations: StationArt[]; ticks: string
}

const COINS = { thin: 2, moderate: 4, fat: 7 } as const

function part(key: string, paths: SolidPaths, center: Point3, P: Projection, extra: Partial<Part> = {}): Part {
  return { key, paths, depth: depthOf(center, P), ...extra }
}

/** The superstructure for one kind of stage, standing on a plinth whose top is at z0. */
function machine(kind: StageKind, x: number, y: number, z0: number, P: Projection, lit: boolean): Part[] {
  const out: Part[] = []
  const slab = (k: string, pl: Plan, z: number, h: number, l = lit) =>
    out.push(part(k, slabOf(pl, z, h, P, 6, 0.6), [pl.x + pl.w / 2, pl.y + pl.d / 2, z + h / 2], P, { lit: l, tone: l ? 'hi' : 'mid' }))
  const cyl = (k: string, cx: number, cy: number, r: number, z: number, h: number, l = lit) =>
    out.push(part(k, cylinder(cx, cy, r, z, h, P, 28, 0.5), [cx, cy, z + h / 2], P, { lit: l, tone: l ? 'hi' : 'mid' }))

  switch (kind) {
    case 'source': {   // a mine: headframe over a shaft, an ore heap beside it
      slab('post-l', { x: x + 10, y: y + 14, w: 4, d: 4, r: 0.5 }, z0, 44)
      slab('post-r', { x: x + 30, y: y + 14, w: 4, d: 4, r: 0.5 }, z0, 44)
      slab('beam', { x: x + 8, y: y + 12, w: 28, d: 8, r: 1 }, z0 + 44, 5)
      cyl('wheel', x + 22, y + 16, 5, z0 + 49, 3)
      slab('collar', { x: x + 14, y: y + 30, w: 16, d: 14, r: 1 }, z0, 4)
      cyl('heap-1', x + 54, y + 40, 15, z0, 6)
      cyl('heap-2', x + 54, y + 40, 10, z0 + 6, 6)
      cyl('heap-3', x + 54, y + 40, 5, z0 + 12, 5)
      break
    }
    case 'process': {  // a furnace with a stack and a feed hopper
      cyl('furnace', x + 30, y + 28, 15, z0, 30)
      cyl('band', x + 30, y + 28, 16, z0 + 12, 3)
      cyl('crown', x + 30, y + 28, 10, z0 + 30, 6)
      cyl('stack', x + 56, y + 16, 4, z0, 54)
      slab('hopper', { x: x + 48, y: y + 38, w: 16, d: 14, r: 1 }, z0, 14)
      break
    }
    case 'company': {  // the factory: a hall, a sawtooth roof, two stacks, a dock
      slab('hall', { x: x + 6, y: y + 10, w: 52, d: 40, r: 1.5 }, z0, 26)
      for (let i = 0; i < 3; i++) slab(`roof-${i}`, { x: x + 9 + i * 16, y: y + 14, w: 13, d: 32, r: 0.5 }, z0 + 26, 7)
      cyl('stack-a', x + 62, y + 18, 4, z0, 56)
      cyl('stack-b', x + 62, y + 34, 3.4, z0, 46)
      slab('dock', { x: x + 14, y: y + 50, w: 30, d: 8, r: 0.5 }, z0, 6)
      break
    }
    case 'channel': {  // a warehouse with crates waiting on the apron
      slab('shed', { x: x + 6, y: y + 8, w: 44, d: 36, r: 1 }, z0, 22)
      slab('eave', { x: x + 4, y: y + 6, w: 48, d: 40, r: 1 }, z0 + 22, 3)
      slab('crate-1', { x: x + 54, y: y + 40, w: 12, d: 12, r: 0.5 }, z0, 10)
      slab('crate-2', { x: x + 54, y: y + 26, w: 12, d: 12, r: 0.5 }, z0, 10)
      slab('crate-3', { x: x + 55, y: y + 41, w: 10, d: 10, r: 0.5 }, z0 + 10, 9)
      break
    }
    case 'customer': { // a small town of uneven blocks
      const blocks: [number, number, number, number][] = [[6, 8, 18, 34], [28, 6, 16, 22], [6, 34, 16, 16], [30, 30, 22, 28], [56, 12, 12, 14], [56, 36, 12, 20]]
      blocks.forEach(([bx, by, s, h], i) => slab(`block-${i}`, { x: x + bx, y: y + by, w: s, d: s, r: 0.8 }, z0, h))
      break
    }
  }
  return out
}

export function buildBench(stages: Stage[]): BenchArt {
  const n = Math.max(stages.length, 1)
  const length = n * PITCH
  const benchPlan: Plan = { x: -14, y: -12, w: length + 28 - (PITCH - PLINTH.w), d: PLINTH.d + 28, r: 4 }
  const P = fitProjection(
    [[benchPlan.x, benchPlan.y, 0], [benchPlan.x + benchPlan.w, benchPlan.y + benchPlan.d, 0],
     [benchPlan.x, benchPlan.y, 90], [benchPlan.x + benchPlan.w, benchPlan.y + benchPlan.d, 90]],
    VIEW.w, VIEW.h, { pad: 28, azimuth: 66, elevation: 28 },
  )

  const bench = [part('bench', slabOf(benchPlan, 0, BENCH_Z, P, 8, 1), [0, 0, 0], P, { halo: true, tone: 'lo' })]
  const feet = [[benchPlan.x + 8, benchPlan.y + 8], [benchPlan.x + benchPlan.w - 8, benchPlan.y + 8],
    [benchPlan.x + 8, benchPlan.y + benchPlan.d - 8], [benchPlan.x + benchPlan.w - 8, benchPlan.y + benchPlan.d - 8]]
    .map(([fx, fy], i) => part(`foot-${i}`, cylinder(fx, fy, 4, -5, 5, P, 20), [fx, fy, -3], P, { tone: 'lo' }))

  // A ruler along the bench's front edge: a tick every 10 units, a major every 50.
  const front = benchPlan.y + benchPlan.d - 4
  const ticks: string[] = []
  for (let tx = benchPlan.x + 10; tx < benchPlan.x + benchPlan.w - 6; tx += 10) {
    const major = Math.round(tx - benchPlan.x) % 50 === 0
    ticks.push(onTop([[tx, front], [tx, front - (major ? 5 : 2.5)]], BENCH_Z, P))
  }

  const stations: StationArt[] = stages.map((st, i) => {
    const x = i * PITCH, y = 0
    const lit = st.kind === 'company'
    const plinthH = lit ? 8 : 6
    const z0 = BENCH_Z + plinthH
    const plinth = part('plinth', slabOf({ x, y, w: PLINTH.w, d: PLINTH.d, r: 3 }, BENCH_Z, plinthH, P, 8, 0.8),
      [x + PLINTH.w / 2, y + PLINTH.d / 2, BENCH_Z], P, { tone: 'mid', halo: true })
    const coins = Array.from({ length: COINS[st.margin] }, (_, c) =>
      part(`coin-${c}`, cylinder(x + 68, y + 56, 5, z0 + c * 2.2, 2, P, 24, 0.3), [x + 68, y + 56, z0 + c * 2.2], P, { tone: 'hi' }))
    const parts = [...machine(st.kind, x, y, z0, P, lit), ...coins].sort((a, b) => a.depth - b.depth)
    const screws: Flat[] = [[x + 4, y + 4], [x + PLINTH.w - 4, y + 4], [x + 4, y + PLINTH.d - 4], [x + PLINTH.w - 4, y + PLINTH.d - 4]]
      .map(([sx, sy]) => iso([sx, sy, z0], P))
    return {
      id: st.id, index: i, kind: st.kind, parts: [plinth, ...parts], screws,
      anchor: iso([x + PLINTH.w / 2, y + PLINTH.d, BENCH_Z], P),
      top: iso([x + PLINTH.w / 2, y + PLINTH.d / 2, z0 + 62], P),
    }
  })

  // Conveyors between neighbours: a low belt, rollers along its edge, goods flowing on top.
  const belts = stages.slice(0, -1).map((_, i) => {
    const x0 = i * PITCH + PLINTH.w, x1 = (i + 1) * PITCH, yb = PLINTH.d / 2 - 6
    const paths = slabOf({ x: x0 - 2, y: yb, w: x1 - x0 + 4, d: 12, r: 1 }, BENCH_Z, 4, P, 4, 0.3)
    const flow = pathOf([iso([x0, yb + 6, BENCH_Z + 4], P), iso([x1, yb + 6, BENCH_Z + 4], P)])
    const rollers: Flat[] = []
    for (let rx = x0 + 4; rx < x1 - 2; rx += 8) rollers.push(iso([rx, yb + 12, BENCH_Z + 2], P))
    return { paths, flow, rollers }
  })

  return { P, bench, feet, belts, stations, ticks: ticks.join('') }
}
