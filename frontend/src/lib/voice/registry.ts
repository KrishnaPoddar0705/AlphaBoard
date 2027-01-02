import type { View } from '@/components/command-center/shared/CommandCenterChrome'
import type { OrgRole } from '@/hooks/useOrganization'

/**
 * Every place the voice assistant can take you, in one list.
 *
 * Built from the routes in App.tsx and the Command Center views (`?view=`). Two guards
 * keep it from drifting:
 *   - COMMAND_CENTER_VIEWS is typed against `View`, so adding a view there without a
 *     voice entry is a type error;
 *   - registry.test.ts reads App.tsx and fails when a static route is neither listed
 *     here nor named in NOT_VOICE_ROUTES.
 *
 * Aliases are lower-case phrases as speech recognition writes them ("matrix", "the
 * calendar"). The parser strips filler ("the", "page", "please") first, so aliases only
 * need the distinctive words.
 */
export interface Destination {
  id: string
  label: string
  path: string
  aliases: string[]
  /** Hidden when the organization has turned the paper portfolio off. */
  paperPortfolio?: boolean
  /** Only offered to these organization roles (the route guards the same way). */
  roles?: OrgRole[]
  /** Dev-only views (import.meta.env.DEV). */
  devOnly?: boolean
}

type ViewEntry = { label: string; aliases: string[]; devOnly?: boolean }

/** One entry per Command Center view. Typed against View so a new view must be added here. */
const COMMAND_CENTER_VIEWS = {
  home: { label: 'Today', aliases: ['today', 'home', 'command center', 'command centre', 'dashboard', 'home screen'] },
  news: { label: 'Newsflow', aliases: ['newsflow', 'news flow', 'news', 'latest news', 'news feed', 'stock news', 'market news'] },
  forecast: { label: 'Forecast', aliases: ['forecast', 'forecasts', 'promise score', 'management promises', 'promise ledger', 'earnings forecast'] },
  forensics: { label: 'Forensics', aliases: ['forensics', 'forensic', 'forensic reports', 'forensics report'] },
  learn: { label: 'Learn', aliases: ['learn', 'learning', 'company anatomy', 'value chain', 'cost teardown', 'teardown'] },
  board: { label: 'Coverage', aliases: ['coverage', 'coverage board', 'stocks we cover', 'covered stocks'] },
  matrix: { label: 'Matrix', aliases: ['matrix', 'coverage matrix', 'tracker'] },
  thinking: { label: 'Thinking Board', aliases: ['thinking board', 'thinking', 'board notes', 'notes', 'thinking boards'] },
  calendar: { label: 'Calendar', aliases: ['calendar', 'schedule', 'upcoming'] },
  activity: { label: 'Activity', aliases: ['activity', 'activity feed', 'activity log', 'log', 'feed', 'research log'] },
  diagnostics: { label: 'Diagnostics', aliases: ['diagnostics'], devOnly: true },
} satisfies Record<View, ViewEntry>

const viewPath = (view: View) => (view === 'home' ? '/command-center' : `/command-center?view=${view}`)

const VIEW_DESTINATIONS: Destination[] = (Object.entries(COMMAND_CENTER_VIEWS) as Array<[View, ViewEntry]>).map(
  ([view, v]) => ({ id: `cc:${view}`, label: v.label, path: viewPath(view), aliases: v.aliases, devOnly: v.devOnly }),
)

const ROUTE_DESTINATIONS: Destination[] = [
  { id: 'recommendations', label: 'Recommendations', path: '/recommendations',
    aliases: ['recommendations', 'recommendation', 'my recommendations', 'recs', 'ideas', 'my ideas'] },
  { id: 'watchlist', label: 'Watchlist', path: '/watchlist', aliases: ['watchlist', 'watch list', 'my watchlist'] },
  { id: 'performance', label: 'My Performance', path: '/performance',
    aliases: ['performance', 'my performance', 'returns', 'my returns'] },
  { id: 'portfolio', label: 'Paper Portfolio', path: '/portfolio', paperPortfolio: true,
    aliases: ['portfolio', 'paper portfolio', 'my portfolio', 'positions'] },
  { id: 'history', label: 'History', path: '/history', paperPortfolio: true,
    aliases: ['history', 'trade history', 'closed positions', 'past trades'] },
  { id: 'research', label: 'Institutional Memory', path: '/research',
    aliases: ['institutional memory', 'memory', 'research', 'research library', 'library', 'the brain', 'brain', 'research workspace'] },
  { id: 'community', label: 'Community', path: '/community', aliases: ['community', 'discussions', 'forum'] },
  { id: 'leaderboard', label: 'Leaderboard', path: '/leaderboard', aliases: ['leaderboard', 'leader board', 'rankings'] },
  { id: 'leaderboard-public', label: 'Public Leaderboard', path: '/leaderboard/public',
    aliases: ['public leaderboard', 'public leader board'] },
  { id: 'organization-create', label: 'Create Organization', path: '/organization/create',
    aliases: ['create organization', 'new organization', 'create organisation'] },
  { id: 'organization-join', label: 'Join Organization', path: '/organization/join',
    aliases: ['join organization', 'join organisation', 'join a team'] },
  { id: 'organization-admin', label: 'Admin Dashboard', path: '/organization/admin', roles: ['admin'],
    aliases: ['admin dashboard', 'admin', 'admin panel'] },
  { id: 'organization-team', label: 'Team Dashboard', path: '/organization/team', roles: ['portfolio_manager', 'admin'],
    aliases: ['team dashboard', 'team', 'my team'] },
  { id: 'organization-settings', label: 'Organization Settings', path: '/organization/settings',
    aliases: ['organization settings', 'organisation settings', 'org settings'] },
  { id: 'settings-privacy', label: 'App Settings', path: '/settings/privacy',
    aliases: ['settings', 'app settings', 'privacy', 'privacy settings'] },
  { id: 'profile', label: 'Profile Settings', path: '/profile', aliases: ['profile', 'my profile', 'profile settings', 'account'] },
]

export const DESTINATIONS: Destination[] = [...VIEW_DESTINATIONS, ...ROUTE_DESTINATIONS]

/**
 * Static routes in App.tsx the assistant deliberately does not offer: auth screens,
 * redirects, and parameterised pages reached through a stock or an analyst instead.
 */
export const NOT_VOICE_ROUTES = [
  '/login/*', '/sign-up/*', '/auth/callback', '/', '/index.html', '*',
  '/stock/:ticker', '/stock/:ticker/community', '/stock/:ticker/community/:postId', '/stock/:ticker/financials',
  '/command-center/stock/:ticker', '/analyst/:id/performance', '/forecast/:symbol', '/learn/:symbol?',
  '/research/chat', '/research/chat/:conversationId', '/research/:id',
  // Reached as cc:* destinations above (the route itself is /command-center).
  '/command-center',
]

export interface AccessContext {
  paperPortfolioEnabled: boolean
  role: OrgRole | null
  isDev: boolean
}

/** The destinations this user can actually reach -- the same guards the routes apply. */
export function availableDestinations(ctx: AccessContext): Destination[] {
  return DESTINATIONS.filter((d) =>
    (!d.paperPortfolio || ctx.paperPortfolioEnabled) &&
    (!d.roles || (ctx.role !== null && d.roles.includes(ctx.role))) &&
    (!d.devOnly || ctx.isDev))
}

export function destinationById(id: string, list: Destination[] = DESTINATIONS): Destination | undefined {
  return list.find((d) => d.id === id)
}

/**
 * The actions the LLM fallback may return. The backend validates against the same names
 * (backend/app/voice.py, ACTIONS); the browser validates again before running anything.
 */
export const LLM_ACTIONS = [
  'navigate', 'open_stock', 'search_stock', 'log_entry', 'note_write', 'new_note',
  'add_recommendation', 'add_watchlist', 'add_coverage', 'add_contact',
  'run_forensics', 'generate_brief', 'ask_memory', 'search_memory', 'dictation', 'note_undo', 'clarify', 'ignore',
] as const
export type LlmActionName = (typeof LLM_ACTIONS)[number]
