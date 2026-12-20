/**
 * Matches a spoken stock reference ("TCS", "t c s", "tata consultancy", "infosys") to a
 * covered stock. Runs in the browser on every command, so it is plain string work over
 * the coverage list the app already has -- no network.
 */
export interface VoiceStock {
  ticker: string
  name: string | null
  coverageId?: string
  /** Covered stocks only: the desk's sector, so voice can reuse the sector list. */
  sector?: string | null
}

const NAME_FILLER = new Set([
  'limited', 'ltd', 'inc', 'corp', 'corporation', 'company', 'co', 'plc', 'the', 'and', 'of', 'india',
])

/** Lower-case, "&" -> "and", punctuation to spaces, single spaces. */
export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** "TCS.NS" -> "tcs", "M&M.NS" -> "mm": exchange suffix and symbols dropped. */
export function tickerBase(ticker: string): string {
  return ticker.toLowerCase().replace(/\.(ns|bo|bse|nse)$/, '').replace(/[^a-z0-9]/g, '')
}

/**
 * Speech recognition spells acronyms out ("t c s", "h d f c bank"). Runs of single
 * letters are joined back together so they can meet a ticker.
 */
export function joinSpelledLetters(s: string): string {
  return s.replace(/\b(?:[a-z0-9] ){1,}[a-z0-9]\b/g, (m) => m.replace(/ /g, ''))
}

function nameTokens(name: string): string[] {
  return normalizeText(name).split(' ').filter((t) => t && !NAME_FILLER.has(t))
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = tmp
    }
  }
  return prev[b.length]
}

/** 0 (no match) to 100 (exact ticker). */
export function scoreStock(query: string, stock: VoiceStock): number {
  const q = joinSpelledLetters(normalizeText(query))
  if (!q) return 0
  const compact = q.replace(/ /g, '')
  const base = tickerBase(stock.ticker)
  if (compact === base || tickerBase(query.trim()) === base) return 100

  const tokens = stock.name ? nameTokens(stock.name) : []
  const name = tokens.join(' ')
  if (name && q === name) return 95
  if (name && name.startsWith(q + ' ')) return 85
  const qTokens = q.split(' ').filter((t) => !NAME_FILLER.has(t))
  if (qTokens.length > 0 && tokens.length > 0 && qTokens.every((t) => tokens.includes(t))) {
    // "infosys" against "infosys"; "reliance" against "reliance industries".
    return qTokens[0] === tokens[0] ? 80 : 65
  }
  // A ticker misheard by one letter ("tsc"), only for tickers long enough to be distinct.
  if (base.length >= 4 && editDistance(compact, base) === 1) return 55
  if (tokens[0] && tokens[0].length >= 5 && editDistance(qTokens[0] ?? '', tokens[0]) === 1) return 50
  return 0
}

export interface StockMatch {
  stock: VoiceStock
  score: number
}

/** The best match, or null when nothing scores or two names tie at the top. */
export function matchStock(query: string, stocks: VoiceStock[]): StockMatch | null {
  let best: StockMatch | null = null
  let tie = false
  for (const stock of stocks) {
    const score = scoreStock(query, stock)
    if (score === 0) continue
    if (!best || score > best.score) { best = { stock, score }; tie = false }
    else if (score === best.score && tickerBase(stock.ticker) !== tickerBase(best.stock.ticker)) tie = true
  }
  return best && !tie ? best : null
}
