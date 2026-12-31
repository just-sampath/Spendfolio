import { useState } from 'react'
import type { FormEvent } from 'react'
import type { ReviewView } from '../../../../domain/statements/statement-reconciliation-work'
import type { Account } from '../../../../domain/core/model'
import { liquidKinds } from '../../../../domain/core/model'
import { fmt, sum } from '../../../../domain/core/math'
import { sourceRow } from '../../../../domain/statements/statement-reconciliation'
import type { ReviewPosting, ReviewRowRef } from '../../../../domain/statements/statement-reconciliation'
import { defaultStatementPreferences } from '../../../../domain/statements/statement-validation'
import type { StatementImportRow } from '../../../../domain/statements/statement-import'
import { Field } from '../../../shared/components/panels'
import { errorText } from '../../../shared/core/errors'
import { submittedForm } from '../../../shared/forms/form-data'
import { useStatementDraft } from '../review/statement-drafts'
import type { ScreenProps } from '../../../shared/core/types'
import { entryType, day, charge, displayTime, printedTime } from '../review/review-labels'
import type { Save } from '../review/review-labels'
import { reviewPosting } from '../commands/posting'
import { isStatementDraftField, statementField } from '../field-contract'
import type { StatementDraftField } from '../field-contract'
import { Button } from '../../../shared/components/button'
import { NumberInput, Select, TextInput, Tick, TimeInput } from '../../../shared/components/inputs'
import { usePostingEvidence } from './use-posting-evidence'
import { PaymentSources } from './posting-payment-sources'
import { PurchaseLink } from './posting-purchase-link'
import { EmiFields } from './posting-emi-fields'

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
  const {
    needsPurchase,
    historyRead,
    laterAccountsRead,
    purchaseRead,
    suggestedFrom,
    addedLater,
    purchases,
    pickedPurchase,
    purchaseGone,
    paymentUnverified,
    originalUnverified,
  } = usePostingEvidence({
    ledger,
    rev,
    card: view.source.card,
    effective: availableDate || row.day,
    kind,
    description: row.description,
    purchase,
    liquid: options.filter((account) => account.kind !== 'person'),
  })
  async function submit(e: FormEvent<HTMLFormElement>) {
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
    let posting
    try {
      posting = reviewPosting(submittedForm(e.currentTarget), {
        kind,
        availableDate,
        timeFilled,
        paidSources,
        pickedPurchase,
        hasProjects: !!projects.length,
        grouped,
        plan,
      })
    } catch (err) {
      setError(errorText(err))
      return
    }
    if (!posting) return
    setError('')
    await save(
      { type: 'post', rows: refs, posting, ...(distinct ? { distinct: true } : {}) },
      'Movement posted once and linked to the source.',
    )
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
        <Button size="compact" disabled={disabled} onClick={() => manual('')}>
          Open Activity
        </Button>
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
        <Select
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
        </Select>
      </Field>
      {kind && (
        <>
          <Field label="Ledger description">
            <TextInput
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
              <Select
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
              </Select>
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
              <TimeInput
                name={statementField.time}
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
                <Select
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
                </Select>
              </Field>
              {!!projects.length && (
                <Field label="Trip or project">
                  <Select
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
                  </Select>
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
            <PaymentSources
              options={options}
              paidSources={paidSources}
              setPaidSources={setPaidSources}
              paidFrom={paidFrom}
              setPaidFrom={setPaidFrom}
              suggestedFrom={suggestedFrom}
              addedLater={addedLater}
              historyRead={historyRead}
              laterAccountsRead={laterAccountsRead}
              amount={amount}
              field={field}
              setAccept={setAccept}
              disabled={disabled}
            />
          )}
          {needsPurchase && (
            <PurchaseLink
              kind={kind}
              purchase={purchase}
              setPurchase={setPurchase}
              purchases={purchases}
              pickedPurchase={pickedPurchase}
              purchaseGone={purchaseGone}
              accounts={accounts}
              historyRead={historyRead}
              purchaseRead={purchaseRead}
              field={field}
              disabled={disabled}
            />
          )}
          {kind === 'reward-credit' && (
            <>
              <Field label="Actual points redeemed">
                <NumberInput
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
            <EmiFields
              plans={plans}
              plan={plan}
              setPlan={setPlan}
              grouped={grouped}
              source={view.source}
              refs={refs}
              field={field}
              disabled={disabled}
            />
          )}
          <Tick
            name={statementField.confirmPost}
            checked={accept}
            onChange={(e) => setAccept(e.target.checked)}
            disabled={disabled || paymentUnverified || originalUnverified}
          >
            {distinct
              ? 'I checked the suggested match. This is a different transaction.'
              : 'I checked the type, date, time and amount. This is not already in the ledger.'}{' '}
            Post and link this movement.
          </Tick>
        </>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <Button
          disabled={disabled}
          onClick={() => manual(kind === 'payment' ? 'card-payment' : kind === 'fees' ? 'purchase' : kind || '')}
        >
          {kind === 'emi' ? 'Open EMI plans' : kind ? 'Use manual entry instead' : 'Open Activity'}
        </Button>
        <Button
          type="submit"
          tone="primary"
          disabled={
            disabled || paymentUnverified || originalUnverified || !kind || !accept || !availableDate || !pickedTime
          }
        >
          Post {fmt(amount)}
        </Button>
      </div>
    </form>
  )
}
