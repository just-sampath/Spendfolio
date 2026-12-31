import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import { newId, today } from '../../../../domain/core/math'
import type { StatementSessionCommand } from '../../../../domain/statements/statement-session'
import type { StatementImport } from '../../../../domain/statements/statement-import'
import { errorText } from '../../../shared/core/errors'
import { useRead } from '../../../shared/components/reading'
import type { ReviewPosition } from '../validate/statement-validate'
import { StatementDrafts } from './statement-drafts'
import { useLeaveWarning } from '../../../shared/forms/leave-warning'
import type { ScreenProps } from '../../../shared/core/types'
import { blocked } from './review-labels'
import type { Save } from './review-labels'

/** What a review reads from the book beyond its own statement. */
export type ReviewData = Pick<ScreenProps['data'], 'accounts' | 'plans' | 'catalog' | 'projects'>
type ReviewSource = Pick<ScreenProps, 'ledger' | 'rev' | 'saved'> & { item: StatementImport; initialNotice?: string }
export type StatementReviewProps = ReviewSource &
  Pick<ScreenProps, 'navigate' | 'open'> & { data: ReviewData; cardName: string; close: () => void }

export function useStatementReview({ ledger, rev, saved, item: { id: importId }, initialNotice }: ReviewSource) {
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
  const load = useCallback(
    async (refresh = false) => {
      setProblem('')
      setPending(true)
      try {
        const next = await ledger.statementReview(importId)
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
    },
    [ledger, importId],
  )
  useEffect(() => {
    alive.current = true
    load().catch(() => {
      /* It shows its own failure in the review. */
    })
    return () => {
      alive.current = false
    }
  }, [load])
  const revisionRead = useRead(view ? importId + ':' + view.revision : undefined, rev, () => ledger.adapter.revision())
  const revisionUnverified = revisionRead.loading || revisionRead.updating || Boolean(revisionRead.error)
  // Its own save moves the ledger on before the refreshed review arrives.
  const needsRefresh =
    stale ||
    (!saving && !revisionUnverified && revisionRead.value !== undefined && revisionRead.value !== view?.revision)
  const reviewDisabled = pending || needsRefresh || revisionUnverified
  async function session(action: StatementSessionCommand['action'], notice: string) {
    if (!view || busy.current || reviewDisabled || showSource) return false
    const earlier = actionId.current
    const next =
      earlier && JSON.stringify(earlier.action) === JSON.stringify(action)
        ? earlier
        : {
            type: 'statement-session' as const,
            id: newId(),
            day: today(),
            label: 'Credit card statement review',
            importId,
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
      await ledger.command(next)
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
      drafts.clearRows(committedRows(action, view))
      if (action.type === 'review' && action.action.type === 'cycle') drafts.write('cycle', 'dates', undefined)
      saved()
      // The save already committed; report any refresh failure separately.
      try {
        const fresh = await ledger.statementReview(importId)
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
