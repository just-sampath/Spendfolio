import type { Entry } from '../../../../domain/core/model'
import { fmt } from '../../../../domain/core/math'
import type { ScreenProps } from '../../../shared/core/types'

function LoanRepaymentNote({ plans, current }: { plans: ScreenProps['data']['plans']; current: Entry }) {
  const plan = plans.find((x) => x.id === current.linked)
  const row =
    current.installment === current.id + ':actual'
      ? plan?.installments.find((x) => x.id === current.installment)
      : undefined
  return (
    <div className="notice">
      <strong>Actual loan repayment{plan && ' for ' + plan.name}</strong>
      <p>
        Principal {fmt(current.amount - current.spend)}, interest and fees {fmt(current.spend)}
        {row ? ' (' + fmt(row.paidInterest) + ' interest / ' + fmt(row.paidFee) + ' fees)' : ''}
      </p>
      {current.loanReserve && <p>Principal funded from earmarked contributions: {fmt(current.loanReserve.amount)}</p>}
    </div>
  )
}

/** What the posting says beyond its movements: the note, points used, loan figures and a bill credit. */
export function EntryNotes({
  current,
  plans,
  statements,
}: {
  current: Entry
  plans: ScreenProps['data']['plans']
  statements: ScreenProps['data']['statements']
}) {
  return (
    <>
      {current.note && <p>{current.note}</p>}
      {current.rewardUse && (
        <div className="notice">
          {current.kind === 'purchase' ? (
            <>
              <strong>Gross checkout {fmt(current.amount + current.rewardUse.value)}</strong>
              <p>
                Points discount of {fmt(current.rewardUse.value)} using {current.rewardUse.points} points
              </p>
              <p>Net actual checkout {fmt(current.amount)}</p>
            </>
          ) : (
            <p>
              {current.rewardUse.points} points worth {fmt(current.rewardUse.value)}
            </p>
          )}
        </div>
      )}
      {current.kind === 'loan-contribution' && (
        <p className="notice">
          Contribution received for {plans.find((x) => x.id === current.linked)?.name ?? 'the linked loan'}:{' '}
          {fmt(current.amount)} reserved for principal, not personal income.
        </p>
      )}
      {current.kind === 'emi-payment' && plans.some((x) => x.id === current.linked && x.loanTerms) && (
        <LoanRepaymentNote plans={plans} current={current} />
      )}
      {current.statementCredit && (
        <p className="notice">
          Issuer-confirmed application {fmt(current.statementCredit.amount)} to{' '}
          {statements.find((s) => s.id === current.statementCredit?.id)?.name ?? 'linked statement'}; separate from
          payment.
        </p>
      )}
    </>
  )
}
