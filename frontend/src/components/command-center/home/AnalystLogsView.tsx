import { useMemo } from 'react'
import MatrixPopView, { type MatrixSelection } from '../matrix/MatrixPopView'
import { useAnalystEvents } from '@/hooks/commandCenter/useCommandCenterEvents'
import { readMatrixTheme } from '@/lib/commandCenter/matrix'
import type { ActivityFeedRow } from '@/lib/commandCenter/types'

interface Props {
  /** The username a brief credits; null when closed. */
  username: string | null
  onClose: () => void
  onOpenDetails: (row: ActivityFeedRow) => void
}

/**
 * An analyst named in a brief, opened the way the Matrix opens a person: their logs
 * across every company down the left, the chosen one (else the newest) on the right.
 * Reads their own history by username, not the home screen's month-long window.
 */
export default function AnalystLogsView({ username, onClose, onOpenDetails }: Props) {
  const { data = [] } = useAnalystEvents(username ?? undefined)

  const selection = useMemo<MatrixSelection | null>(() => username
    ? { subject: { kind: 'analyst', id: username, title: username, role: null, teamIds: [] }, column: 'all' }
    : null, [username])

  return (
    <MatrixPopView
      key={username ?? 'closed'}
      selection={selection}
      entries={data}
      theme={readMatrixTheme()}
      onClose={onClose}
      onOpenEntry={onOpenDetails}
      // Not tied to one company, so there is nothing to log against from here.
      onLog={() => {}}
    />
  )
}
