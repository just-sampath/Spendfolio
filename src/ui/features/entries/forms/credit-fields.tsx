import { ChevronDown } from 'lucide-react'
import { liquidKinds } from '../../../../domain/model'
import { fmt } from '../../../../domain/math'
import { Field } from '../../../shared/components/panels'
import { ReadNotice } from '../../../shared/components/reading'
import { CreditApplication } from '../reward-fields'
import { entryField, refundShareField } from '../field-contract'
import { Amount, Picker, accOpts, optionBlank, FundingRows } from '../form-fields'
import { typedMoney } from '../entry-amount'
import { LinkedPurchase, BillField, categoryOptions } from './fields'
import type { EntrySectionProps } from './entry-section-props'

export function CreditFields({ data, req, state }: EntrySectionProps) {
  const {
    mode,
    cashbackAccount,
    setCashbackAccount,
    linkedPurchase,
    setLinkedPurchase,
    linkedReference,
    setLinkedReference,
    refundPurchase,
    refundRead,
    displayedClaim,
    claim,
    manualRefund,
    setRefundOwner,
  } = state
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const cards = data.accounts.filter((a) => a.kind === 'card')
  return (
    <>
      <Field label="Credited to">
        <select
          name={entryField.account}
          data-live=""
          value={cashbackAccount}
          required
          onChange={(e) => setCashbackAccount(e.target.value)}
        >
          {optionBlank}
          {accOpts([...liquid, ...cards])}
        </select>
      </Field>
      <LinkedPurchase
        purchase={req.purchase}
        linkedPurchase={linkedPurchase}
        setLinkedPurchase={setLinkedPurchase}
        linkedReference={linkedReference}
        setLinkedReference={setLinkedReference}
        recent={data.recent}
        voided={data.voided}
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
              <label className="check wide">
                <input
                  type="checkbox"
                  checked={manualRefund}
                  onChange={(event) => setRefundOwner({ purchase: displayedClaim.id, manual: event.target.checked })}
                />{' '}
                Allocate the credit to specific owners
              </label>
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
                        (claim ? ' · ' + fmt(share.amount - share.refunded) : '')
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

export function CardPaymentFields({ data, req, state }: EntrySectionProps) {
  const {
    selectedCard,
    setCard,
    typedAmount,
    rows,
    setPaymentTotal,
    linkedPurchase,
    setLinkedPurchase,
    linkedReference,
    setLinkedReference,
  } = state
  const cards = data.accounts.filter((a) => a.kind === 'card')
  return (
    <>
      <Field label="Credit card">
        <select
          name={entryField.card}
          data-live=""
          value={selectedCard}
          required
          onChange={(e) => setCard(e.target.value)}
        >
          {optionBlank}
          {accOpts(cards)}
        </select>
      </Field>
      <BillField statements={data.statements} card={selectedCard} initial={req.statement} />
      <FundingRows
        data={data}
        mode="payment"
        permitted={[...liquidKinds, 'person']}
        firstAmount={typedAmount === undefined ? undefined : typedMoney(typedAmount)}
        prefill={rows.current.payment}
        onTotal={setPaymentTotal}
      />
      <details className="wide form-details">
        <summary>
          Paid directly by a friend? <ChevronDown size={15} />
        </summary>
        <LinkedPurchase
          purchase={req.purchase}
          linkedPurchase={linkedPurchase}
          setLinkedPurchase={setLinkedPurchase}
          linkedReference={linkedReference}
          setLinkedReference={setLinkedReference}
          recent={data.recent}
          voided={data.voided}
          mandatory={true}
        />
      </details>
      <p className="notice wide">A card payment moves money. It is not another expense.</p>
    </>
  )
}
