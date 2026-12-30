import { holdingKinds, liquidKinds } from '../../../../domain/model'
import { ownAccounts } from '../../../shared/arrange'
import { Field } from '../../../shared/components/panels'
import { entryField } from '../field-contract'
import { Picker, accOpts, peopleOpts } from '../form-fields'
import { OwedAfter } from '../owed-check'
import { typedMoney } from '../entry-amount'
import { LinkedPurchase, MoneyAccountField } from './fields'
import { PurchaseBasics } from './purchase-fields'
import { CreditFields, CardPaymentFields } from './credit-fields'
import type { EntrySectionProps } from './entry-section-props'

function TransferFields({ data, req, state }: EntrySectionProps) {
  const { dup } = state.defaults
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const holders = data.accounts.filter((a) => holdingKinds.includes(a.kind))
  return (
    <>
      <Field label="From">
        <Picker
          name={entryField.from}
          initial={req.account ?? dup?.legs.find((l) => l.delta < 0)?.account}
          items={accOpts([...liquid, ...holders])}
        />
      </Field>
      <Field label="To">
        <Picker
          name={entryField.to}
          initial={dup?.legs.find((l) => l.delta > 0)?.account}
          items={accOpts([...liquid, ...holders])}
        />
      </Field>
    </>
  )
}

function IncomeFields({ data, req, state }: EntrySectionProps) {
  const { dup } = state.defaults
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  return (
    <MoneyAccountField
      liquid={liquid}
      initial={req.account ?? dup?.legs.find((l) => !l.account.startsWith('@') && l.delta > 0)?.account}
    />
  )
}

function PersonFields({ data, req, state }: EntrySectionProps) {
  const { mode, linkedPurchase, setLinkedPurchase, linkedReference, setLinkedReference } = state
  const { settlement } = state.defaults
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  return (
    <>
      {settlement ? (
        <input type="hidden" name={entryField.person} value={settlement.person} />
      ) : (
        <Field label="Person">
          <Picker name={entryField.person} initial={req.person} items={peopleOpts(data.accounts)} />
        </Field>
      )}
      <MoneyAccountField liquid={liquid} initial={req.account} />
      {mode.startsWith('settle') && !settlement && (
        <LinkedPurchase
          purchase={req.purchase}
          linkedPurchase={linkedPurchase}
          setLinkedPurchase={setLinkedPurchase}
          linkedReference={linkedReference}
          setLinkedReference={setLinkedReference}
          recent={data.recent}
          voided={data.voided}
        />
      )}
    </>
  )
}

function LoanFields({ data, req }: EntrySectionProps) {
  const own = ownAccounts(data)
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  return (
    <>
      <Field label="Loan">
        <Picker name={entryField.loan} initial={req.account} items={accOpts(own.filter((a) => a.kind === 'loan'))} />
      </Field>
      <MoneyAccountField liquid={liquid} />
    </>
  )
}

function BalanceFields({ data, req, state }: EntrySectionProps) {
  const { mode, adjusted, setAdjustedAccount, adjusting, typedAmount, entryDefault } = state
  const own = ownAccounts(data)
  const holders = data.accounts.filter((a) => holdingKinds.includes(a.kind))
  return (
    <>
      {(mode === 'valuation' || mode === 'adjustment') && (
        <Field label="Account">
          <Picker
            name={entryField.account}
            initial={req.account ?? adjusted?.account}
            items={accOpts(mode === 'valuation' ? holders : own)}
            onPick={setAdjustedAccount}
          />
        </Field>
      )}
      {adjusting && (
        <OwedAfter
          kind={adjusting.kind}
          before={
            adjusting.balance - (req.action === 'correct' && adjusted?.account === adjusting.id ? adjusted.delta : 0)
          }
          change={typedAmount === undefined ? entryDefault : typedMoney(typedAmount)}
        />
      )}
    </>
  )
}

export function EntryModeFields(props: EntrySectionProps) {
  switch (props.state.mode) {
    case 'purchase':
      return <PurchaseBasics {...props} />
    case 'transfer':
      return <TransferFields {...props} />
    case 'income':
      return <IncomeFields {...props} />
    case 'refund':
    case 'cashback':
      return <CreditFields {...props} />
    case 'card-payment':
      return <CardPaymentFields {...props} />
    case 'lend':
    case 'borrow':
    case 'settle-in':
    case 'settle-out':
      return <PersonFields {...props} />
    case 'loan-draw':
      return <LoanFields {...props} />
    case 'valuation':
    case 'adjustment':
      return <BalanceFields {...props} />
    default:
      return null
  }
}
