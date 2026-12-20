import { describe, it, expect } from 'vitest'
import appSource from '../../App.tsx?raw'
import sidebarSource from '../../components/AppSidebarNav.tsx?raw'
import { DESTINATIONS, NOT_VOICE_ROUTES, availableDestinations, destinationById } from './registry'

/** Every `<Route path="...">` in App.tsx. */
function appRoutes(): string[] {
  return [...appSource.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1])
}

describe('voice registry', () => {
  it('covers every route in App.tsx, or names it as deliberately skipped', () => {
    const covered = new Set(DESTINATIONS.map((d) => d.path.split('?')[0]))
    const missing = appRoutes().filter((r) => !covered.has(r) && !NOT_VOICE_ROUTES.includes(r))
    expect(missing).toEqual([])
  })

  it('does not point at routes that no longer exist', () => {
    const routes = new Set(appRoutes())
    const stale = DESTINATIONS.map((d) => d.path.split('?')[0]).filter((p) => !routes.has(p))
    expect(stale).toEqual([])
    expect(NOT_VOICE_ROUTES.filter((r) => !routes.has(r))).toEqual([])
  })

  it('covers every Command Center view in the sidebar', () => {
    const views = [...sidebarSource.matchAll(/view: "([a-z]+)"/g)].map((m) => m[1])
    expect(views.length).toBeGreaterThan(3)
    for (const v of views) expect(destinationById(`cc:${v}`), v).toBeDefined()
    expect(destinationById('cc:home')?.path).toBe('/command-center')
    expect(destinationById('cc:thinking')?.path).toBe('/command-center?view=thinking')
  })

  it('has unique ids and no alias shared by two destinations', () => {
    expect(new Set(DESTINATIONS.map((d) => d.id)).size).toBe(DESTINATIONS.length)
    const seen = new Map<string, string>()
    for (const d of DESTINATIONS) {
      for (const a of d.aliases) {
        expect(a, `${a} is lower-case`).toBe(a.toLowerCase())
        expect(seen.get(a), `"${a}" used by ${seen.get(a)} and ${d.id}`).toBeUndefined()
        seen.set(a, d.id)
      }
    }
  })

  it('finds institutional memory', () => {
    const d = DESTINATIONS.find((x) => x.aliases.includes('institutional memory'))
    expect(d?.path).toBe('/research')
  })

  it('applies the same guards as the routes', () => {
    const ids = (ctx: Parameters<typeof availableDestinations>[0]) => availableDestinations(ctx).map((d) => d.id)
    const analyst = ids({ paperPortfolioEnabled: false, role: 'analyst', isDev: false })
    expect(analyst).not.toContain('portfolio')
    expect(analyst).not.toContain('history')
    expect(analyst).not.toContain('organization-admin')
    expect(analyst).not.toContain('organization-team')
    expect(analyst).not.toContain('cc:diagnostics')
    expect(analyst).toContain('recommendations')

    const admin = ids({ paperPortfolioEnabled: true, role: 'admin', isDev: true })
    expect(admin).toEqual(expect.arrayContaining(['portfolio', 'history', 'organization-admin', 'organization-team', 'cc:diagnostics']))
    const pm = ids({ paperPortfolioEnabled: true, role: 'portfolio_manager', isDev: false })
    expect(pm).toContain('organization-team')
    expect(pm).not.toContain('organization-admin')
    expect(ids({ paperPortfolioEnabled: true, role: null, isDev: false })).not.toContain('organization-team')
  })
})
