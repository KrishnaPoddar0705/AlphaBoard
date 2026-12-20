import { api } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { EVENT_TYPES } from '@/lib/commandCenter/constants'
import type { Destination } from './registry'
import type { VoiceStock } from './stockMatch'
import { localDate, validateAction, type LlmResult, type RawAction } from './validate'

/**
 * The LLM fallback, for what the fast path could not place (parse.ts). The backend
 * (POST /api/voice/interpret, backend/app/voice.py) returns one action from a fixed
 * list and runs nothing; validate.ts checks it again before the browser acts on it.
 */
const STOCK_LIMIT = 300

export interface InterpretContext {
  destinations: Destination[]
  stocks: VoiceStock[]
  /** Label of the page on screen, so "open the first one" style hints have a frame. */
  screen: string
  /** Heard by the always-on mic: the model may answer `ignore` for room conversation. */
  ambient?: boolean
  /** Section headings of the Thinking Board note on screen, or null when none is open. */
  noteSections?: string[] | null
  sectors?: string[]
  brokers?: string[]
  /** Admins may generate briefs; the backend's brief route checks again. */
  canBrief?: boolean
  /** The transcript answers this question the assistant asked about this earlier command. */
  followUp?: { command: string; question: string }
}

export async function interpret(transcript: string, ctx: InterpretContext, signal?: AbortSignal): Promise<LlmResult> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) {
    return { kind: 'clarify', message: 'Not signed in to the database yet. Reload and try again.' }
  }
  try {
    const body = {
      transcript: transcript.slice(0, 2000),
      today: localDate(),
      screen: ctx.screen,
      ambient: Boolean(ctx.ambient),
      note_open: Boolean(ctx.noteSections),
      note_sections: (ctx.noteSections ?? []).slice(0, 40).map((h) => h.slice(0, 120)),
      sectors: (ctx.sectors ?? []).slice(0, 80),
      brokers: (ctx.brokers ?? []).slice(0, 150).map((b) => b.slice(0, 80)),
      can_brief: Boolean(ctx.canBrief),
      previous_command: ctx.followUp?.command.slice(-2000) ?? '',
      assistant_question: ctx.followUp?.question.slice(0, 300) ?? '',
      destinations: ctx.destinations.map((d) => ({ id: d.id, label: d.label })),
      stocks: ctx.stocks.slice(0, STOCK_LIMIT).map((s) => ({ ticker: s.ticker, name: s.name ?? '' })),
      event_types: EVENT_TYPES.map((t) => ({ id: t.id, label: t.label })),
    }
    // Dev only: what the model is told and what it answered (open the browser console).
    if (import.meta.env.DEV) console.info('[voice] → AI', { ...body, stocks: `${body.stocks.length} stocks`, destinations: `${body.destinations.length} pages` })
    const res = await api.post<{ action: RawAction; model?: string; latency_ms?: number }>('/api/voice/interpret', body, { headers: { Authorization: `Bearer ${session.access_token}` }, signal, timeout: 15_000 })
    const result = validateAction(res.data.action, ctx.destinations, ctx.stocks)
    if (import.meta.env.DEV) console.info(`[voice] ← AI (${res.data.model}, ${res.data.latency_ms} ms)`, res.data.action, '→', result)
    return result
  } catch (err) {
    const e = err as { response?: { status?: number; data?: { detail?: string } } }
    const status = e.response?.status
    if (status === 401) return { kind: 'clarify', message: 'Your session expired. Reload the page.' }
    if (status === 429) return { kind: 'clarify', message: 'Too many voice commands in a minute. Give it a moment.' }
    if (status === 503) return { kind: 'clarify', message: e.response?.data?.detail || 'Voice commands are not configured.' }
    throw new Error(e.response ? 'The voice service failed. Try again.' : 'Could not reach the AlphaBoard voice service.')
  }
}
