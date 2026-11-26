import type { Brief, CoverageBoardRow } from '@/lib/commandCenter/types'

/**
 * Inline entity mentions in a brief: which analysts and companies its text names, and the
 * colour each one always wears.
 */

export type BriefEntity =
  | { kind: 'analyst'; username: string }
  | { kind: 'company'; coverageId: string; ticker: string; companyName: string | null }

/**
 * Inks that stay legible on the paper background (#F1EEE0) as text, and as a pale tint
 * behind it. Ordered so neighbouring slots are far apart in hue.
 */
const PALETTE = [
  '#B8432F', '#1F6E8C', '#5B8C2A', '#8A4FB0', '#C07A12', '#127A6B', '#B03A78', '#3A5BB8',
  '#7A6A1C', '#A0522D', '#2E7D4F', '#6B4C9A', '#B5541C', '#2B6F9E', '#8C2F4A', '#4F7A1F',
]

/** FNV-1a: a stable hash, so a name gets the same colour in every brief and every session. */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** A company is keyed by its bare symbol, so GRANULES and GRANULES.NS share a colour. */
export const bareSymbol = (ticker: string) => ticker.split('.')[0].toUpperCase()

export function entityColor(e: BriefEntity): string {
  const key = e.kind === 'analyst' ? `a:${e.username.toLowerCase()}` : `c:${bareSymbol(e.ticker)}`
  return PALETTE[hash(key) % PALETTE.length]
}

export type Segment = string | { text: string; entity: BriefEntity }

export interface EntityMatcher {
  split: (text: string) => Segment[]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Builds the matcher for one brief. Analysts come from the brief's own stats (the
 * usernames its bullets credit); companies from the coverage board, so any covered ticker
 * the writer names -- not just the top eight in stats -- links to its logs.
 */
export function entityMatcher(brief: Brief, board: CoverageBoardRow[]): EntityMatcher {
  const lookup = new Map<string, BriefEntity>()

  const analysts = new Set([
    ...Object.keys(brief.stats.by_analyst ?? {}),
    ...(brief.stats.views ?? []).map((v) => v.analyst),
  ])
  analysts.delete('unknown')
  for (const username of analysts) {
    if (username) lookup.set(username, { kind: 'analyst', username })
  }

  for (const b of board) {
    const entity: BriefEntity = { kind: 'company', coverageId: b.id, ticker: b.ticker, companyName: b.company_name }
    if (!lookup.has(b.ticker)) lookup.set(b.ticker, entity)
    // The bare symbol too ("GRANULES"), when it is long enough not to collide with words.
    const bare = bareSymbol(b.ticker)
    if (bare.length >= 3 && !lookup.has(bare)) lookup.set(bare, entity)
  }

  if (lookup.size === 0) return { split: (t) => [t] }

  // Longest first, so GRANULES.NS wins over GRANULES. Case-sensitive: tickers are written
  // in capitals and usernames in lower case, so ordinary words do not match.
  const names = [...lookup.keys()].sort((a, b) => b.length - a.length).map(escape)
  const re = new RegExp(`(?<![\\w.])(${names.join('|')})(?![\\w])`, 'g')

  return {
    split(text) {
      const out: Segment[] = []
      let last = 0
      for (const m of text.matchAll(re)) {
        const at = m.index ?? 0
        if (at > last) out.push(text.slice(last, at))
        out.push({ text: m[0], entity: lookup.get(m[0])! })
        last = at + m[0].length
      }
      if (last < text.length) out.push(text.slice(last))
      return out
    },
  }
}
