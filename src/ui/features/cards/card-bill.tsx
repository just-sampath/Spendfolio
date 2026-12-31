import { ArrowUpRight, CreditCard, FileText } from 'lucide-react'
import { settlementPercent } from '../../../domain/cards/card-balance'
import { dateName, fmt, remainingBill } from '../../../domain/core/math'
import { LedgerSum, Money } from '../../shared/components/panels'
import { ClosingDayPayments, ReleasedFromBill } from '../entries/fields/bill-date-effects'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

/** The latest statement of a card, with what is left to pay on it. */
export function CardBill({
  ledger,
  rev,
  inspect,
  open,
  card,
  bill: main,
}: Pick<ScreenProps, 'ledger' | 'rev' | 'inspect' | 'open'> & {
  card: ScreenProps['data']['accounts'][number]
  bill: ScreenProps['data']['statements'][number] | undefined
}) {
  const settled = main ? settlementPercent(main) : 0
  return (
    <article className="folio-hero card-due feature-balance" aria-label="Latest card bill">
      <div className="card-due-identity">
        <span>
          <CreditCard size={19} /> {card.name}
        </span>
        <span>•••• {card.lastFour ?? '••••'}</span>
      </div>
      <div className="card-due-main">
        <div>
          <p className="hero-label">{main ? 'Statement left to pay' : 'Statement not recorded'}</p>
          {main ? (
            <Money value={remainingBill(main)} className="net" large />
          ) : (
            <p className="card-no-bill">No bill yet</p>
          )}
        </div>
        {main && (
          <div className="card-due-date">
            <span>Due date</span>
            <strong>{dateName(main.due, true)}</strong>
            {remainingBill(main) === 0 && <span className="bill-cleared">Statement cleared</span>}
          </div>
        )}
      </div>
      {main && (
        <>
          <div
            className="bill-progress"
            role="progressbar"
            aria-label="Statement settlement progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(settled)}
          >
            <span style={{ width: settled + '%' }} />
          </div>
          <div className="card-bill-note">
            <span>
              {fmt(main.paid)} paid · {fmt(main.creditApplied ?? 0)} issuer credit of {fmt(main.total)}
            </span>
            <span>
              {dateName(main.start)} – {dateName(main.close, true)}
            </span>
          </div>
        </>
      )}
      {main && (
        <LedgerSum
          label="Statement reconciliation"
          lines={[
            { label: 'Printed statement total', value: main.total },
            { label: 'Recorded payments', value: main.paid, operator: '−' },
            { label: 'Issuer credit applied', value: main.creditApplied ?? 0, operator: '−' },
          ]}
        />
      )}
      {main && (
        <>
          <ClosingDayPayments ledger={ledger} rev={rev} inspect={inspect} bill={main} />
          <ReleasedFromBill ledger={ledger} rev={rev} inspect={inspect} bill={main} />
        </>
      )}
      <div className="card-due-actions">
        <Button
          tone="bare"
          className="button card-pay"
          onClick={() => open({ kind: 'entry', entryKind: 'card-payment', account: card.id, statement: main?.id })}
        >
          <ArrowUpRight size={16} /> Record payment
        </Button>
        <Button
          tone="bare"
          className="button card-statement"
          onClick={() => open({ kind: 'statement', account: card.id })}
        >
          <FileText size={17} /> Add statement
        </Button>
      </div>
    </article>
  )
}
