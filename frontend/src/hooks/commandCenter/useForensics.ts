import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getForensicProgress, getForensicReport, isStale, listForensicRows, runForensics,
  type ForensicReport, type ForensicRow, type RunProgress,
} from '@/lib/commandCenter/forensics'
import { useCommandCenterSession } from './useCommandCenterSession'
import { ccKeys } from './useCoverage'

const keys = {
  rows: () => [...ccKeys.all, 'forensics', 'rows'] as const,
  report: (coverageId: string) => [...ccKeys.all, 'forensics', 'report', coverageId] as const,
  progress: (coverageId: string) => [...ccKeys.all, 'forensics', 'progress', coverageId] as const,
}

/** Every report's summary row. Polls every 3s while any run is in flight. */
export function useForensicRows() {
  const { ready } = useCommandCenterSession()
  return useQuery<{ rows: ForensicRow[]; missingTable: boolean }>({
    queryKey: keys.rows(),
    queryFn: listForensicRows,
    enabled: ready,
    staleTime: 30_000,
    refetchInterval: (q) => (q.state.data?.rows.some((r) => r.status === 'running' && !isStale(r)) ? 3_000 : false),
  })
}

/** The full report JSON, fetched only when a ready report is opened. */
export function useForensicReport(coverageId: string | undefined, finishedAt: string | null | undefined) {
  const { ready } = useCommandCenterSession()
  return useQuery<ForensicReport | null>({
    // finished_at in the key: a rerun that completes loads the new report, not the cache.
    queryKey: [...keys.report(coverageId ?? ''), finishedAt ?? ''],
    queryFn: () => getForensicReport(coverageId!),
    enabled: ready && !!coverageId && !!finishedAt,
    staleTime: Infinity,
  })
}

export function useRunForensics() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: runForensics,
    onSettled: () => qc.invalidateQueries({ queryKey: keys.rows() }),
  })
}

/** The step-by-step checklist of a run in flight; polls every 1.2s while `active`. */
export function useForensicProgress(coverageId: string | undefined, active: boolean) {
  const { ready } = useCommandCenterSession()
  return useQuery<RunProgress | null>({
    queryKey: keys.progress(coverageId ?? ''),
    queryFn: () => getForensicProgress(coverageId!),
    enabled: ready && !!coverageId && active,
    refetchInterval: active ? 1_200 : false,
    staleTime: 0,
  })
}
