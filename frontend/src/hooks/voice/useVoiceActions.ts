import { useCallback, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSearch } from '@/contexts/SearchContext'
import { usePaperPortfolio } from '@/contexts/PaperPortfolioContext'
import { ccKeys } from '@/hooks/commandCenter/useCoverage'
import { useCommandCenterSession } from '@/hooks/commandCenter/useCommandCenterSession'
import { useCreateEvent } from '@/hooks/commandCenter/useCommandCenterEvents'
import { listCoverageBoard } from '@/lib/commandCenter/api'
import { listBoardTree } from '@/lib/commandCenter/boards'
import { EVENT_TYPES } from '@/lib/commandCenter/constants'
import { availableDestinations, type Destination } from '@/lib/voice/registry'
import type { Intent } from '@/lib/voice/parse'
import type { VoiceStock } from '@/lib/voice/stockMatch'
import { activeNote, undoInNote, writeToNote } from '@/lib/voice/noteBridge'
import { type Pending } from '@/lib/voice/writes'
import { ghost } from '@/lib/voice/agent/ghost'
import { ghostClick } from '@/lib/voice/agent/perform'
import { isVisible } from '@/lib/voice/agent/snapshot'
import { useVoiceWrites, type Outcome } from './useVoiceWrites'

/**
 * Runs voice intents in the browser, as the signed-in user: navigation through React
 * Router, writes through the same Command Center hooks the screens use (so RLS, cache
 * invalidation and analytics behave exactly as a click would). Writes are never run
 * from here directly -- an intent that writes returns a `pending` for the caller to
 * confirm, and only `runPending` saves.
 */
export type { Pending, Outcome }

export const HELP_TEXT =
  'Try "open TCS", "go to recommendations", "log a call with Infosys IR today, margins steady, neutral", ' +
  '"buy ITC at 450, FMCG margins", "add HDFC Bank to my watchlist", or in a note "add a bullet: margins expanding" and "start dictating".'

const shortTicker = (t: string) => t.replace(/\.(NS|BO)$/i, '')

/** The sidebar (or any visible) link to `path`, for the ghost cursor to click. */
function visibleLink(path: string): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))
    .find((a) => a.getAttribute('href') === path && isVisible(a)) ?? null
}

export function useVoiceActions() {
  const navigate = useNavigate()
  const location = useLocation()
  const qc = useQueryClient()
  const { setSearchQuery } = useSearch()
  const { paperPortfolioEnabled } = usePaperPortfolio()
  const { ready, userId, role } = useCommandCenterSession()
  const createEvent = useCreateEvent()
  const writes = useVoiceWrites()

  const destinations = useMemo(
    () => availableDestinations({ paperPortfolioEnabled, role, isDev: import.meta.env.DEV }),
    [paperPortfolioEnabled, role],
  )

  const view = location.pathname === '/command-center' ? new URLSearchParams(location.search).get('view') ?? 'home' : null
  const screen = useMemo(() => {
    const here = destinations.find((d: Destination) =>
      view ? d.id === `cc:${view}` : location.pathname === d.path)
    return here?.label ?? location.pathname
  }, [destinations, view, location.pathname])

  /** Covered stocks, from the cache the Command Center already fills; fetched once if cold. */
  const loadStocks = useCallback(async (): Promise<VoiceStock[]> => {
    if (!ready) return []
    try {
      const rows = await qc.ensureQueryData({ queryKey: ccKeys.board(), queryFn: listCoverageBoard })
      return rows.map((r) => ({ ticker: r.ticker, name: r.company_name, coverageId: r.id, sector: r.sector }))
    } catch {
      return []
    }
  }, [qc, ready])

  /** Warms the stock list while the user is still speaking. */
  const prefetch = useCallback(() => {
    if (ready) void qc.prefetchQuery({ queryKey: ccKeys.board(), queryFn: listCoverageBoard, staleTime: 30_000 })
  }, [qc, ready])

  const openStock = useCallback(async (stock: VoiceStock, surface?: 'thinking' | 'coverage'): Promise<Outcome> => {
    const name = shortTicker(stock.ticker)
    const toBoard = surface === 'thinking' || (!surface && view === 'thinking')
    if (toBoard && stock.coverageId) {
      const tree = await qc.ensureQueryData({ queryKey: ccKeys.boardTree(), queryFn: listBoardTree }).catch(() => null)
      // Listed newest first (listBoardTree orders by updated_at).
      const note = tree?.boards.find((b) => b.coverage_id === stock.coverageId)
      if (note) {
        navigate(`/command-center?view=thinking&note=${note.id}`)
        return { message: `Opening ${name} on the Thinking Board` }
      }
      return { message: `${name} has no Thinking Board note yet. Start one?`, pending: { kind: 'new_note', stock } }
    }
    navigate(`/command-center/stock/${encodeURIComponent(stock.ticker)}`)
    return { message: `Opening ${name}` }
  }, [navigate, qc, view])

  const runIntent = useCallback(async (intent: Intent): Promise<Outcome> => {
    switch (intent.kind) {
      case 'navigate': {
        // Like a person would: the cursor goes to the link on screen and clicks it.
        const link = visibleLink(intent.destination.path)
        if (link) {
          await ghostClick(link, `Opening ${intent.destination.label}`)
          ghost.rest()
        } else navigate(intent.destination.path)
        return { message: `Opening ${intent.destination.label}` }
      }
      case 'open_stock':
        return openStock(intent.stock, intent.surface)
      case 'open_ticker':
        navigate(`/stock/${encodeURIComponent(intent.ticker)}`)
        return { message: `Opening ${intent.ticker}` }
      case 'new_note':
        if (intent.stock) {
          return { message: `Start a Thinking Board note for ${shortTicker(intent.stock.ticker)}?`, pending: { kind: 'new_note', stock: intent.stock } }
        }
        navigate('/command-center?view=thinking&new=pick')
        return { message: 'Pick a stock for the new note' }
      case 'search_stock':
        setSearchQuery(intent.query)
        return { message: `Searching for ${intent.query}` }
      case 'back':
        navigate(-1)
        return { message: 'Back' }
      case 'forward':
        navigate(1)
        return { message: 'Forward' }
      case 'help':
        return { message: HELP_TEXT }
      case 'note_write': {
        const r = writeToNote(intent.text, intent.style)
        return r.ok ? { message: `Added ${r.where}` } : { message: r.reason, error: true }
      }
      case 'ask_memory':
        navigate(`/research?ask=${encodeURIComponent(intent.question)}`)
        return { message: 'Asking Institutional Memory' }
      case 'search_memory':
        navigate(`/research?search=${encodeURIComponent(intent.query)}`)
        return { message: `Searching the library for ${intent.query}` }
      case 'undo':
        return undoInNote() ? { message: 'Undone' } : { message: 'Nothing to undo here.', error: true }
      case 'dictate_start':
      case 'dictate_stop':
        // The assistant handles dictation mode itself; reaching here means no note is open.
        return activeNote() ? { message: 'OK' } : { message: 'Open a Thinking Board note first.', error: true }
      case 'confirm':
      case 'cancel':
        return { message: 'Nothing to confirm.' }
      case 'llm':
        return { message: "Sorry, I didn't understand.", error: true }
    }
  }, [navigate, openStock, setSearchQuery])

  const runPending = useCallback(async (pending: Pending): Promise<Outcome> => {
    if (!ready || !userId) return { message: 'Not signed in to the database yet. Reload and try again.', error: true }
    if (pending.kind !== 'log_entry') return writes.run(pending)
    const d = pending.draft
    const type = EVENT_TYPES.find((t) => t.id === d.typeId) ?? EVENT_TYPES[EVENT_TYPES.length - 1]
    try {
      await createEvent.mutateAsync({
        id: crypto.randomUUID(),
        coverage_id: d.stock.coverageId!,
        kind: type.kind,
        subtype: type.subtype,
        title: d.title,
        event_date: d.date,
        is_scheduled: d.isScheduled,
        // Same rule as the Log sheet: a scheduled item cannot have been attended yet.
        attendance: d.isScheduled ? 'na' : type.wantsAttendance ? 'yes' : 'na',
        kta: d.kta || null,
        thesis_impact: d.thesisImpact,
        period_label: d.periodLabel,
        broker_id: d.brokerId ?? null,
        open_questions: d.openQuestions,
        analyst_id: userId,
        contact_ids: (d.contacts ?? []).map((c) => c.id),
        attachments: [],
      })
    } catch {
      // useCreateEvent has already shown the reason in a toast.
      return { message: 'Could not save the entry.', error: true }
    }
    return { message: d.isScheduled ? 'Added to the calendar' : 'Logged' }
  }, [createEvent, ready, userId, writes])

  return {
    destinations, screen, loadStocks, prefetch, runIntent, runPending,
    prepareWrite: writes.prepare, prepareLog: writes.prepareLog, canBrief: role === 'admin',
  }
}
