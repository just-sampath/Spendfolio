import { useState } from 'react'
import { ChevronDown, Trash2 } from 'lucide-react'
import type { Entry } from '../../../../domain/core/model'
import { isStandalone, undoable } from '../../../../domain/ledger/kinds'
import { Button } from '../../../shared/components/button'
import type { ScreenProps } from '../../../shared/core/types'

/** What can still be done with this entry. */
export function EntryActions({
  current,
  active,
  accounts,
  open,
  askDelete,
  setProblem,
}: Pick<ScreenProps, 'open'> & {
  current: Entry
  active: boolean
  accounts: ScreenProps['data']['accounts']
  askDelete: () => void
  setProblem: (problem: string) => void
}) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(current.id)
      setCopied(true)
    } catch {
      setProblem('Copy the reference shown below.')
    }
  }
  const simple = isStandalone(current.kind) ? current.kind : undefined
  const purchase = current.kind === 'purchase' && active
  return (
    <>
      <div className="toolbar detail-actions">
        {current.voided?.how !== 'deleted' && (
          <Button onClick={() => open({ kind: 'entry', entryKind: 'amend', purchase: current.id, source: current })}>
            Edit details
          </Button>
        )}
        {simple && active && (
          <Button onClick={() => open({ kind: 'entry', entryKind: simple, source: current, action: 'correct' })}>
            Correct entry
          </Button>
        )}
        {purchase && (
          <Button onClick={() => open({ kind: 'entry', entryKind: 'refund', purchase: current.id })}>Refund</Button>
        )}
        {purchase && !!current.shares?.length && (
          <Button onClick={() => open({ kind: 'entry', entryKind: 'settle-in', purchase: current.id })}>
            Settle a share
          </Button>
        )}
        {active && undoable.has(current.kind) && (
          <Button onClick={askDelete}>
            <Trash2 size={16} /> Delete
          </Button>
        )}
      </div>
      <details className="form-details">
        <summary>
          More actions <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="toolbar">
          {simple && active && (
            <Button onClick={() => open({ kind: 'entry', entryKind: simple, source: current, action: 'duplicate' })}>
              Duplicate
            </Button>
          )}
          {purchase && (
            <>
              <Button
                onClick={() =>
                  open({
                    kind: 'entry',
                    entryKind: 'cashback',
                    purchase: current.id,
                    account: current.split?.find((x) => accounts.some((a) => a.id === x.account && a.kind === 'card'))
                      ?.account,
                  })
                }
              >
                Cashback
              </Button>
              <Button onClick={() => open({ kind: 'cashback-expectation', purchase: current.id })}>
                Expected cashback
              </Button>
              <Button onClick={() => open({ kind: 'link-cashback', purchase: current.id })}>
                Link existing cashback
              </Button>
              {current.split?.some((x) =>
                accounts.some((a) => a.id === x.account && ['card', 'loan'].includes(a.kind)),
              ) && (
                <Button onClick={() => open({ kind: 'plan', purchase: current.id, project: current.project })}>
                  Link EMI
                </Button>
              )}
            </>
          )}
          {simple && active && (
            <Button
              onClick={() => open({ kind: 'entry', entryKind: 'reversal', purchase: current.id, source: current })}
            >
              Reverse
            </Button>
          )}
          <Button onClick={copy}>{copied ? 'Reference copied' : 'Copy reference'}</Button>
        </div>
      </details>
    </>
  )
}
