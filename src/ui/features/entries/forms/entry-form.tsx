import { entryField, refundShareField } from '../field-contract'
import { Check, ChevronDown, Paperclip, ShieldCheck } from 'lucide-react'
import { holdingKinds, liquidKinds } from '../../../../domain/model'
import { dateName, fmt, localTime, sum } from '../../../../domain/math'
import { OwedAfter, owes } from '../owed-check'
import { CreditApplication } from '../reward-fields'
import { receiptTypes } from '../../../../data/repository'
import { ownAccounts } from '../../../shared/arrange'
import { Field, Money } from '../../../shared/components/panels'
import { Modal } from '../../../shared/components/dialog'
import { Button } from '../../../shared/components/button'
import { ReadNotice } from '../../../shared/components/reading'
import { EntryTypeMenu, EntryWhen } from '../editor-controls'
import { Picker, accOpts, Amount, FundingRows, asDraft, ShareRows, optionBlank, peopleOpts } from '../form-fields'
import { amountSlot } from '../form-draft'
import type { EntryRequest } from '../../../shared/types'
import {
  NameField,
  LinkedPurchase,
  NoteField,
  CategoryField,
  MoneyAccountField,
  ProjectField,
  BillField,
} from './fields'
import type { FormProps } from './form-shell'
import { AmountKeypad } from './amount-keypad'

import { useEntryController, entryModeLabels as types } from './use-entry-controller'
import { typedMoney } from '../entry-amount'

export function EntryForm({ form }: { form: FormProps<EntryRequest> }) {
  const { p, req, close, saving } = form
  const { data } = p
  const {
    defaults,
    mode,
    busy,
    problem,
    title,
    formDate,
    entryDay,
    setEntryDay,
    submit,
    needsOriginal,
    original,
    originalRead,
    originalEntry,
    claim,
    displayedClaim,
    refundPurchase,
    refundRead,
    sourceBlocked,
    linkedPurchase,
    setLinkedPurchase,
    linkedReference,
    setLinkedReference,
    manualRefund,
    setRefundOwner,
    selectedCard,
    setCard,
    receiptName,
    setReceiptName,
    entryDefault,
    rewardCard,
    setRewardCard,
    rewardPoints,
    setRewardPoints,
    cashbackAccount,
    setCashbackAccount,
    checkoutProgram,
    discount,
    useReward,
    visibleAmount,
    fundedAmount,
    adjusted,
    setAdjustedAccount,
    adjusting,
    amountInput,
    amountProblem,
    setAmountProblem,
    typedAmount,
    changeAmount,
    setPaymentTotal,
    keypadOpen,
    setKeypadOpen,
    amountMethod,
    showKeypad,
    useDeviceKeyboard,
    formRef,
    rows,
    draftProject,
    selectMode,
    saveAmount,
  } = useEntryController(form)
  const { sub, template, insurance, dup, sourceFunds, paidBy, spent, samePoints, settlement } = defaults
  const categories = data.catalog.categories
    .filter((c) => !c.archived)
    .map((c) => (
      <option key={c.id} value={c.id}>
        {c.name}
      </option>
    ))
  const liquid = data.accounts.filter((a) => liquidKinds.includes(a.kind))
  const cards = data.accounts.filter((a) => a.kind === 'card')
  const own = ownAccounts(data)
  const holders = data.accounts.filter((a) => holdingKinds.includes(a.kind))
  const projectOpts = data.projects.map((s) => (
    <option value={s.id} key={s.id}>
      {s.name}
    </option>
  ))
  const fast = req.kind === 'entry'
  const quickType = fast && ['purchase', 'income', 'transfer'].includes(mode)
  const singleNote = quickType && !req.action && !req.template && !req.holding && !req.subscription
  const useTemplates = quickType && !req.action && !req.holding && !req.subscription && mode === 'purchase'
  const simple = [
    'purchase',
    'income',
    'transfer',
    'refund',
    'cashback',
    'adjustment',
    'lend',
    'borrow',
    'settle-in',
    'settle-out',
    'loan-draw',
    'valuation',
  ].includes(mode)
  const amt = (
    <Amount
      key={amountSlot(mode)}
      label={
        mode === 'purchase'
          ? 'Full amount (₹)'
          : mode === 'valuation'
            ? 'Absolute holding value (₹)'
            : mode === 'adjustment'
              ? 'Signed change (₹)'
              : 'Amount (₹)'
      }
      name={entryField.amount}
      initial={entryDefault}
      prominent
      onValue={changeAmount}
      inputRef={amountInput}
      inputMode={amountMethod === 'keypad' ? 'none' : 'decimal'}
      error={amountProblem}
      suffix={
        mode === 'valuation'
          ? 'Enter the confirmed value; only its difference is posted.'
          : mode === 'adjustment'
            ? owes(adjusting?.kind)
              ? 'Use a minus sign to add to what you owe.'
              : 'Use a minus sign to reduce this balance.'
            : undefined
      }
    />
  )
  const body = (
    <>
      {!req.subscription && !req.holding && !req.action && !settlement && !['amend', 'reversal'].includes(mode) && (
        <div className="entry-type wide">
          <div className="segmented" role="group" aria-label="Common entry types">
            {(['purchase', 'income', 'transfer'] as const).map((k) => (
              <button type="button" key={k} aria-pressed={mode === k} onClick={() => selectMode(k)}>
                {types[k]}
              </button>
            ))}
          </div>
          <EntryTypeMenu types={types} selected={mode} pick={selectMode} />
        </div>
      )}
      {mode === 'reversal' ? (
        <p className="notice wide">
          This adds a separate reversing entry for <strong>{originalEntry?.label ?? 'the selected posting'}</strong>.
          The original stays visible, marked as reversed. Keep its own date if it never happened. Use the day the money
          came back if it did.
        </p>
      ) : null}
      <div className="form-grid wide" key={['amend', 'reversal'].includes(mode) ? mode + originalEntry?.id : 'entry'}>
        {settlement && (
          <div className="settlement-preview wide" role="group" aria-label="Linked settlement">
            <div>
              <span className="eyebrow">{settlement.remaining > 0 ? 'REIMBURSEMENT' : 'REPAYMENT'}</span>
              <strong>{settlement.label}</strong>
              <small>
                {data.accounts.find((a) => a.id === settlement.person)?.name} · {dateName(settlement.day, true)}
              </small>
            </div>
            <div className="settlement-remaining">
              <small>Outstanding</small>
              <Money value={Math.abs(settlement.remaining)} />
            </div>
            <p>The outstanding amount is filled in. Change it for a partial settlement.</p>
          </div>
        )}
        {simple && amt}
        {useTemplates && (
          <div className="entry-switches wide">
            <button type="button" className="button secondary small" onClick={() => p.open({ kind: 'batch' })}>
              Several at once
            </button>
            {data.templates.length > 0 && (
              <div className="pick-template" role="group" aria-label="Quick templates">
                {data.templates.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    className="badge soft"
                    onClick={() => p.open({ ...req, template: t.id })}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {!singleNote && (
          <NameField
            mode={mode}
            initial={
              mode === 'reversal'
                ? 'Reversal · ' + (originalEntry?.label ?? 'entry')
                : mode === 'amend'
                  ? originalEntry?.label
                  : (dup?.label ??
                    sub?.name ??
                    insurance?.name ??
                    template?.name ??
                    (settlement
                      ? ((settlement.remaining > 0 ? 'Reimbursement · ' : 'Repayment · ') + settlement.label).slice(
                          0,
                          100,
                        )
                      : undefined))
            }
            caption="Description"
          />
        )}
        {mode === 'purchase' && (
          <datalist id="entry-description-suggestions">
            {data.catalog.merchants.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        )}
        {singleNote && <NoteField initial={dup?.note ?? template?.note} />}
        {mode !== 'amend' && (
          <EntryWhen
            label="Date"
            type="date"
            name={entryField.day}
            max={p.day}
            required
            initial={formDate}
            onToday={p.todayForAction}
            onValue={setEntryDay}
          />
        )}
        <EntryWhen
          label="Time"
          type="time"
          name={entryField.time}
          required={mode !== 'amend'}
          hint={
            mode === 'amend'
              ? 'Leave blank if historical time is unknown.'
              : req.action === 'correct' && !dup?.time
                ? 'Original time is unknown; enter the corrected posting’s actual time.'
                : undefined
          }
          initial={
            mode === 'amend' || mode === 'reversal'
              ? (originalEntry?.time ?? (mode === 'amend' ? '' : localTime()))
              : req.action === 'correct'
                ? (dup?.time ?? '')
                : localTime()
          }
        />
        {mode === 'purchase' && (
          <>
            <CategoryField
              categories={categories}
              initial={dup?.category ?? sub?.category ?? template?.category ?? (insurance ? 'other' : undefined)}
            />
            {data.rewardPrograms.some((x) => x.checkout) && (
              <details className="wide form-details" open={Boolean(samePoints) || undefined}>
                <summary>
                  Points used at checkout <ChevronDown size={15} />
                </summary>
                <Field label="Redeem from">
                  <select
                    value={rewardCard}
                    onChange={(e) => {
                      setRewardCard(e.target.value)
                      setRewardPoints('')
                    }}
                  >
                    <option value="">No points redeemed</option>
                    {data.rewardPrograms
                      .filter((x) => x.checkout && data.accounts.some((a) => a.id === x.card && !a.archived))
                      .map((x) => (
                        <option key={x.id} value={x.card}>
                          {x.name} · {data.accounts.find((a) => a.id === x.card)?.name}
                        </option>
                      ))}
                  </select>
                </Field>
                {useReward && (
                  <>
                    <p className="caption">
                      {sum(data.rewards.filter((r) => r.card === rewardCard).map((r) => r.points)).toLocaleString(
                        'en-IN',
                      )}{' '}
                      points recorded · {checkoutProgram?.checkout?.points} points ={' '}
                      {fmt(checkoutProgram?.checkout?.value ?? 0)}
                    </p>
                    <Field label="Points used">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        required
                        value={rewardPoints}
                        onChange={(e) => setRewardPoints(e.target.value)}
                      />
                    </Field>
                    <div className="notice checkout-breakdown">
                      <div>
                        <small>Gross checkout</small>
                        <strong>{fmt(visibleAmount ?? 0)}</strong>
                      </div>
                      <div>
                        <small>Points discount</small>
                        <strong>{discount === undefined ? '—' : fmt(discount)}</strong>
                      </div>
                      <div>
                        <small>Net to pay</small>
                        <strong>
                          {discount === undefined || fundedAmount === undefined || fundedAmount < 0
                            ? 'Check amounts'
                            : fmt(fundedAmount)}
                        </strong>
                      </div>
                      <small className="checkout-explainer">
                        Split funding and friend shares apply only to this net actual expense.
                      </small>
                    </div>
                  </>
                )}
              </details>
            )}
            {fundedAmount === 0 && useReward ? (
              <p className="notice wide">Fully covered by points; no payment-account movement.</p>
            ) : (
              <FundingRows
                data={p.data}
                mode="purchase"
                initial={paidBy}
                prefill={rows.current.purchase ?? asDraft(sourceFunds)}
                permitted={[...liquidKinds, 'card', 'loan']}
                gross={fundedAmount}
                day={entryDay ?? formDate}
                nextBill={req.action === 'correct' ? dup?.nextCycle : undefined}
              />
            )}
            <details
              className="wide form-details fast-details"
              open={
                req.project ||
                dup?.project ||
                req.person ||
                dup?.shares?.length ||
                rows.current.shares?.length ||
                draftProject
                  ? true
                  : undefined
              }
            >
              <summary>
                Share with friends or link a trip / project <ChevronDown size={15} />
              </summary>
              <div className="form-grid">
                <ProjectField projectOpts={projectOpts} initial={req.project ?? dup?.project} />
                <ShareRows
                  accounts={p.data.accounts}
                  person={req.person}
                  prefill={
                    rows.current.shares ?? asDraft(dup?.shares?.map((s) => ({ account: s.person, amount: s.amount })))
                  }
                  gross={fundedAmount}
                />
              </div>
            </details>
          </>
        )}
        {mode === 'transfer' && (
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
        )}
        {mode === 'income' && (
          <MoneyAccountField
            liquid={liquid}
            initial={req.account ?? dup?.legs.find((l) => !l.account.startsWith('@') && l.delta > 0)?.account}
          />
        )}
        {(mode === 'refund' || mode === 'cashback') && (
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
              <CreditApplication key={cashbackAccount} statements={p.data.statements} card={cashbackAccount} />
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
                      The default refund is allocated across remaining original shares. Choose specific owners to change
                      that.
                    </p>
                    <label className="check wide">
                      <input
                        type="checkbox"
                        checked={manualRefund}
                        onChange={(event) =>
                          setRefundOwner({ purchase: displayedClaim.id, manual: event.target.checked })
                        }
                      />{' '}
                      Allocate the credit to specific owners
                    </label>
                    {manualRefund && (
                      <div className="form-set wide" key={displayedClaim.id}>
                        <Amount
                          label={
                            'Your refund' + (claim ? ' (remaining ' + fmt(claim.own - claim.ownRefunded) + ')' : ' (₹)')
                          }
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
                      <Picker name={entryField.refundCategory} required={false} items={categories} />
                    </Field>
                  </>
                )}
              </>
            )}
          </>
        )}
        {mode === 'card-payment' && (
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
              data={p.data}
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
        )}
        {(mode === 'lend' || mode === 'borrow' || mode === 'settle-in' || mode === 'settle-out') && (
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
        )}
        {mode === 'loan-draw' && (
          <>
            <Field label="Loan">
              <Picker
                name={entryField.loan}
                initial={req.account}
                items={accOpts(own.filter((a) => a.kind === 'loan'))}
              />
            </Field>
            <MoneyAccountField liquid={liquid} />
          </>
        )}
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
        {req.action === 'correct' && (
          <>
            <p className="notice wide">
              The original remains in history. A compensating entry and the corrected posting save atomically.
              {samePoints
                ? ' The points it used are filled in again. Clear them if none were used.'
                : spent
                  ? ' Its original redeemed points are returned to the recorded reward balance; choose checkout redemption explicitly again if the corrected purchase used points.'
                  : ''}{' '}
              Linked receipts remain with the original evidence.
            </p>
          </>
        )}
        {singleNote && (
          <details className="wide form-details custom-description">
            <summary>
              Custom description (optional) <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <NameField mode={mode} caption="Description" required={false} />
          </details>
        )}
        {mode !== 'reversal' && (
          <details className="wide form-details" open={mode === 'amend' || undefined}>
            <summary>
              {quickType ? 'Merchant, tags & receipt' : 'Merchant, tags, note & receipt'} <ChevronDown size={15} />
            </summary>
            <div className="form-grid">
              <Field label="Merchant">
                <input
                  list="known-merchants"
                  name={entryField.merchant}
                  maxLength={100}
                  autoComplete="off"
                  defaultValue={originalEntry?.merchant ?? dup?.merchant ?? template?.merchant}
                />
              </Field>
              <datalist id="known-merchants">
                {data.catalog.merchants.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <Field label="Tags, separated by commas">
                <input
                  name={entryField.tags}
                  list="known-tags"
                  maxLength={600}
                  defaultValue={originalEntry?.tags?.join(', ') ?? dup?.tags?.join(', ') ?? template?.tags?.join(', ')}
                />
              </Field>
              <datalist id="known-tags">
                {data.catalog.tags.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              {!singleNote && <NoteField initial={originalEntry?.note ?? dup?.note ?? template?.note} />}
              {mode !== 'amend' && req.action !== 'correct' && (
                <label className="receipt-file wide">
                  <Paperclip size={17} />
                  <span>
                    {receiptName || 'Attach a local receipt'}
                    <small>JPEG, PNG, WebP, PDF · up to 5 MiB</small>
                  </span>
                  <input
                    type="file"
                    name={entryField.receipt}
                    accept={receiptTypes.join(',')}
                    onChange={(e) => setReceiptName(e.target.files?.[0]?.name ?? '')}
                  />
                </label>
              )}
            </div>
          </details>
        )}
      </div>
      {needsOriginal && !original && (
        <div className="wide">
          <ReadNotice read={originalRead} loading="Reading original entry…" />
        </div>
      )}
    </>
  )
  const hasKeypad = fast && simple
  return (
    <Modal title={title} className={fast ? 'fast-entry-modal' : ''} close={close} saving={saving}>
      <form
        autoComplete="off"
        ref={formRef}
        onSubmit={submit}
        onFocusCapture={(event) => {
          const target = event.target as HTMLElement
          if (target === amountInput.current && target instanceof HTMLInputElement && target.inputMode === 'none')
            setKeypadOpen(true)
          else if (
            keypadOpen &&
            (target instanceof HTMLInputElement ||
              target instanceof HTMLSelectElement ||
              target instanceof HTMLTextAreaElement)
          )
            setKeypadOpen(false)
        }}
        onInvalidCapture={(e) => {
          const input = amountInput.current
          if (fast && input && !input.validity.valid) {
            e.preventDefault()
            if ((e.target as EventTarget) === input) {
              setAmountProblem(input.validationMessage)
              requestAnimationFrame(() => {
                if (input.isConnected) input.focus()
              })
            }
            return
          }
          let parent = (e.target as HTMLElement).parentElement
          while (parent) {
            if (parent instanceof HTMLDetailsElement) parent.open = true
            parent = parent.parentElement
          }
        }}
        className={'entry-form ' + (fast ? 'fast-entry' : '')}
      >
        <div className={fast ? 'entry-tape' : ''}>
          <fieldset className="form-grid editor-fields" disabled={saving}>
            {body}
          </fieldset>
        </div>
        {fast && problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        <div
          className={
            'modal-foot ' +
            (hasKeypad
              ? 'calculator-deck' + (keypadOpen ? ' keypad-open' : ' keypad-closed')
              : fast
                ? ''
                : 'form-feedback')
          }
        >
          {hasKeypad && (
            <AmountKeypad
              keypadOpen={keypadOpen}
              amountMethod={amountMethod}
              showKeypad={showKeypad}
              hideKeypad={() => setKeypadOpen(false)}
              useDeviceKeyboard={useDeviceKeyboard}
              saving={saving}
              busy={busy}
              mode={mode}
              amountInput={amountInput}
              changeAmount={changeAmount}
            />
          )}
          <div className="save-actions">
            <p>
              <ShieldCheck size={15} /> Stays on this device
            </p>
            <Button tone="secondary" disabled={saving || busy} onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              tone="primary"
              disabled={
                saving ||
                busy ||
                sourceBlocked ||
                (useReward && (discount === undefined || visibleAmount === undefined || discount > visibleAmount))
              }
            >
              {busy ? (
                'Saving…'
              ) : (
                <>
                  <Check size={17} />{' '}
                  {req.action === 'correct'
                    ? 'Save correction'
                    : fast && mode !== 'amend' && mode !== 'reversal'
                      ? saveAmount !== undefined
                        ? 'Save ' + fmt(saveAmount)
                        : 'Record entry'
                      : mode === 'reversal'
                        ? 'Record reversal'
                        : 'Save'}
                </>
              )}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
