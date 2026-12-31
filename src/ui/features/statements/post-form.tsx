import { previousPayer, purchasesToLink } from '../../../domain/statement-choices'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ReviewView } from '../../../domain/statement-reconciliation-work'
import type { Account, Claim, Entry } from '../../../domain/model'
import { liquidKinds } from '../../../domain/model'
import { addMonths, fmt, sum, today } from '../../../domain/math'
import { emiParts, rowBindings, sourceRow } from '../../../domain/statement-reconciliation'
import type { ReviewPosting, ReviewRowRef } from '../../../domain/statement-reconciliation'
import { defaultStatementPreferences } from '../../../domain/statement-validation'
import type { StatementImportRow } from '../../../domain/statement-import'
import { Field } from '../../shared/components/panels'
import { errorText } from '../../shared/errors'
import { submittedForm } from '../../shared/form-data'
import { ReadNotice, useRead } from '../../shared/components/reading'
import { useStatementDraft } from './statement-drafts'
import type { ScreenProps } from '../../shared/types'
import { entryType, names, day, charge, displayTime, printedTime } from './review-labels'
import type { Save } from './review-labels'
import { reviewPosting } from './commands/posting'
import {
  isStatementDraftField,
  statementField,
  statementFundingAccount,
  statementFundingAmount,
  statementFundingLimit,
  statementInstallmentDraft,
  statementRefundDraft,
  statementRefundShare,
} from './field-contract'
import type { StatementDraftField } from './field-contract'

type PurchaseChoice = { e: Entry; claim: Claim }
export function PostForm({
  accounts: allAccounts,
  plans: allPlans,
  catalog,
  projects,
  ledger,
  rev,
  view,
  row,
  refs,
  types,
  grouped,
  disabled,
  save,
  manual,
  distinct,
}: {
  accounts: ScreenProps['data']['accounts']
  plans: ScreenProps['data']['plans']
  catalog: ScreenProps['data']['catalog']
  projects: ScreenProps['data']['projects']
  ledger: ScreenProps['ledger']
  rev: ScreenProps['rev']
  view: ReviewView
  row: StatementImportRow
  refs: ReviewRowRef[]
  types: ReviewPosting['kind'][]
  grouped: boolean
  disabled: boolean
  save: Save
  manual: (kind: string) => void
  distinct: boolean
}) {
  const scope = 'post:' + JSON.stringify(refs)
  const [kind, setKind] = useStatementDraft<ReviewPosting['kind'] | ''>(row.id, scope + ':kind', '')
  const [accept, setAccept] = useState(false),
    [error, setError] = useState('')
  const [fields, setFields] = useStatementDraft<Partial<Record<StatementDraftField, string>>>(
    row.id,
    scope + ':fields',
    {},
  )
  const field = (name: StatementDraftField, fallback = '') => fields[name] ?? fallback
  const updateField = (name: StatementDraftField, value: string) =>
    setFields((current) => ({ ...current, [name]: value }))
  const [purchase, setPurchase] = useStatementDraft(row.id, scope + ':purchase', '')
  const [plan, setPlan] = useStatementDraft(row.id, scope + ':plan', '')
  const [paidSources, setPaidSources] = useStatementDraft(row.id, scope + ':sources', 1)
  const [paidFrom, setPaidFrom] = useStatementDraft<string | undefined>(row.id, scope + ':paid-from', undefined)
  const sourceRows = refs.map((x) => sourceRow(view.source, x.row))
  const shownDates = sourceRows.every((r) => r.day === row.day) ? [row.day] : []
  const [pickedDate, setDate] = useStatementDraft(row.id, scope + ':date', shownDates.length === 1 ? shownDates[0] : '')
  const defaultTime =
    view.source.reviewed.defaultTime ??
    view.validation?.preferences.missingTime ??
    defaultStatementPreferences.missingTime
  const sourceTime = printedTime(row, view.source)
  const [pickedTime, setTime] = useStatementDraft(
    row.id,
    scope + ':time',
    shownDates.length === 1 && shownDates[0] === row.day ? (sourceTime ?? defaultTime) : defaultTime,
  )
  const [timeFilled, setTimeFilled] = useStatementDraft(
    row.id,
    scope + ':time-filled',
    !(shownDates.length === 1 && shownDates[0] === row.day && sourceTime),
  )
  const availableDate = shownDates.includes(pickedDate) ? pickedDate : shownDates.length === 1 ? shownDates[0] : ''
  const amount = sum(sourceRows.map((r) => r.amount))
  const options = allAccounts.filter((a) => !a.archived && [...liquidKinds, 'person'].includes(a.kind))
  const plans = allPlans.filter(
    (x) =>
      x.debt === view.source.card &&
      x.cardTerms &&
      x.emiAccount &&
      !x.closed &&
      !x.cancelled &&
      x.installments.some((i) => !i.actual),
  )
  const installments = plans.find((x) => x.id === plan)?.installments.filter((x) => !x.actual) ?? []
  const needsPurchase = kind === 'refund' || kind === 'cashback' || kind === 'payment'
  const liquid = options.filter((account) => account.kind !== 'person')
  const effective = availableDate || row.day
  const paymentScope =
    kind === 'payment'
      ? JSON.stringify([view.source.card, effective, liquid.map((account) => [account.id, account.name])])
      : undefined
  const historyScope = needsPurchase ? JSON.stringify([view.source.card, effective]) : undefined
  const historyRead = useRead(historyScope, rev, async () => {
    const entries = await ledger.movements(view.source.card, addMonths(effective, -6), effective)
    return { entries, previousPayer: previousPayer(entries) }
  })
  const laterAccountsRead = useRead(paymentScope, rev, async () => {
    const accounts = await Promise.all(
      liquid.map(async (account) =>
        (await ledger.movements(account.id, effective, today()))
          .filter((entry) => entry.kind === 'opening')
          .map((entry) => ({ name: account.name, day: entry.day })),
      ),
    )
    return accounts.flat()
  })
  const history = historyRead.updating ? undefined : historyRead.value
  // The source suggestion and original-purchase choices share the same card history read.
  const preferredAccount = history?.previousPayer
  const suggestedFrom =
    preferredAccount && liquid.some((account) => account.id === preferredAccount) ? preferredAccount : ''
  const addedLater = laterAccountsRead.updating ? [] : (laterAccountsRead.value ?? [])
  const purchaseRead = useRead<PurchaseChoice[]>(history ? historyScope : undefined, rev, async () => {
    const active = purchasesToLink(history?.entries ?? [], row.description)
    return (
      await Promise.all(
        active.map(async (entry) => {
          const claim = await ledger.document<Claim>(entry.id)
          return claim?.type === 'claim' && !claim.reversed ? { e: entry, claim } : undefined
        }),
      )
    ).flatMap((choice) => (choice ? [choice] : []))
  })
  const purchases = history && !purchaseRead.updating ? (purchaseRead.value ?? []) : []
  const pickedPurchase = purchases.find((choice) => choice.e.id === purchase)
  const paymentUnverified =
    kind === 'payment' && (!history || laterAccountsRead.value === undefined || laterAccountsRead.updating)
  const originalUnverified = (kind === 'refund' || Boolean(needsPurchase && purchase)) && !pickedPurchase
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (
      disabled ||
      paymentUnverified ||
      originalUnverified ||
      !kind ||
      !accept ||
      !availableDate ||
      !pickedTime ||
      !types.includes(kind)
    )
      return
    const f = submittedForm(e.currentTarget)
    try {
      const posting = reviewPosting(f, {
        kind,
        availableDate,
        timeFilled,
        paidSources,
        pickedPurchase,
        hasProjects: !!projects.length,
        grouped,
        plan,
      })
      if (!posting) return
      setError('')
      void save(
        { type: 'post', rows: refs, posting, ...(distinct ? { distinct: true } : {}) },
        'Movement posted once and linked to the source.',
      )
    } catch (err) {
      setError(errorText(err))
    }
  }
  if (!types.length || !shownDates.length)
    return (
      <div className="notice">
        <strong>Record this separately if confirmed.</strong>
        <p>
          {!types.length
            ? 'This row’s issuer type is not clear enough to create a new movement here. A credit is not automatically a payment.'
            : 'These lines do not share the same printed transaction date.'}{' '}
          Check the original, use the appropriate ledger flow, then link the actual posting.
        </p>
        <button type="button" className="button small secondary" disabled={disabled} onClick={() => manual('')}>
          Open Activity
        </button>
      </div>
    )
  const accounts = new Map<string, Account>(allAccounts.map((a) => [a.id, a]))
  return (
    <form
      autoComplete="off"
      className="review-post-form"
      onSubmit={submit}
      onChange={(event) => {
        const target = event.target
        if (!(target instanceof HTMLInputElement && target.name === statementField.confirmPost)) setAccept(false)
        if (
          (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) &&
          target.hasAttribute('data-statement-draft')
        ) {
          const name = target.dataset.statementDraft || target.name
          if (isStatementDraftField(name)) updateField(name, target.value)
        }
      }}
    >
      <div className="review-post-summary">
        <span>New {charge(row) ? 'charge' : 'credit'} on this card</span>
        <strong>{fmt(amount)}</strong>
      </div>
      <Field label="Posting type">
        <select
          required
          value={kind}
          disabled={disabled}
          onChange={(e) => {
            setKind(e.target.value as ReviewPosting['kind'] | '')
            setPurchase('')
            setError('')
          }}
        >
          <option value="">Choose the confirmed type</option>
          {types.map((k) => (
            <option key={k} value={k}>
              {entryType[k]}
            </option>
          ))}
        </select>
      </Field>
      {kind && (
        <>
          <Field label="Ledger description">
            <input
              name={statementField.label}
              data-statement-draft=""
              maxLength={100}
              required
              defaultValue={field(statementField.label, row.description.slice(0, 100))}
              disabled={disabled}
            />
          </Field>
          <div className="review-date-grid two">
            <Field label="Effective date">
              <select
                value={availableDate}
                required
                disabled={disabled}
                onChange={(e) => {
                  // The blank choice must not reach the form, which would clear the confirmation.
                  if (!e.target.value) return e.stopPropagation()
                  setDate(e.target.value)
                  const time = e.target.value === row.day ? sourceTime : undefined
                  setTime(time ?? defaultTime)
                  setTimeFilled(time === undefined)
                }}
              >
                <option value="">Choose the printed date</option>
                {shownDates.map((d) => (
                  <option value={d} key={d}>
                    {day(d)}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Local transaction time"
              hint={
                timeFilled && pickedTime
                  ? displayTime(pickedTime) + ', filled in'
                  : availableDate === row.day && sourceTime === pickedTime
                    ? 'Read from the source. Verify before saving.'
                    : 'Enter the time from your records.'
              }
            >
              <input
                name={statementField.time}
                type="time"
                required
                disabled={disabled}
                value={pickedTime}
                onChange={(e) => {
                  setTime(e.target.value)
                  setTimeFilled(false)
                }}
              />
            </Field>
          </div>
          {kind === 'purchase' && (
            <>
              <Field label="Category">
                <select
                  name={statementField.category}
                  data-statement-draft=""
                  required
                  disabled={disabled}
                  defaultValue={field(statementField.category)}
                >
                  <option value="">Choose a category</option>
                  {catalog.categories
                    .filter((x) => !x.archived && x.id !== 'fees')
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </Field>
              {!!projects.length && (
                <Field label="Trip or project">
                  <select
                    name={statementField.project}
                    data-statement-draft=""
                    disabled={disabled}
                    defaultValue={field(statementField.project)}
                  >
                    <option value="">None</option>
                    {projects.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <p className="caption">
                This records only the printed card charge. Use manual entry first for split funding, friends’ shares or
                renewals, then link their card leg.
              </p>
            </>
          )}
          {kind === 'fees' && (
            <p className="caption">
              Records a standalone expense in Interest &amp; fees. Do not use this for a component already included in a
              billed EMI.
            </p>
          )}
          {kind === 'payment' && (
            <div className="review-pay-sources">
              <p className="caption">
                Choose the actual sending accounts. A card payment is not another expense. This printed payment is
                inside this cycle, not a payment after its close.
              </p>
              <div role="group" aria-label="Previous payment source">
                <ReadNotice read={historyRead} loading="Checking the last payment source…" />
              </div>
              <div role="group" aria-label="Accounts opened after payment">
                <ReadNotice read={laterAccountsRead} loading="Checking account opening dates…" />
              </div>
              {Array.from({ length: paidSources }, (_, i) => (
                <div key={i} className="review-date-grid two">
                  <Field
                    label={'Paid from ' + (i + 1)}
                    hint={
                      i === 0 && suggestedFrom && (paidFrom ?? suggestedFrom) === suggestedFrom
                        ? 'Used for the previous card payment. Check this payment’s actual source.'
                        : undefined
                    }
                  >
                    <select
                      name={statementFundingAccount(i)}
                      required
                      {...(i === 0
                        ? {
                            value: paidFrom ?? suggestedFrom,
                            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setPaidFrom(e.target.value),
                          }
                        : { 'data-statement-draft': '', defaultValue: field(statementFundingAccount(i)) })}
                      disabled={disabled}
                    >
                      <option value="">Choose the source account</option>
                      {options.map((x) => (
                        <option value={x.id} key={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={'Source amount ' + (i + 1) + ' (₹)'}>
                    <input
                      name={statementFundingAmount(i)}
                      data-statement-draft=""
                      defaultValue={field(statementFundingAmount(i), i === 0 ? (amount / 100).toFixed(2) : '')}
                      inputMode="decimal"
                      required
                      disabled={disabled}
                    />
                  </Field>
                </div>
              ))}
              {!!addedLater.length && (
                <p className="caption">
                  Added after this payment: {addedLater.map((x) => x.name + ' (' + day(x.day) + ')').join(', ')}. The
                  opening balance there may already include it. If so, reconcile that account after posting.
                </p>
              )}
              <div className="review-data-nav">
                {paidSources < Math.min(options.length, statementFundingLimit) && (
                  <button
                    type="button"
                    className="button small secondary"
                    disabled={disabled}
                    onClick={() => {
                      setPaidSources((n) => n + 1)
                      setAccept(false)
                    }}
                  >
                    Add another source
                  </button>
                )}
                {paidSources > 1 && (
                  <button
                    className="button small secondary"
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setPaidSources((n) => n - 1)
                      setAccept(false)
                    }}
                  >
                    Remove last source
                  </button>
                )}
              </div>
            </div>
          )}
          {needsPurchase && (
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
                <select
                  name={statementField.purchase}
                  value={purchase}
                  onChange={(e) => setPurchase(e.target.value)}
                  required={kind === 'refund'}
                  disabled={disabled}
                >
                  <option value="">{kind === 'refund' ? 'Choose the original purchase' : 'None'}</option>
                  {purchases.map(({ e }) => (
                    <option value={e.id} key={e.id}>
                      {day(e.day)} · {e.label} · {fmt(e.amount)}
                    </option>
                  ))}
                </select>
              </Field>
              {kind === 'refund' && !!pickedPurchase?.claim.shares.length && (
                <div className="review-date-grid two" key={purchase}>
                  <Field label="Your refund share (₹)">
                    <input
                      name={statementField.own}
                      data-statement-draft={statementRefundDraft(purchase, statementField.own)}
                      defaultValue={field(statementRefundDraft(purchase, statementField.own))}
                      required
                      inputMode="decimal"
                      disabled={disabled}
                    />
                  </Field>
                  {pickedPurchase.claim.shares.map((s) => (
                    <Field key={s.person} label={'Refund for ' + (accounts.get(s.person)?.name ?? 'friend') + ' (₹)'}>
                      <input
                        name={statementRefundShare(s.person)}
                        data-statement-draft={statementRefundDraft(purchase, statementRefundShare(s.person))}
                        defaultValue={field(statementRefundDraft(purchase, statementRefundShare(s.person)))}
                        required
                        inputMode="decimal"
                        disabled={disabled}
                      />
                    </Field>
                  ))}
                </div>
              )}
            </>
          )}
          {kind === 'reward-credit' && (
            <>
              <Field label="Actual points redeemed">
                <input
                  type="number"
                  name={statementField.points}
                  data-statement-draft=""
                  defaultValue={field(statementField.points)}
                  min="1"
                  max="10000000"
                  step="1"
                  inputMode="numeric"
                  required
                  disabled={disabled}
                />
              </Field>
              <p className="caption">
                The issuer credit must match the configured redemption rate, threshold and available points. A PDF line
                does not earn or expire points.
              </p>
            </>
          )}
          {kind === 'emi' && (
            <>
              <Field label="Converted card EMI">
                <select value={plan} onChange={(e) => setPlan(e.target.value)} required disabled={disabled}>
                  <option value="">Choose the converted plan</option>
                  {plans.map((x) => (
                    <option value={x.id} key={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Installment to post">
                <select
                  key={plan}
                  name={statementField.installment}
                  data-statement-draft={statementInstallmentDraft(plan)}
                  defaultValue={field(statementInstallmentDraft(plan))}
                  required
                  disabled={disabled}
                >
                  <option value="">Choose an unposted installment</option>
                  {installments.map((x) => (
                    <option value={x.id} key={x.id}>
                      {day(x.due)}
                    </option>
                  ))}
                </select>
              </Field>
              {!grouped ? (
                <>
                  <p className="caption">
                    Enter the actual split from the issuer. Leave a field blank only if that component was not charged.
                  </p>
                  <div className="review-date-grid two">
                    {emiParts.map((k) => (
                      <Field key={k} label={names[k] + ' (₹)'}>
                        <input
                          name={k}
                          data-statement-draft=""
                          defaultValue={field(k)}
                          inputMode="decimal"
                          disabled={disabled}
                          placeholder="0.00"
                        />
                      </Field>
                    ))}
                  </div>
                </>
              ) : (
                <div className="review-group-totals">
                  {refs.length <= 24
                    ? (() => {
                        try {
                          const { components } = rowBindings(view.source, refs, 'emi')
                          return (
                            components &&
                            emiParts
                              .filter((k) => components[k] !== 0)
                              .map((k) => (
                                <span key={k}>
                                  {names[k]} <b>{fmt(components[k])}</b>
                                </span>
                              ))
                          )
                        } catch {
                          return 'Check the selected components before posting.'
                        }
                      })()
                    : null}
                </div>
              )}
              <Field label="Issuer's remaining principal (₹), if known">
                <input
                  name={statementField.remaining}
                  data-statement-draft=""
                  defaultValue={field(statementField.remaining)}
                  inputMode="decimal"
                  disabled={disabled}
                />
              </Field>
            </>
          )}
          <label className="check">
            <input
              type="checkbox"
              name={statementField.confirmPost}
              checked={accept}
              onChange={(e) => setAccept(e.target.checked)}
              disabled={disabled || paymentUnverified || originalUnverified}
            />{' '}
            {distinct
              ? 'I checked the suggested match. This is a different transaction.'
              : 'I checked the type, date, time and amount. This is not already in the ledger.'}{' '}
            Post and link this movement.
          </label>
        </>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="button secondary"
          disabled={disabled}
          onClick={() => manual(kind === 'payment' ? 'card-payment' : kind === 'fees' ? 'purchase' : kind || '')}
        >
          {kind === 'emi' ? 'Open EMI plans' : kind ? 'Use manual entry instead' : 'Open Activity'}
        </button>
        <button
          className="button primary"
          disabled={
            disabled || paymentUnverified || originalUnverified || !kind || !accept || !availableDate || !pickedTime
          }
        >
          Post {fmt(amount)}
        </button>
      </div>
    </form>
  )
}
