import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { api, createRecommendation, createWatchlistItem, getPrice, searchStocks } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { ccKeys, useAddCoverage } from '@/hooks/commandCenter/useCoverage'
import { useCommandCenterSession } from '@/hooks/commandCenter/useCommandCenterSession'
import { useCreateBoard } from '@/hooks/commandCenter/useBoards'
import { useSaveContact } from '@/hooks/commandCenter/useContacts'
import { useRunForensics } from '@/hooks/commandCenter/useForensics'
import { listBrokers, listContacts } from '@/lib/commandCenter/api'
import { canonicalSector } from '@/lib/commandCenter/sectors'
import { STARTER_DOC, starterTitle } from '@/lib/commandCenter/boardTypes'
import { matchStock, normalizeText, type VoiceStock } from '@/lib/voice/stockMatch'
import { queueWrite, writeToNote } from '@/lib/voice/noteBridge'
import type { LogEntryDraft } from '@/lib/voice/validate'
import { marketOf, pendingQuestion, shortTicker, type Pending, type ResolvedStock, type WriteRequest } from '@/lib/voice/writes'

export interface Outcome {
  message: string
  pending?: Pending
  error?: boolean
}

const fail = (message: string): Outcome => ({ message, error: true })
const ask = (pending: Pending): Outcome => ({ message: pendingQuestion(pending), pending })

/**
 * Voice writes beyond the log entry (useVoiceActions keeps that one). `prepare` turns
 * what the LLM asked for into a Pending resolved against real data -- a ticker from
 * coverage or the market search, a live price, a canonical sector -- and changes
 * nothing. `run` saves it, through the same hooks and API calls the screens use, and only
 * after the user confirmed. Writing into an open note runs at once, like typing.
 */
export function useVoiceWrites() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { userId } = useCommandCenterSession()
  const createBoard = useCreateBoard()
  const addCoverage = useAddCoverage()
  const saveContact = useSaveContact()
  const runForensics = useRunForensics()

  /** Covered first (exact symbol), otherwise the market search's top hit. */
  const resolveStock = useCallback(async (query: string, stocks: VoiceStock[]): Promise<ResolvedStock | null> => {
    const m = matchStock(query, stocks)
    if (m && m.score >= 50) return { symbol: m.stock.ticker, name: m.stock.name ?? '', market: marketOf(m.stock.ticker), coverageId: m.stock.coverageId }
    const hits = await searchStocks(query).catch(() => []) as Array<{ symbol: string; name: string; market: string }>
    const top = Array.isArray(hits) ? hits[0] : null
    return top ? { symbol: top.symbol, name: top.name, market: marketOf(top.symbol, top.market) } : null
  }, [])

  const covered = (query: string, stocks: VoiceStock[]): VoiceStock | null => {
    const m = matchStock(query, stocks)
    return m && m.score >= 50 && m.stock.coverageId ? m.stock : null
  }

  const prepare = useCallback(async (req: WriteRequest, stocks: VoiceStock[]): Promise<Outcome> => {
    switch (req.kind) {
      case 'note_write': {
        const r = writeToNote(req.text, req.style, req.section)
        return r.ok ? { message: `Added ${r.where}` } : fail(r.reason)
      }
      case 'generate_brief':
        return ask({ kind: 'generate_brief', briefKind: req.briefKind })
      case 'new_note':
      case 'add_contact':
      case 'run_forensics': {
        const stock = covered(req.stock, stocks)
        if (!stock) return fail(`${req.stock} isn't in your coverage.`)
        if (req.kind === 'new_note') return ask({ kind: 'new_note', stock, text: req.text })
        if (req.kind === 'run_forensics') return ask({ kind: 'run_forensics', stock })
        return ask({ kind: 'add_contact', stock, name: req.name, designation: req.designation, email: req.email, phone: req.phone })
      }
      default:
        break
    }
    const stock = await resolveStock(req.stock, stocks)
    if (!stock) return fail(`Couldn't find a stock called ${req.stock}.`)
    if (req.kind === 'add_watchlist') return ask({ kind: 'add_watchlist', stock })
    if (req.kind === 'add_coverage') {
      if (stock.coverageId) return fail(`${shortTicker(stock.symbol)} is already in coverage.`)
      const known = Array.from(new Set(stocks.map((s) => s.sector).filter((x): x is string => !!x)))
      if (!req.sector) return fail(`Which sector is ${shortTicker(stock.symbol)} in?`)
      return ask({ kind: 'add_coverage', stock, sector: canonicalSector(req.sector, known) })
    }
    // add_recommendation: the spoken price, or the live one, shown on the card first.
    let price = req.entryPrice
    if (!price) {
      const quote = await getPrice(stock.symbol).catch(() => null) as { price?: number | null } | null
      price = quote?.price && quote.price > 0 ? Number(quote.price) : null
    }
    if (!price) return fail(`Couldn't get a live price for ${shortTicker(stock.symbol)}. What entry price?`)
    return ask({ kind: 'add_recommendation', stock, action: req.action, entryPrice: price, livePrice: !req.entryPrice, thesis: req.thesis })
  }, [resolveStock])

  /** Matches the broker and contacts said to saved ones; unknown names are shown, not saved. */
  const prepareLog = useCallback(async (draft: LogEntryDraft): Promise<LogEntryDraft> => {
    const out: LogEntryDraft = { ...draft, contacts: [], unmatchedContacts: [] }
    if (draft.brokerName) {
      const brokers = await qc.ensureQueryData({ queryKey: ccKeys.brokers(), queryFn: listBrokers }).catch(() => [])
      const want = normalizeText(draft.brokerName)
      const hit = brokers.find((b) => normalizeText(b.name) === want) ?? brokers.find((b) => normalizeText(b.name).includes(want))
      out.brokerId = hit?.id ?? null
      out.brokerName = hit?.name ?? `${draft.brokerName} (not found, not saved)`
    }
    if (draft.contactNames.length && draft.stock.coverageId) {
      const saved = await listContacts(draft.stock.coverageId).catch(() => [])
      for (const name of draft.contactNames) {
        const want = normalizeText(name)
        const hit = saved.find((c) => normalizeText(c.name) === want) ?? saved.find((c) => normalizeText(c.name).split(' ').includes(want))
        if (hit) out.contacts!.push({ id: hit.id, name: hit.name })
        else out.unmatchedContacts!.push(name)
      }
    }
    return out
  }, [qc])

  const run = useCallback(async (p: Exclude<Pending, { kind: 'log_entry' }>): Promise<Outcome> => {
    try {
      switch (p.kind) {
        case 'new_note': {
          const board = await createBoard.mutateAsync({
            coverage_id: p.stock.coverageId!, title: starterTitle(p.stock.ticker), doc: STARTER_DOC,
          })
          if (p.text) queueWrite(board.id, p.text, 'paragraph', 'Thesis')
          navigate(`/command-center?view=thinking&note=${board.id}`)
          return { message: 'Note created' }
        }
        case 'add_recommendation':
        case 'add_watchlist': {
          if (!userId) return fail('Not signed in to the database yet. Reload and try again.')
          const benchmark = p.stock.market === 'US' ? '^GSPC' : '^NSEI'
          if (p.kind === 'add_watchlist') {
            await createWatchlistItem({ ticker: p.stock.symbol.toUpperCase(), action: 'WATCH', entry_price: null, thesis: null,
              benchmark_ticker: benchmark, status: 'WATCHLIST', images: null }, userId)
            toast.success(`${shortTicker(p.stock.symbol)} added to your watchlist`)
            return { message: 'Added to watchlist' }
          }
          // Same payload as AddRecommendationModal; the backend owns everything after this.
          await createRecommendation({ ticker: p.stock.symbol.toUpperCase(), action: p.action, entry_price: p.entryPrice,
            thesis: p.thesis || null, benchmark_ticker: benchmark, status: 'OPEN', images: null,
            target_irr: null, timeframe_start_months: null, timeframe_end_months: null }, userId)
          toast.success(`${p.action} ${shortTicker(p.stock.symbol)} recommendation added`)
          return { message: 'Recommendation added' }
        }
        case 'add_coverage':
          await addCoverage.mutateAsync({ ticker: p.stock.symbol, company_name: p.stock.name, market: p.stock.market, sector: p.sector })
          return { message: 'Added to coverage' }
        case 'add_contact':
          await saveContact.mutateAsync({ values: { coverage_id: p.stock.coverageId!, name: p.name, designation: p.designation,
            email: p.email || undefined, phone: p.phone || undefined } })
          return { message: 'Contact saved' }
        case 'run_forensics':
          await runForensics.mutateAsync(p.stock.coverageId!)
          navigate('/command-center?view=forensics')
          return { message: 'Forensics started' }
        case 'generate_brief': {
          const { data: { session } } = await supabase.auth.getSession()
          if (!session?.access_token) return fail('Not signed in yet.')
          await api.post('/api/command-center/briefs/generate', { kind: p.briefKind }, {
            headers: { Authorization: `Bearer ${session.access_token}` },
          })
          return { message: 'Brief started' }
        }
      }
    } catch (err) {
      const e = err as { response?: { status?: number; data?: { detail?: string } }; message?: string }
      if (e.response?.status === 403) return fail("You don't have permission to do that.")
      return fail(e.response?.data?.detail || e.message || "Couldn't save that.")
    }
  }, [addCoverage, createBoard, navigate, runForensics, saveContact, userId])

  return { prepare, prepareLog, run }
}
