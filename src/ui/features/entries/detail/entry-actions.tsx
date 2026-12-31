import { useState } from 'react'
import { Trash2 } from 'lucide-react'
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
  return (
    <div className="toolbar detail-actions">
      {current.voided?.how !== 'deleted' && (
        <Button onClick={() => open({ kind: 'entry', entryKind: 'amend', purchase: current.id, source: current })}>
          Edit details
        </Button>
      )}
      {simple && active && (
        <>
          <Button onClick={() => open({ kind: 'entry', entryKind: simple, source: current, action: 'correct' })}>
            Correct posting
          </Button>
          <Button onClick={() => open({ kind: 'entry', entryKind: simple, source: current, action: 'duplicate' })}>
            Duplicate
          </Button>
        </>
      )}
      {current.kind === 'purchase' && active && (
        <>
          <Button onClick={() => open({ kind: 'entry', entryKind: 'refund', purchase: current.id })}>Refund</Button>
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
          {current.shares?.length ? (
            <Button onClick={() => open({ kind: 'entry', entryKind: 'settle-in', purchase: current.id })}>
              Settle a share
            </Button>
          ) : null}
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
        <Button onClick={() => open({ kind: 'entry', entryKind: 'reversal', purchase: current.id, source: current })}>
          Reverse
        </Button>
      )}
      {active && undoable.has(current.kind) && (
        <Button onClick={askDelete}>
          <Trash2 size={16} /> Delete
        </Button>
      )}
      <Button tone="text" onClick={copy}>
        {copied ? 'Reference copied' : 'Copy reference'}
      </Button>
      {current.kind === 'purchase' && (
        <div className="detail-cashback-actions" role="group" aria-label="Cashback actions">
          <Button tone="text" onClick={() => open({ kind: 'cashback-expectation', purchase: current.id })}>
            Expected cashback
          </Button>
          <Button tone="text" onClick={() => open({ kind: 'link-cashback', purchase: current.id })}>
            Link existing cashback
          </Button>
        </div>
      )}
    </div>
  )
}
