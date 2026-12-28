import { useEffect, useState } from 'react'
import { REPLAY_S, type LearnMap } from '@/lib/learn'

const KEY = 'learn:opened'
const opened = (): string[] => {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') } catch { return [] }
}

/**
 * How far through the loading screen (0 to 1) a stored map is, which plays for
 * REPLAY_S. Null when there is nothing left to show: the
 * build was watched live (`skip`), or this tab has already opened the map.
 */
export function useReplay(map: LearnMap | null, skip = false): number | null {
  const id = map ? `${map.symbol}@${map.generated_at}` : null
  const [at, setAt] = useState<{ id: string; share: number } | null>(null)
  const share = at?.id === id ? at?.share ?? 0 : 0
  const showing = !!map && !!id && !skip && share < 1 && !opened().includes(id)

  useEffect(() => {
    if (!showing || !map || !id) return
    const t0 = performance.now(), total = REPLAY_S * 1000
    const t = window.setInterval(() => {
      const s = Math.min(1, (performance.now() - t0) / total)
      if (s === 1) {
        window.clearInterval(t)
        try { sessionStorage.setItem(KEY, JSON.stringify([...opened(), id].slice(-200))) } catch { /* private mode: it plays again */ }
      }
      setAt({ id, share: s })
    }, 200)
    return () => window.clearInterval(t)
    // The clock starts once per map; `share` ticking must not restart it.
  }, [showing, id]) // eslint-disable-line react-hooks/exhaustive-deps

  return showing ? share : null
}
