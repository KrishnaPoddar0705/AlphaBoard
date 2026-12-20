import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import {
  acknowledgeFlag, getForensicRun, listFlagReviews, listForensicRuns,
  type AcknowledgeInput, type FlagReview, type ForensicRunRow,
} from '@/lib/commandCenter/forensicsReview'
import { useCommandCenterSession } from './useCommandCenterSession'
import { ccKeys } from './useCoverage'
import { track } from '@/lib/analytics'

const keys = {
  reviews: (coverageId: string, run: string) => [...ccKeys.all, 'forensics', 'reviews', coverageId, run] as const,
  runs: (coverageId: string) => [...ccKeys.all, 'forensics', 'runs', coverageId] as const,
  run: (runId: string) => [...ccKeys.all, 'forensics', 'run', runId] as const,
}

/** Acknowledgements on one run's flags. */
export function useFlagReviews(coverageId: string, runFinishedAt: string | null | undefined) {
  const { ready } = useCommandCenterSession()
  return useQuery<{ reviews: FlagReview[]; missingTable: boolean }>({
    queryKey: keys.reviews(coverageId, runFinishedAt ?? ''),
    queryFn: () => listFlagReviews(coverageId, runFinishedAt!),
    enabled: ready && !!runFinishedAt,
    staleTime: 30_000,
  })
}

/** Acknowledge a flag: logs it on the stock's timeline and marks the card done. */
export function useAcknowledgeFlag() {
  const qc = useQueryClient()
  return useMutation<FlagReview, Error, AcknowledgeInput>({
    mutationFn: acknowledgeFlag,
    onSuccess: (review, input) => {
      qc.setQueryData<{ reviews: FlagReview[]; missingTable: boolean }>(
        keys.reviews(input.coverageId, input.runFinishedAt),
        (prev) => ({
          missingTable: false,
          reviews: [...(prev?.reviews ?? []).filter((r) => r.check_id !== review.check_id), review],
        }),
      )
      // The log entry moves the stock's timeline, the board's health and the activity feed.
      qc.invalidateQueries({ queryKey: [...ccKeys.all, 'events'] })
      qc.invalidateQueries({ queryKey: ccKeys.board() })
      qc.invalidateQueries({ queryKey: [...ccKeys.all, 'activity'] })
      track('cc_forensic_flag_acknowledged', {
        check_id: input.check.id, status: input.check.status, has_comment: !!input.comment.trim(),
      })
    },
    onError: (err) => {
      toast.error(err.message)
      // The log entry may have landed before the review failed.
      qc.invalidateQueries({ queryKey: [...ccKeys.all, 'events'] })
    },
  })
}

/** Every finished run of one stock's forensics, newest first. */
export function useForensicRuns(coverageId: string | undefined) {
  const { ready } = useCommandCenterSession()
  return useQuery<{ runs: ForensicRunRow[]; missingTable: boolean }>({
    queryKey: keys.runs(coverageId ?? ''),
    queryFn: () => listForensicRuns(coverageId!),
    enabled: ready && !!coverageId,
    staleTime: 60_000,
  })
}

/** One archived run's report. Runs never change, so it is cached for good. */
export function useForensicRun(runId: string | null | undefined) {
  const { ready } = useCommandCenterSession()
  return useQuery({
    queryKey: keys.run(runId ?? ''),
    queryFn: () => getForensicRun(runId!),
    enabled: ready && !!runId,
    staleTime: Infinity,
  })
}
