import type { ContactDesignation } from '@/lib/commandCenter/types'
import type { NoteStyle } from './noteBridge'
import type { LogEntryDraft } from './validate'
import type { VoiceStock } from './stockMatch'

/**
 * Voice writes, in two stages:
 * - WriteRequest: what the LLM asked for, checked by validate.ts but not yet resolved
 *   (a spoken company name, not a ticker; contact names, not ids).
 * - Pending: resolved against real data (useVoiceWrites.prepare), shown on the confirm
 *   card, and saved only on Confirm (useVoiceWrites.run).
 * Writing into an open note is the exception: it goes straight into the editor, like
 * typing, and "undo that" takes it back.
 */
export type WriteRequest =
  | { kind: 'note_write'; text: string; style: NoteStyle; section?: string }
  | { kind: 'new_note'; stock: string; text?: string }
  | { kind: 'add_recommendation'; stock: string; action: 'BUY' | 'SELL'; entryPrice: number | null; thesis: string }
  | { kind: 'add_watchlist'; stock: string }
  | { kind: 'add_coverage'; stock: string; sector: string }
  | { kind: 'add_contact'; stock: string; name: string; designation: ContactDesignation; email: string; phone: string }
  | { kind: 'run_forensics'; stock: string }
  | { kind: 'generate_brief'; briefKind: 'daily' | 'weekly' }

/** A stock as the market search knows it; `coverageId` when it is covered. */
export interface ResolvedStock {
  symbol: string
  name: string
  market: string
  coverageId?: string
}

export type Pending =
  | { kind: 'log_entry'; draft: LogEntryDraft }
  | { kind: 'new_note'; stock: VoiceStock; text?: string }
  /** `livePrice`: no price was said, so the current market price is the entry. */
  | { kind: 'add_recommendation'; stock: ResolvedStock; action: 'BUY' | 'SELL'; entryPrice: number; livePrice: boolean; thesis: string }
  | { kind: 'add_watchlist'; stock: ResolvedStock }
  | { kind: 'add_coverage'; stock: ResolvedStock; sector: string }
  | { kind: 'add_contact'; stock: VoiceStock; name: string; designation: ContactDesignation; email: string; phone: string }
  | { kind: 'run_forensics'; stock: VoiceStock }
  | { kind: 'generate_brief'; briefKind: 'daily' | 'weekly' }

export const shortTicker = (t: string) => t.replace(/\.(NS|BO)$/i, '')

/** India unless the search said otherwise; covered tickers carry their exchange suffix. */
export function marketOf(symbol: string, market?: string | null): string {
  if (market) return market
  return /\.(NS|BO)$/i.test(symbol) ? 'IN' : 'US'
}

/** The question asked out loud before a save. */
export function pendingQuestion(p: Pending): string {
  switch (p.kind) {
    case 'log_entry': return `Log this for ${shortTicker(p.draft.stock.ticker)}?`
    case 'new_note': return `Start a Thinking Board note for ${shortTicker(p.stock.ticker)}?`
    case 'add_recommendation': return `${p.action === 'BUY' ? 'Buy' : 'Sell'} ${shortTicker(p.stock.symbol)} at ${p.entryPrice}?`
    case 'add_watchlist': return `Add ${shortTicker(p.stock.symbol)} to your watchlist?`
    case 'add_coverage': return `Add ${shortTicker(p.stock.symbol)} to coverage?`
    case 'add_contact': return `Save ${p.name} as a contact for ${shortTicker(p.stock.ticker)}?`
    case 'run_forensics': return `Run forensics on ${shortTicker(p.stock.ticker)}?`
    case 'generate_brief': return `Generate the ${p.briefKind} brief now?`
  }
}

/** Label/value rows for the confirm card (the log entry has its own richer preview). */
export function pendingRows(p: Exclude<Pending, { kind: 'log_entry' }>): Array<[string, string]> {
  const stockRow = (s: ResolvedStock): [string, string] => ['Stock', `${shortTicker(s.symbol)}${s.name ? ` · ${s.name}` : ''}`]
  const covered = (s: VoiceStock): [string, string] => ['Stock', `${shortTicker(s.ticker)}${s.name ? ` · ${s.name}` : ''}`]
  switch (p.kind) {
    case 'new_note':
      return [['Action', 'New Thinking Board note'], covered(p.stock), ...(p.text ? [['Thesis', p.text] as [string, string]] : [])]
    case 'add_recommendation':
      return [['Action', `New ${p.action} recommendation`], stockRow(p.stock), ['Entry', `${p.entryPrice}${p.livePrice ? ' (current price)' : ''}`],
        ...(p.thesis ? [['Thesis', p.thesis] as [string, string]] : [])]
    case 'add_watchlist':
      return [['Action', 'Add to watchlist'], stockRow(p.stock)]
    case 'add_coverage':
      return [['Action', 'Add to coverage'], stockRow(p.stock), ['Sector', p.sector]]
    case 'add_contact':
      return [['Action', 'New contact'], covered(p.stock), ['Name', p.name], ['Role', p.designation],
        ...(p.email ? [['Email', p.email] as [string, string]] : []), ...(p.phone ? [['Phone', p.phone] as [string, string]] : [])]
    case 'run_forensics':
      return [['Action', 'Run forensics'], covered(p.stock)]
    case 'generate_brief':
      return [['Action', `Generate the ${p.briefKind} brief`]]
  }
}
