/* Ported from the anatomy skill's kit/react/draw.tsx (MIT, (c) 2026 Ryan); trimmed to what Learn uses. */
import type { CSSProperties, ReactNode } from 'react'
import { pathOf, type Flat, type LineTone, type SolidPaths, type Tone } from './kit'

interface SolidProps {
  paths: SolidPaths
  tone?: Tone
  crease?: Tone | 'none'
  halo?: boolean
  lit?: boolean
  flat?: boolean
  inner?: ReactNode
  children?: ReactNode
}

export function Solid({ paths, tone = 'hi', crease = 'faint', halo = false, lit = false, flat = false, inner, children }: SolidProps) {
  return (
    <g className="iso-solid" data-lit={lit ? '' : undefined} data-seamless={paths.seamless ? '' : undefined}>
      {halo ? <path className="iso-halo" d={paths.fill} /> : null}
      <path className="iso-fill" d={paths.fill} />
      {flat ? null : paths.shades.map((d, i) => (d ? <path key={i} className="iso-shade" data-shade={i} d={d} /> : null))}
      {flat ? null : <path className="iso-top" d={paths.top} />}
      {crease === 'none' || !paths.crease ? null : <path className="iso-line iso-crease" data-tone={crease} d={paths.crease} />}
      {crease === 'none' || !paths.bevel ? null : <path className="iso-line iso-bevel" data-tone={crease} d={paths.bevel} />}
      {inner}
      <path className="iso-line iso-edge" data-tone={tone} d={paths.outline} />
      {children}
    </g>
  )
}

export function Line({ d, tone = 'lo', dotted, dashed, flow, free }: { d: string; tone?: LineTone; dotted?: boolean; dashed?: boolean; flow?: boolean; free?: boolean }) {
  if (!d) return null
  return (
    <path className="iso-line" data-tone={tone} data-dotted={dotted ? '' : undefined} data-dashed={dashed ? '' : undefined}
      data-flow={flow ? '' : undefined} data-free={free ? '' : undefined} d={d} />
  )
}

export function Wire({ from, to, via = [], tone = 'lo', flow }: { from: Flat; to: Flat; via?: Flat[]; tone?: LineTone; flow?: boolean }) {
  return (
    <g className="iso-wire" data-tone={tone}>
      <Line d={pathOf([from, ...via, to])} tone={tone} flow={flow} />
      <circle className="iso-wire-end" cx={from[0]} cy={from[1]} r={1.2} />
      <circle className="iso-wire-end" cx={to[0]} cy={to[1]} r={1.2} />
    </g>
  )
}

export function Dots({ points, size = 0.5, tone = 'mid', pulse }: { points: Flat[]; size?: number; tone?: Tone; pulse?: boolean }) {
  return (
    <g className="iso-dots" data-tone={tone}>
      {points.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={size} data-pulse={pulse ? '' : undefined}
          style={pulse ? ({ '--pulse-at': `${(i * 137) % 1600}ms` } as CSSProperties) : undefined} />
      ))}
    </g>
  )
}
