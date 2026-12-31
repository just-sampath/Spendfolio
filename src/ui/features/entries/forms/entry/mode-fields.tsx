import { holdingKinds, liquidKinds } from '../../../../../domain/core/model'
import { ownAccounts } from '../../../../shared/core/arrange'
import { Field } from '../../../../shared/components/panels'
import { entryField } from '../../field-contract'
import { Picker, accOpts, peopleOpts } from '../../fields/form-fields'
import { OwedAfter } from '../../fields/owed-check'
import { typedMoney } from '../../fields/entry-amount'
import { isBalanceMode } from './balance-account'
import { LinkedPurchase, MoneyAccountField } from '../../fields/fields'
import { PurchaseBasics } from './purchase-fields'
import { CreditFields, CardPaymentFields } from './credit-fields'
import type { EntryRequest, ScreenProps } from '../../../../shared/core/types'
import type { EntryState } from './entry-section-props'

type Accounts = ScreenProps['data']['accounts']

function TransferFields({
  accounts,
  account,
  source: dup,
}: {
  accounts: Accounts
  account: EntryRequest['account']
  source: EntryState['defaults']['dup']
}) {
  const liquid = accounts.filter((a) => liquidKinds.includes(a.kind))
  const holders = accounts.filter((a) => holdingKinds.includes(a.kind))
  return (
    <>
      <Field label="From">
        <Picker
          name={entryField.from}
          initial={account ?? dup?.legs.find((l) => l.delta < 0)?.account}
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

function IncomeFields({
  accounts,
  account,
  source: dup,
}: {
  accounts: Accounts
  account: EntryRequest['account']
  source: EntryState['defaults']['dup']
}) {
  const liquid = accounts.filter((a) => liquidKinds.includes(a.kind))
  return (
    <MoneyAccountField
      liquid={liquid}
      initial={account ?? dup?.legs.find((l) => !l.account.startsWith('@') && l.delta > 0)?.account}
    />
  )
}

function PersonFields({
  accounts,
  account,
  person,
  purchase,
  recent,
  settlement,
  mode,
  purchaseLink,
  setEntryLink,
}: Pick<EntryState, 'mode' | 'purchaseLink' | 'setEntryLink'> &
  Pick<EntryRequest, 'account' | 'person' | 'purchase'> & {
    accounts: Accounts
    recent: ScreenProps['data']['recent']
    settlement: EntryState['defaults']['settlement']
  }) {
  const liquid = accounts.filter((a) => liquidKinds.includes(a.kind))
  return (
    <>
      {settlement ? (
        <input type="hidden" name={entryField.person} value={settlement.person} />
      ) : (
        <Field label="Person">
          <Picker name={entryField.person} initial={person} items={peopleOpts(accounts)} />
        </Field>
      )}
      <MoneyAccountField liquid={liquid} initial={account} />
      {mode.startsWith('settle') && !settlement && (
        <LinkedPurchase
          key={mode}
          purchase={purchase}
          selection={purchaseLink}
          selectPurchase={setEntryLink}
          recent={recent}
        />
      )}
    </>
  )
}

function LoanFields({
  data,
  account,
}: {
  data: Pick<ScreenProps['data'], 'accounts'>
  account: EntryRequest['account']
}) {
  const own = ownAccounts(data)
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  return (
    <>
      <Field label="Loan">
        <Picker name={entryField.loan} initial={account} items={accOpts(own.filter((a) => a.kind === 'loan'))} />
      </Field>
      <MoneyAccountField liquid={liquid} />
    </>
  )
}

function BalanceFields({
  action,
  mode,
  adjusted,
  balanceAccounts,
  balanceAccount,
  setBalanceAccount,
  adjusting,
  typedAmount,
  entryDefault,
}: Pick<
  EntryState,
  | 'mode'
  | 'adjusted'
  | 'balanceAccounts'
  | 'balanceAccount'
  | 'setBalanceAccount'
  | 'adjusting'
  | 'typedAmount'
  | 'entryDefault'
> & { action: EntryRequest['action'] }) {
  return (
    <>
      {isBalanceMode(mode) && (
        <Field label="Account">
          <Picker
            name={entryField.account}
            selected={balanceAccount?.id ?? ''}
            items={accOpts(balanceAccounts)}
            onPick={setBalanceAccount}
          />
        </Field>
      )}
      {adjusting && (
        <OwedAfter
          key={adjusting.id}
          kind={adjusting.kind}
          before={adjusting.balance - (action === 'correct' && adjusted?.account === adjusting.id ? adjusted.delta : 0)}
          change={typedAmount === undefined ? entryDefault : typedMoney(typedAmount)}
        />
      )}
    </>
  )
}

export function EntryModeFields({
  data,
  req,
  state,
}: {
  data: Pick<ScreenProps['data'], 'accounts' | 'statements' | 'recent' | 'catalog'>
  req: Pick<EntryRequest, 'action' | 'account' | 'person' | 'purchase'>
  state: Pick<
    EntryState,
    | 'mode'
    | 'defaults'
    | 'fundedAmount'
    | 'useReward'
    | 'rows'
    | 'entryDay'
    | 'formDate'
    | 'cashbackAccount'
    | 'setCashbackAccount'
    | 'purchaseLink'
    | 'setEntryLink'
    | 'refundPurchase'
    | 'refundRead'
    | 'displayedClaim'
    | 'claim'
    | 'manualRefund'
    | 'setRefundOwner'
    | 'selectedCard'
    | 'setCard'
    | 'paymentBill'
    | 'setPaymentBill'
    | 'typedAmount'
    | 'setPaymentTotal'
    | 'adjusted'
    | 'balanceAccounts'
    | 'balanceAccount'
    | 'setBalanceAccount'
    | 'adjusting'
    | 'entryDefault'
  >
}) {
  const { accounts, recent } = data
  const { dup, settlement } = state.defaults
  switch (state.mode) {
    case 'purchase':
      return (
        <PurchaseBasics
          data={data}
          action={req.action}
          defaults={state.defaults}
          fundedAmount={state.fundedAmount}
          useReward={state.useReward}
          rows={state.rows}
          entryDay={state.entryDay}
          formDate={state.formDate}
        />
      )
    case 'transfer':
      return <TransferFields accounts={accounts} account={req.account} source={dup} />
    case 'income':
      return <IncomeFields accounts={accounts} account={req.account} source={dup} />
    case 'refund':
    case 'cashback':
      return (
        <CreditFields
          data={data}
          purchase={req.purchase}
          mode={state.mode}
          cashbackAccount={state.cashbackAccount}
          setCashbackAccount={state.setCashbackAccount}
          purchaseLink={state.purchaseLink}
          setEntryLink={state.setEntryLink}
          refundPurchase={state.refundPurchase}
          refundRead={state.refundRead}
          displayedClaim={state.displayedClaim}
          claim={state.claim}
          manualRefund={state.manualRefund}
          setRefundOwner={state.setRefundOwner}
        />
      )
    case 'card-payment':
      return (
        <CardPaymentFields
          data={data}
          purchase={req.purchase}
          day={state.entryDay ?? state.formDate}
          paymentBill={state.paymentBill}
          setPaymentBill={state.setPaymentBill}
          selectedCard={state.selectedCard}
          setCard={state.setCard}
          typedAmount={state.typedAmount}
          rows={state.rows}
          setPaymentTotal={state.setPaymentTotal}
          purchaseLink={state.purchaseLink}
          setEntryLink={state.setEntryLink}
        />
      )
    case 'lend':
    case 'borrow':
    case 'settle-in':
    case 'settle-out':
      return (
        <PersonFields
          accounts={accounts}
          account={req.account}
          person={req.person}
          purchase={req.purchase}
          recent={recent}
          settlement={settlement}
          mode={state.mode}
          purchaseLink={state.purchaseLink}
          setEntryLink={state.setEntryLink}
        />
      )
    case 'loan-draw':
      return <LoanFields data={data} account={req.account} />
    case 'valuation':
    case 'adjustment':
      return (
        <BalanceFields
          action={req.action}
          mode={state.mode}
          adjusted={state.adjusted}
          balanceAccounts={state.balanceAccounts}
          balanceAccount={state.balanceAccount}
          setBalanceAccount={state.setBalanceAccount}
          adjusting={state.adjusting}
          typedAmount={state.typedAmount}
          entryDefault={state.entryDefault}
        />
      )
    default:
      return null
  }
}
