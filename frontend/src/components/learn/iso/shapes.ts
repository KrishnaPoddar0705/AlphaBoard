/**
 * Shapes the ported kit lacks, built the kit's way (fill, four side tones, lighter top,
 * outline): a frustum (heaps, hoppers, chimneys, cooling towers, tree crowns), a drum lying
 * along x or y (coils, rollers, logs, tankers) and a ball (spherical tanks).
 */
import { cameraOf, convexHull, iso, pathOf, SHADES, towardViewer, type Flat, type Point3, type Projection, type SolidPaths } from './kit'

const TAU = Math.PI * 2

/** An upright truncated cone: radius r0 at z, r1 at z + h (r1 = 0 is a cone). */
export function frustum(cx: number, cy: number, r0: number, r1: number, z: number, h: number, P: Projection, steps = 32): SolidPaths {
  const [vx, vy] = towardViewer(P)
  const { sinA, cosA } = cameraOf(P)
  const ang = Array.from({ length: steps }, (_, i) => (i / steps) * TAU)
  const bottom = ang.map((a) => iso([cx + r0 * Math.cos(a), cy + r0 * Math.sin(a), z], P))
  const top = ang.map((a) => iso([cx + r1 * Math.cos(a), cy + r1 * Math.sin(a), z + h], P))
  const facing = ang.map((a) => Math.cos(a + Math.PI / steps) * vx + Math.sin(a + Math.PI / steps) * vy > 0)
  const buckets: string[][] = Array.from({ length: SHADES }, () => [])
  for (let i = 0; i < steps; i++) {
    if (!facing[i]) continue
    const j = (i + 1) % steps
    const mid = ang[i] + Math.PI / steps
    const lit = (Math.cos(mid) * -sinA + Math.sin(mid) * cosA + 1) / 2
    buckets[Math.min(SHADES - 1, Math.floor(lit * SHADES))].push(pathOf([top[i], top[j], bottom[j], bottom[i]], true))
  }
  const hull = convexHull([...top, ...bottom])
  return {
    fill: pathOf(hull, true),
    outline: pathOf(hull, true),
    crease: r1 > 0.3 ? pathOf(top, true) : '',
    top: r1 > 0.3 ? pathOf(top, true) : '',
    shades: buckets.map((b) => b.join('')),
  }
}

/** A cylinder lying along x or y, its middle at c; the end facing the viewer is the cap. */
export function drum(c: Point3, r: number, length: number, axis: 'x' | 'y', P: Projection, steps = 28): SolidPaths {
  const ring = (along: number) => Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * TAU
    const u = r * Math.cos(a), w = r * Math.sin(a)
    const p: Point3 = axis === 'x' ? [c[0] + along, c[1] + u, c[2] + w] : [c[0] + u, c[1] + along, c[2] + w]
    return iso(p, P)
  })
  const [vx, vy] = towardViewer(P)
  // The end that faces the viewer is drawn as the cap.
  const nearSign = (axis === 'x' ? vx : vy) >= 0 ? 1 : -1
  const near = ring((nearSign * length) / 2), far = ring((-nearSign * length) / 2)
  const hull = convexHull([...near, ...far])
  // Lower half of the barrel in shade: the side away from the light.
  const lower = convexHull([...near.filter((_, i) => Math.sin((i / steps) * TAU) < 0.15), ...far.filter((_, i) => Math.sin((i / steps) * TAU) < 0.15)])
  return {
    fill: pathOf(hull, true),
    outline: `${pathOf(hull, true)}${pathOf(near, true)}`,
    crease: '',
    top: pathOf(near, true),
    shades: ['', '', pathOf(lower, true), ''],
  }
}

/** A ball: a disc in screen space with its lower-right crescent in shade. */
export function ball(c: Point3, r: number, P: Projection, steps = 36): SolidPaths {
  const [x, y] = iso(c, P)
  const k = cameraOf(P).k
  const R = r * k
  const disc = Array.from({ length: steps }, (_, i) => [x + R * Math.cos((i / steps) * TAU), y + R * Math.sin((i / steps) * TAU)] as Flat)
  const shade = Array.from({ length: steps / 2 + 1 }, (_, i) => {
    const a = -0.35 + (i / (steps / 2)) * Math.PI
    return [x + R * Math.cos(a), y + R * Math.sin(a)] as Flat
  })
  const inner = Array.from({ length: steps / 2 + 1 }, (_, i) => {
    const a = Math.PI - 0.35 - (i / (steps / 2)) * Math.PI
    return [x + R * 0.55 * Math.cos(a) + R * 0.25, y + R * 0.75 * Math.sin(a) + R * 0.1] as Flat
  })
  return { fill: pathOf(disc, true), outline: pathOf(disc, true), crease: '', top: '', shades: ['', '', pathOf([...shade, ...inner], true), ''] }
}
