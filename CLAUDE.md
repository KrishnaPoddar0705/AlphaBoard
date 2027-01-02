# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

AlphaBoard — a full-stack stock research and analyst recommendation platform. Users track recommendations, portfolios, performance metrics, and engage in community discussions. Includes a WhatsApp bot for mobile access.

## Repository Structure

- **`frontend/`** — React 19 + Vite SPA (TypeScript, Tailwind CSS)
- **`backend/`** — FastAPI Python API (market data, AI features, recommendations)
- **`whatsapp-bot/`** — WhatsApp chatbot service (FastAPI)
- **`database/`** — Supabase PostgreSQL migrations
- **`scripts/`** — Clerk auth migration/config utilities
- **`ios/`** — Capacitor iOS build

## Commands

### Frontend (run from `frontend/`)
```bash
npm run dev        # Vite dev server
npm run build      # TypeScript check + Vite production build
npm run lint       # ESLint
npm run preview    # Preview production build
```

### Backend (run from `backend/`)
```bash
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### WhatsApp Bot (run from `whatsapp-bot/`)
```bash
pip install -r requirements.txt
uvicorn src.main:app --reload --port 8001
pytest tests/ -v
```

## Frontend Architecture

- **Routing**: React Router v7 in `App.tsx`. Public routes (`/community`, `/stock/:ticker`), private routes wrapped in `PrivateRoute` (Clerk auth).
- **Path alias**: `@/` maps to `frontend/src/` (configured in `vite.config.ts`).
- **API client**: `src/lib/api.ts` — Axios instance. Uses `VITE_API_URL` env var, falls back to Render prod URL or localhost.
- **State**: React Context (Theme, Search, StockPanel) + TanStack React Query for server state.
- **Auth**: Clerk (`@clerk/clerk-react`). `PrivateRoute` shows `InlineLogin` for unauthenticated users.
- **Styling**: Tailwind CSS with custom paper theme (background `#F1EEE0`, ink `#1C1B17`). Design tokens in `src/design-tokens.ts`.
- **UI components**: Radix UI primitives in `src/components/ui/` (shadcn-style).
- **Charts**: Nivo (primary), Recharts, Highcharts.
- **Feature flags**: `src/config/featureFlags.ts` — env vars (`VITE_UI_V2`, etc.) or `localStorage`. Hook: `useFeatureFlag`.
- **Paper portfolio toggle**: per-organization, not a `VITE_` flag. Driven by
  `organizations.paper_portfolio_enabled` (default `TRUE`) via
  `src/contexts/PaperPortfolioContext.tsx`; `usePaperPortfolio()` returns
  `{ paperPortfolioEnabled, ready }`. When off, share quantities, paper trades
  and NAV are hidden and `/portfolio` and `/history` redirect to
  `/recommendations`. Gate the **fetch** as well as the render — the point is to
  not call `/api/portfolio*`, which prices every position through an uncached
  yfinance lookup. Users with no organization keep the paper portfolio.

## Backend Architecture

- **Entry point**: `app/main.py` (large file ~141KB with all routes).
- **Database**: Supabase client in `app/db.py`. Service role key bypasses RLS.
- **Market data**: `app/market.py` via yFinance.
- **AI features**: OpenAI API for news summaries (`app/news.py`), investment thesis (`app/thesis.py`), podcast scripts (`app/podcast.py`).
- **Background jobs**: APScheduler with CronTrigger for price updates and performance cache refresh.
- **Models**: Pydantic in `app/models.py`.

## Key Conventions

- **Mobile-first UI**: All layout changes must work on mobile first, then scale up. Use `hidden md:block` for responsive panels. Tabs/accordions for secondary content on small screens.
- **Component size limit**: Keep components under ~300 LOC; extract sub-components as needed.
- **No unauthorized library additions**: Get approval before adding new frontend dependencies.
- **Don't alter backend recommendation math** without explicit approval.

## Deployment

See `FLY_DEPLOYMENT.md` for the full runbook.

- **Frontend**: Cloudflare Pages (root `frontend/`, build `npm run build`, output `dist/`). Requires `NODE_VERSION=22`; all `VITE_*` vars are **build-time**.
- **Backend**: Fly.io app `alphaboard-backend`, region `sin` — `backend/fly.toml`
- **WhatsApp bot**: Fly.io app `alphaboard-whatsapp-bot`, region `sin` — `whatsapp-bot/fly.toml`
- **Production URLs**: `alphaboard.theunicornlabs.com` (frontend), `alphaboard-backend.fly.dev` (backend), `alphaboard-whatsapp-bot.fly.dev` (bot)

**The backend must stay a single always-on machine.** `app/main.py:53` runs an
in-process APScheduler: two 10:00 UTC cron jobs, plus the Command Center briefs
(`app/briefs.py`, daily 08:00 IST and Mondays 08:00 IST). Auto-stop makes them
silently skip (forecasts would go unscored); a second machine makes them run twice. Never set
`auto_stop_machines` on, and never `fly scale count` above 1 — move the
scheduler out of the web process first.

The bot reaches the backend over Fly private networking
(`http://alphaboard-backend.internal:8000`), not the public URL.

Dependencies are pinned in `requirements.lock` in each Python service; the
images install from the lock, so editing `requirements.txt` alone changes
nothing until you regenerate it.

## Environment Variables

Frontend (in `frontend/.env`): `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`

Backend (in `backend/.env`): `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `OPENAI_API_KEY`

Optional: `OPENROUTER_API_KEY` (Fly secret). Powers the Command Center's AI takeaway
summaries (`backend/app/takeaway_summary.py`, Claude Haiku via OpenRouter; override the
model with `SUMMARY_MODEL`). Without it the summary panel says summaries are not configured.

Briefs (`backend/app/briefs.py`) read every org's entries with `BRIEF_SERVICE_KEY`, falling
back to `SUMMARY_CACHE_KEY` -- prod's `SUPABASE_SERVICE_KEY` is the anon key and sees nothing.
Bullets, script and the two podcast voices all come from OpenRouter (`OPENROUTER_API_KEY`;
Gemini Flash TTS, override with `BRIEF_TTS_MODEL`).
A window with no new logs makes no brief and no AI call.

Command Center > Forensics (`?view=forensics`) lists every covered stock with an empty report
until someone presses Run Forensics. `POST /api/command-center/forensics/run` starts
`backend/app/forensics` (90 deterministic checks + bank template over Screener, Yahoo, Drishti
and news; correlated patterns; explainable 0-100 score; LLM write-up via `OPENROUTER_API_KEY`,
override with `FORENSICS_MODEL`). It writes `cc_forensic_reports` with the caller's own token,
so RLS scopes it -- needs `database/migration_command_center_forensics.sql`. Formulas live in
`forensics/calc.py` and `forensics/checks.py`; never let the LLM compute a number.

Command Center > Learn (`?view=learn&s=SYMBOL`) takes any company or ticker and draws three
canvases: Fig 1, the industry's supply chain as isometric stations (a port of the anatomy skill's kit in
`frontend/src/components/learn/iso/`) with each stage's companies under it; Fig 2, the company itself: "If X, then Y"
cards (`lib/learnWhatIf.ts`, the same shock maths as Fig 3's sliders), then one flow of what it sells -> revenue ->
filed cost buckets -> inputs -> raw material, then its edge and threat; and Fig 3, a factor board. Figures lay
themselves out for the width they get (`useWidth`) and never scroll sideways. `backend/app/learn`: Screener's expense schedules give the filed
buckets, one OpenRouter call (`LEARN_MODEL`) gives structure only (stages, input split, a proxy
key from `learn/catalog.py`), and `learn/factors.py` computes every number (correlation, beta,
AR(1) baseline, margin bps) from Yahoo chart-API weekly closes. Maps are cached in memory and in
`learn_maps` (needs `database/migrations/migration_add_learn_maps.sql`); one older than 7 days is served
at once and rebuilt behind it. The BSE 500 (`learn/bse500.txt`) is built ahead of time with
`python -m app.learn.seed build app/learn/bse500.txt OUT_DIR`, then `... seed upload OUT_DIR`, and is public with
no sign-in at `/learn` and `/learn/:symbol` (`GET /api/learn/public*`: stored maps only, never a build; other
stored maps stay private because they show what users looked up). A stored map still plays the loading screen
(`useReplay.ts`, `LearnProgress.tsx`; what it types and when is `lib/learnScript.ts`) for 30 s
(`REPLAY_S`), once per tab. The public search offers "Build a new teardown" (`BuildNew.tsx`) for any other company, which needs
a sign-in and then opens the builder on it. Company logos are our own files in `frontend/public/logos`, fetched by `scripts/learn_logos.py`
from each company's own site, never from another site's logo collection (which
also writes `src/data/learnLogos.json`); a company without one shows its initials.

Command Center > Forecast (`?view=forecast&s=SYMBOL`, public teaser at `/forecast/:symbol`) checks
management's promises from the last 12 calls against what happened, scores them, and seals a
next-quarter forecast that is scored automatically when results are filed. `backend/app/forecast`:
`sources` (Screener PDFs, Drishti for gaps) -> `reader` (AI quotes claims; a quote not found in the
source is dropped) -> `check` (asked three times, majority wins; can only remove, relabel or group, and code
rejects a figure not in the quote or from another period) -> `promises`,
`score`, `model` (pure code; never let the LLM compute a number). Verdicts and the backtest share one
function of `as_of`, and `Facts.known` / `promises.as_known` remove everything later: keep it that way.
Needs `database/migrations/migration_add_forecasts.sql` and `FORECAST_SERVICE_KEY` (falls back to
`BRIEF_SERVICE_KEY`, then `SUMMARY_CACHE_KEY`); without them reports live in memory and nothing is
sealed. Sealed rows are append-only by trigger, service role included. Models: `FORECAST_MODEL`,
`FORECAST_CHECK_MODEL`, both GPT-6 Luna by default (about $0.17 a first scan; Sonnet costs 20 times more per token).
Bump `reader.VERSION` when the reading prompts change, or cached readings are reused. While a scan runs the job
carries `activity`, the real log the loading screen shows; its bar is paced (`barAt`), so it never shows a percentage.
The promise timeline (`PromiseTimeline.tsx`) only arranges the report: `lib/promiseTimeline.ts` sorts promises into themes by
metric, then by words, and puts one subject (`thing`) on one line. Pure frontend, so saved reports need no rescan. The public routes answer 404 until `FORECAST_PUBLIC=true`. `forecast/watch.py`
adds two jobs to the in-process scheduler (07:00 IST, and every 30 min 12:00-23:30 IST).

Voice assistant (floating mic, `frontend/src/components/voice`): instant commands (navigation,
dictation) run in the browser; anything else goes to the voice agent (`lib/voice/agent/`), which
works the real UI with a ghost cursor -- snapshot of the screen's elements -> `POST
/api/voice/agent/step` (`backend/app/voice_agent.py`, `VOICE_AGENT_MODEL`) -> real pointer and
keyboard events -> next snapshot, until done. It never writes data itself; every save is a click
on the app's own button. Overheard phrases are first checked by `/api/voice/agent/triage`.
Replies are spoken by `/api/voice/speak` (`voice_tts.py`, Gemini TTS via OpenRouter,
`VOICE_TTS_VOICE`), falling back to the browser's voice.

Command Center > Newsflow (`?view=news`) shows the last 7 days of news about covered stocks.
`backend/app/newsflow` runs in the APScheduler every 2 minutes (every tick 08:00-22:00 IST,
every 15 minutes overnight): Google News RSS per company in rotation plus ET / Moneycontrol /
Livemint RSS, matched to stocks by name, acronym and NSE symbol (`news_symbols`, filled from
Screener), grouped into `news_stories` and labelled by headline rules (attention / interesting /
general). It writes with `NEWSFLOW_SERVICE_KEY` (else `BRIEF_SERVICE_KEY`, else
`SUMMARY_CACHE_KEY`); `NEWSFLOW_ENABLED=0` turns it off. The browser reads `news_feed()`, scoped
to the caller's coverage by RLS -- needs `database/migration_newsflow.sql`.

Optional: `DRISHTI_API_KEY` (Fly secret). Feeds the Thinking Board's concall, announcements,
news and results connectors (`backend/app/research_sources.py`). Without it those fall back to
Screener.in / Yahoo. `/api/board/sources/*` is the one FastAPI route that verifies the caller's
Supabase access token (`app/auth.py`), because each pull spends credits or scrapes.
