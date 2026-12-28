import logos from '@/data/learnLogos.json'
import type { LearnListing } from './learn'

/** The code before the exchange: "M&M.NS" is M&M. */
export const codeOf = (symbol: string) => symbol.replace(/\.(NS|BO)$/, '')
export const shortName = (c: LearnListing) => (c.name ?? codeOf(c.symbol)).replace(/\s+(Limited|Ltd\.?)$/i, '')

/** Companies with a logo in public/logos, in the index's own order: largest first. */
const RANK = new Map((logos as string[]).map((c, i) => [c, i]))
export const logoOf = (symbol: string) => (RANK.has(codeOf(symbol)) ? `/logos/${codeOf(symbol).replace(/[^A-Z0-9-]/g, '_')}.webp` : null)
export const largest = (companies: LearnListing[], n: number) => companies.filter((c) => RANK.has(codeOf(c.symbol)))
  .sort((a, b) => RANK.get(codeOf(a.symbol))! - RANK.get(codeOf(b.symbol))!).slice(0, n)

/** By name, ticker or sector; what starts with the words comes before what only contains them. */
export function findCompanies(companies: LearnListing[], text: string, limit = 8): LearnListing[] {
  const want = text.trim().toLowerCase()
  if (!want) return []
  const rank = (c: LearnListing) => {
    const name = (c.name ?? '').toLowerCase(), code = codeOf(c.symbol).toLowerCase()
    if (code === want) return 0
    if (name.startsWith(want) || code.startsWith(want)) return 1
    if (name.includes(` ${want}`)) return 2
    if (name.includes(want) || code.includes(want)) return 3
    return (c.sector ?? '').toLowerCase().includes(want) ? 4 : 9
  }
  return companies.map((c) => [rank(c), c] as const).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).map(([, c]) => c).slice(0, limit)
}
