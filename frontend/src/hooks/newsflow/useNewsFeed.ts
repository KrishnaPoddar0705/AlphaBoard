import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { listLogoSymbols, listNewsFeed, type NewsStory } from '@/lib/newsflow/feed'
import { useCommandCenterSession } from '@/hooks/commandCenter/useCommandCenterSession'

export const newsKeys = { feed: ['newsflow', 'feed'] as const, symbols: ['newsflow', 'symbols'] as const }

/** Covered ticker -> exchange symbol, for company logos. Changes rarely; a failure just means initials. */
export function useLogoSymbols() {
  const { ready } = useCommandCenterSession()
  return useQuery({ queryKey: newsKeys.symbols, queryFn: listLogoSymbols, enabled: ready, staleTime: 30 * 60_000 })
}

/**
 * The Newsflow feed. It refreshes the moment a story is saved or grows (Supabase
 * Realtime on news_stories), and every two minutes regardless -- the backend job
 * fetches every two minutes, so polling alone is never far behind, and it covers a
 * realtime connection that drops.
 */
export function useNewsFeed() {
  const { ready } = useCommandCenterSession()
  const qc = useQueryClient()

  useEffect(() => {
    if (!ready) return
    let timer: ReturnType<typeof setTimeout> | undefined
    // A run saves many stories at once: refetch once, after the burst.
    const refetch = () => {
      clearTimeout(timer)
      timer = setTimeout(() => { void qc.invalidateQueries({ queryKey: newsKeys.feed }) }, 1500)
    }
    const channel = supabase
      .channel('newsflow-stories')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'news_stories' }, refetch)
      .subscribe()
    return () => {
      clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
  }, [ready, qc])

  return useQuery<NewsStory[]>({
    queryKey: newsKeys.feed,
    queryFn: () => listNewsFeed(),
    enabled: ready,
    staleTime: 60_000,
    refetchInterval: 120_000,
  })
}
