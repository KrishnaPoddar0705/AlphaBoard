import type { CheckStatus } from '@/lib/commandCenter/forensics'

/** Colours and formatting shared by the Forensics components (kept out of the .tsx files for Fast Refresh). */

export const STATUS_COLOR: Record<CheckStatus, string> = {
  CRITICAL: '#7A1F14',
  RED: '#B23B2A',
  AMBER: '#C0841A',
  GREEN: '#2F8F5B',
  NOT_TESTABLE: '#A39D90',
  NOT_APPLICABLE: '#C9C1AF',
}

export function scoreColor(score: number | null): string {
  if (score === null) return '#A39D90'
  return score >= 55 ? '#B23B2A' : score >= 35 ? '#C0841A' : score >= 20 ? '#8B857A' : '#2F8F5B'
}

export function fmtDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10)
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) })
}
