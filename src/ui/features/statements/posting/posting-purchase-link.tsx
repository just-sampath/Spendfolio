import type { Account } from '../../../../domain/core/model'
import { fmt } from '../../../../domain/core/math'
import type { ReviewPosting } from '../../../../domain/statements/statement-reconciliation'
import { DecimalInput, Select } from '../../../shared/components/inputs'
import { Field } from '../../../shared/components/panels'
import { ReadNotice } from '../../../shared/components/reading'
import type { ReadStatus } from '../../../shared/core/types'
import { statementField, statementRefundDraft, statementRefundShare } from '../field-contract'
import type { StatementDraftField } from '../field-contract'
import type { PurchaseChoice } from './use-posting-evidence'
import { day } from '../review/review-labels'

export function PurchaseLink({
  kind,
  purchase,
  setPurchase,
  purchases,
  pickedPurchase,
  purchaseGone,
  accounts,
  historyRead,
  purchaseRead,
  field,
  disabled,
}: {
  kind: ReviewPosting['kind'] | ''
  purchase: string
  setPurchase: (purchase: string) => void
  purchases: PurchaseChoice[]
  pickedPurchase: PurchaseChoice | undefined
  purchaseGone: boolean
  accounts: Map<string, Account>
  historyRead: ReadStatus
  purchaseRead: ReadStatus
  field: (name: StatementDraftField, fallback?: string) => string
  disabled: boolean
}) {
  return (
    <>
      {kind !== 'payment' && <ReadNotice read={historyRead} loading="Reading recent card movements…" />}
      <ReadNotice read={purchaseRead} loading="Reading original purchases…" />
      <Field
        label={kind === 'refund' ? 'Original purchase' : 'Link original purchase (optional)'}
        hint={
          kind === 'payment'
            ? 'Required if a friend paid the card directly.'
            : 'Showing recent purchases on this card. Use manual entry for older purchases.'
        }
      >
        <Select
          name={statementField.purchase}
          value={purchase}
          onChange={(e) => setPurchase(e.target.value)}
          required={kind === 'refund'}
          disabled={disabled}
        >
          <option value="">{kind === 'refund' ? 'Choose the original purchase' : 'None'}</option>
          {purchaseGone && (
            <option value={purchase} disabled>
              The purchase you chose is no longer available
            </option>
          )}
          {purchases.map(({ e }) => (
            <option value={e.id} key={e.id}>
              {e.label} ({fmt(e.amount)} on {day(e.day)})
            </option>
          ))}
        </Select>
      </Field>
      {kind === 'refund' && !!pickedPurchase?.claim.shares.length && (
        <div className="review-date-grid two" key={purchase}>
          <Field label="Your refund share (₹)">
            <DecimalInput
              name={statementField.own}
              data-statement-draft={statementRefundDraft(purchase, statementField.own)}
              defaultValue={field(statementRefundDraft(purchase, statementField.own))}
              required
              disabled={disabled}
            />
          </Field>
          {pickedPurchase.claim.shares.map((s) => (
            <Field key={s.person} label={'Refund for ' + (accounts.get(s.person)?.name ?? 'friend') + ' (₹)'}>
              <DecimalInput
                name={statementRefundShare(s.person)}
                data-statement-draft={statementRefundDraft(purchase, statementRefundShare(s.person))}
                defaultValue={field(statementRefundDraft(purchase, statementRefundShare(s.person)))}
                required
                disabled={disabled}
              />
            </Field>
          ))}
        </div>
      )}
    </>
  )
}
