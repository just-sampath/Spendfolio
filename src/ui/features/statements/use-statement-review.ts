import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReviewView } from '../../../domain/statement-reconciliation-work'
import { newId, today } from '../../../domain/math'
import type { StatementSessionCommand } from '../../../domain/statement-session'
import type { StatementImport } from '../../../domain/statement-import'
import { errorText } from '../../shared/errors'
import { useRead } from '../../shared/components/reading'
import type { ReviewPosition } from './statement-validate'
import { StatementDrafts } from './statement-drafts'
import { useLeaveWarning } from '../../shared/leave-warning'
import type { ScreenProps } from '../../shared/types'
import { blocked } from './review-labels'
import type { Save } from './review-labels'

export type StatementReviewProps = {
  p: ScreenProps
  item: StatementImport
  cardName: string
  close: () => void
  initialNotice?: string
}
export function useStatementReview({ p, item, initialNotice }: StatementReviewProps) {
  const [drafts] = useState(() => new StatementDrafts())
  const [position, setPosition] = useState<ReviewPosition>({ filter: 'all', page: 0 })
  const [discard, setDiscard] = useState<{ leave: () => void }>()
  useLeaveWarning(useCallback(() => drafts.dirty, [drafts]))
  const [view, setView] = useState<ReviewView>(),
    [pending, setPending] = useState(false),
    [saving, setSaving] = useState(false),
    [stale, setStale] = useState(false),
    [problem, setProblem] = useState('')
  const [showSource, sourceOpen] = useState(false),
    [editCycle, setEditCycle] = useState(false)
  const [undoOpen, setUndoOpen] = useState(false)
  const [feedback, setFeedback] = useState(initialNotice ? { message: initialNotice, offerUndo: false } : undefined)
  const actionId = useRef<StatementSessionCommand | undefined>(undefined),
    busy = useRef(false)
  const alive = useRef(true)
  const load = async (refresh = false) => {
    setProblem('')
    setPending(true)
    try {
      const next = await p.ledger.statementReview(item.id)
      if (alive.current) {
        setView(next)
        setStale(false)
        actionId.current = undefined
        if (refresh) {
          setUndoOpen(false)
          setEditCycle(false)
          setPosition((previous) => ({ ...previous, active: undefined }))
        }
      }
    } catch (err) {
      if (alive.current) setProblem(errorText(err))
    } finally {
      if (alive.current) setPending(false)
    }
  }
  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [p.ledger, item.id])
  const revisionRead = useRead(view ? item.id + ':' + view.revision : undefined, p.rev, () =>
    p.ledger.adapter.revision(),
  )
  const revisionUnverified = revisionRead.loading || revisionRead.updating || Boolean(revisionRead.error)
  // Its own save moves the ledger on before the refreshed review arrives.
  const needsRefresh =
    stale ||
    (!saving && !revisionUnverified && revisionRead.value !== undefined && revisionRead.value !== view?.revision)
  const reviewDisabled = pending || needsRefresh || revisionUnverified
  async function session(action: StatementSessionCommand['action'], notice: string) {
    if (!view || busy.current || reviewDisabled || showSource) return false
    const label = 'Credit card statement review'
    const earlier = actionId.current
    const next =
      earlier && JSON.stringify(earlier.action) === JSON.stringify(action)
        ? earlier
        : {
            type: 'statement-session' as const,
            id: newId(),
            day: today(),
            label,
            importId: item.id,
            expectedRevision: view.revision,
            action,
          }
    actionId.current = next
    busy.current = true
    setPending(true)
    setSaving(true)
    setProblem('')
    setFeedback(undefined)
    try {
      await p.ledger.command(next)
    } catch (err) {
      if (alive.current) {
        setProblem(errorText(err))
        if (blocked(err)) setStale(true)
        setPending(false)
        setSaving(false)
      }
      busy.current = false
      return false
    }
    if (alive.current) {
      const rows = committedRows(action, view)
      drafts.clearRows(rows)
      if (action.type === 'review' && action.action.type === 'cycle') drafts.write('cycle', 'dates', undefined)
      p.saved()
      // The save already committed; report any refresh failure separately.
      try {
        const fresh = await p.ledger.statementReview(item.id)
        if (alive.current) {
          setView(fresh)
          setStale(false)
          setEditCycle(false)
          actionId.current = undefined
          setPosition((previous) => ({ ...previous, active: undefined }))
        }
      } catch {
        if (alive.current) {
          setStale(true)
          setProblem('Saved. Refresh this view before confirming another action.')
        }
      } finally {
        if (alive.current) {
          setFeedback({ message: notice, offerUndo: action.type === 'add' && action.rows.length > 0 })
          setPending(false)
          setSaving(false)
        }
      }
    }
    busy.current = false
    return true
  }
  const confirm: Save = (action, notice) => session({ type: 'review', action }, notice)
  return {
    drafts,
    position,
    setPosition,
    discard,
    setDiscard,
    view,
    pending,
    saving,
    setStale,
    problem,
    showSource,
    sourceOpen,
    editCycle,
    setEditCycle,
    undoOpen,
    setUndoOpen,
    feedback,
    load,
    revisionRead,
    revisionUnverified,
    needsRefresh,
    reviewDisabled,
    session,
    confirm,
    busy,
  }
}
function committedRows(action: StatementSessionCommand['action'], view: ReviewView): string[] {
  if (action.type === 'add')
    return [
      ...action.rows.map(({ row }) => row),
      ...(action.includeMatches
        ? (view.validation?.items.flatMap((item) =>
            item.status === 'matched' && !item.committed && item.row && item.entry && item.as ? [item.row] : [],
          ) ?? [])
        : []),
    ]
  if (action.type === 'correct') return [action.row]
  if (action.type === 'adopt') return action.posting.rows.map(({ row }) => row)
  if (action.type === 'convert') return [action.row, ...(action.posting?.rows.map(({ row }) => row) ?? [])]
  if (action.type === 'review') {
    const decision = action.action
    if (decision.type === 'link' || decision.type === 'post') return decision.rows.map(({ row }) => row)
    if (decision.type === 'dismiss') return [decision.row]
  }
  return []
}
