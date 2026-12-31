import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { liquidKinds } from '../../../../../domain/core/model'
import { fmt } from '../../../../../domain/core/math'
import { Field } from '../../../../shared/components/panels'
import { ReadNotice } from '../../../../shared/components/reading'
import { CreditApplication } from '../../fields/reward-fields'
import { entryField, refundShareField } from '../../field-contract'
import { Amount, Picker, accOpts, optionBlank, FundingRows } from '../../fields/form-fields'
import { typedMoney } from '../../fields/entry-amount'
import { LinkedPurchase, BillField, categoryOptions } from '../../fields/fields'
import { entryLinkId } from '../../fields/entry-link'
import type { EntryRequest, ScreenProps } from '../../../../shared/core/types'
import type { EntryState } from './entry-section-props'
import { Select, Tick } from '../../../../shared/components/inputs'

export function CreditFields({
  data,
  purchase,
  mode,
  cashbackAccount,
  setCashbackAccount,
  purchaseLink,
  setEntryLink,
  refundPurchase,
  refundRead,
  displayedClaim,
  claim,
  manualRefund,
  setRefundOwner,
}: Pick<
  EntryState,
  | 'mode'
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
> &
  Pick<EntryRequest, 'purchase'> & {
    data: Pick<ScreenProps['data'], 'accounts' | 'recent' | 'statements' | 'catalog'>
  }) {
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const cards = data.accounts.filter((a) => a.kind === 'card')
  return (
    <>
      <Field label="Credited to" wide="phone">
        <Select
          name={entryField.account}
          data-live=""
          value={cashbackAccount}
          required
          onChange={(e) => setCashbackAccount(e.target.value)}
        >
          {optionBlank}
          {accOpts([...liquid, ...cards])}
        </Select>
      </Field>
      <LinkedPurchase
        key={mode}
        purchase={purchase}
        selection={purchaseLink}
        selectPurchase={setEntryLink}
        recent={data.recent}
        mandatory={mode === 'refund'}
      />
      {mode === 'cashback' && cards.some((c) => c.id === cashbackAccount) && (
        <CreditApplication key={cashbackAccount} statements={data.statements} card={cashbackAccount} />
      )}
      {mode === 'refund' && (
        <>
          {refundPurchase ? (
            <div className="wide">
              <ReadNotice
                read={refundRead}
                loading="Reading original purchase shares…"
                updating="Updating original purchase shares…"
              />
            </div>
          ) : (
            <p className="caption wide">Choose an original purchase or enter its reference.</p>
          )}
          {displayedClaim && (
            <>
              <p className="notice wide">
                The default refund is allocated across remaining original shares. Choose specific owners to change that.
              </p>
              <Tick
                wide
                checked={manualRefund}
                onChange={(event) => setRefundOwner({ purchase: displayedClaim.id, manual: event.target.checked })}
              >
                Allocate the credit to specific owners
              </Tick>
              {manualRefund && (
                <div className="form-set wide" key={displayedClaim.id}>
                  <Amount
                    label={'Your refund' + (claim ? ' (remaining ' + fmt(claim.own - claim.ownRefunded) + ')' : ' (₹)')}
                    name={entryField.ownRefund}
                    initial={0}
                  />
                  {displayedClaim.shares.map((share) => (
                    <Amount
                      key={share.person}
                      label={
                        (data.accounts.find((account) => account.id === share.person)?.name ?? 'Friend') +
                        ' refundable (₹)' +
                        (claim ? ', ' + fmt(share.amount - share.refunded) + ' left' : '')
                      }
                      name={refundShareField(share.person)}
                      initial={0}
                    />
                  ))}
                </div>
              )}
              <Field label="Refund category" hint="Blank uses the original category." wide>
                <Picker
                  name={entryField.refundCategory}
                  required={false}
                  items={categoryOptions(data.catalog.categories)}
                />
              </Field>
            </>
          )}
        </>
      )}
    </>
  )
}

export function CardPaymentFields({
  data,
  purchase,
  day,
  paymentBill,
  setPaymentBill,
  selectedCard,
  setCard,
  typedAmount,
  rows,
  setPaymentTotal,
  purchaseLink,
  setEntryLink,
}: Pick<
  EntryState,
  | 'selectedCard'
  | 'setCard'
  | 'paymentBill'
  | 'setPaymentBill'
  | 'typedAmount'
  | 'rows'
  | 'setPaymentTotal'
  | 'purchaseLink'
  | 'setEntryLink'
> &
  Pick<EntryRequest, 'purchase'> & {
    day: string
    data: Pick<ScreenProps['data'], 'accounts' | 'statements' | 'recent'>
  }) {
  // A link that is already set must be seen. After that, only the person opens or closes it.
  const [linked] = useState(Boolean(entryLinkId(purchaseLink, purchase)))
  const cards = data.accounts.filter((a) => a.kind === 'card')
  return (
    <>
      <Field label="Credit card" wide="phone">
        <Select
          name={entryField.card}
          data-live=""
          value={selectedCard}
          required
          onChange={(e) => setCard(e.target.value)}
        >
          {optionBlank}
          {accOpts(cards)}
        </Select>
      </Field>
      <BillField
        statements={data.statements}
        card={selectedCard}
        day={day}
        selected={paymentBill}
        onPick={setPaymentBill}
      />
      <FundingRows
        data={data}
        mode="payment"
        permitted={[...liquidKinds, 'person']}
        firstAmount={typedAmount === undefined ? undefined : typedMoney(typedAmount)}
        prefill={rows.current.payment}
        onTotal={setPaymentTotal}
      />
      <details className="wide form-details" open={linked || undefined}>
        <summary>
          Paid directly by a friend? <ChevronDown size={15} />
        </summary>
        <LinkedPurchase
          purchase={purchase}
          selection={purchaseLink}
          selectPurchase={setEntryLink}
          recent={data.recent}
          mandatory={true}
        />
      </details>
      <p className="notice wide">A card payment moves money. It is not another expense.</p>
    </>
  )
}
