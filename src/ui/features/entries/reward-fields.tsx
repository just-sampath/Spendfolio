import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Command, RewardRate, CashbackExpectation, RewardProgram } from '../../../domain/model'
import { fmt, localTime, newId, parseMoney, rupees, dateName, remainingBill } from '../../../domain/math'
import { rewardValue } from '../../../domain/rewards'
import { Field } from '../../shared/components/panels'
import { Modal } from '../../shared/components/dialog'
import { errorText } from '../../shared/errors'
import type { BeginEditorSave, ScreenProps, FormRequest } from '../../shared/types'

const val = (f: FormData, k: string) => String(f.get(k) ?? '').trim()
const money = (f: FormData, k: string) => parseMoney(val(f, k))
const opt = (f: FormData, k: string) => (val(f, k) ? money(f, k) : undefined)
export const safeValue = (rate: RewardRate | undefined, points: string | number) => {
  try {
    return rate && Number(points) > 0 ? rewardValue(rate, Number(points)) : undefined
  } catch {
    return undefined
  }
}
export function readStatementCredit(f: FormData) {
  const id = val(f, 'credit-statement')
  return id ? { id, amount: money(f, 'credit-applied'), minimum: opt(f, 'credit-minimum') } : undefined
}
const moneyInput = (label: string, name: string, initial?: number, required = false) => (
  <Field label={label}>
    <input
      type="text"
      inputMode="decimal"
      name={name}
      required={required}
      defaultValue={initial === undefined ? '' : rupees(initial)}
    />
  </Field>
)
export function CreditApplication({ p, card }: { p: ScreenProps; card: string }) {
  const [id, setId] = useState('')
  const bills = p.data.statements.filter((s) => s.card === card && remainingBill(s) > 0)
  if (!bills.length)
    return (
      <p className="caption wide">
        No outstanding statement selected. The actual issuer credit updates the posted card balance only.
      </p>
    )
  return (
    <fieldset className="wide reward-fieldset">
      <legend>Issuer-confirmed statement application</legend>
      <p className="caption">
        Only select a statement if the issuer confirms this credit reduces its outstanding bill. This is not a
        bank-to-card repayment; the printed statement remains unchanged.
      </p>
      <Field label="Apply to statement (optional)" wide>
        <select name="credit-statement" data-live="" value={id} onChange={(e) => setId(e.target.value)}>
          <option value="">Do not assume application</option>
          {bills.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} · {dateName(b.close, true)} · {fmt(remainingBill(b))} left
            </option>
          ))}
        </select>
      </Field>
      {id && (
        <>
          <div className="form-grid">
            {moneyInput('Amount issuer applied (₹)', 'credit-applied', undefined, true)}
            {moneyInput('Of that, confirmed minimum-due reduction (₹)', 'credit-minimum')}
          </div>
          <p className="caption">Leave minimum-due reduction blank unless the issuer separately confirms it.</p>
        </>
      )}
    </fieldset>
  )
}
function RateInputs({ prefix, rate }: { prefix: string; rate?: RewardRate }) {
  return (
    <div className="form-grid">
      <Field label="Number of points">
        <input type="number" min="1" step="1" name={prefix + '-points'} defaultValue={rate?.points ?? 1} required />
      </Field>
      {moneyInput('Equal to value (₹)', prefix + '-value', rate?.value, true)}
    </div>
  )
}
export default function RewardForm({
  p,
  req,
  close,
  after,
  beginSave,
  saving,
}: {
  p: ScreenProps
  req: FormRequest
  close: () => void
  after: (s: string) => void
  beginSave: BeginEditorSave
  saving: boolean
}) {
  const [id] = useState(newId),
    [card, setCard] = useState(req.account ?? ''),
    [problem, setProblem] = useState(''),
    [busy, setBusy] = useState(false)
  const program = p.data.rewardPrograms.find((x) => x.card === card)
  const [checkout, setCheckout] = useState(!!program?.checkout),
    [statement, setStatement] = useState(!!program?.statement)
  const [points, setPoints] = useState(''),
    [expectation, setExpectation] = useState<CashbackExpectation>(),
    [loading, setLoading] = useState(req.kind === 'cashback-expectation')
  const value = safeValue(program?.statement, points)
  const history = p.data.rewards.filter((r) => r.card === card)
  const balance = history.reduce((n, r) => n + r.points, 0)
  const title =
    req.kind === 'reward-program'
      ? 'Reward program'
      : req.kind === 'reward-credit'
        ? 'Record reward statement credit'
        : req.kind === 'cashback-expectation'
          ? 'Expected cashback'
          : 'Link existing cashback'
  useEffect(() => {
    if (req.kind === 'cashback-expectation' && req.purchase)
      p.ledger
        .document<CashbackExpectation>('cashback-expectation:' + req.purchase)
        .then(setExpectation)
        .catch((e) => setProblem(errorText(e)))
        .finally(() => setLoading(false))
  }, [p.ledger, req.kind, req.purchase])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const release = beginSave()
    if (!release) return
    setBusy(true)
    setProblem('')
    try {
      const f = new FormData(e.currentTarget),
        meta = { id, day: val(f, 'day') || p.day, label: title, time: val(f, 'time') || undefined }
      let cmd: Command
      if (req.kind === 'reward-program') {
        const program: RewardProgram = {
          type: 'reward-program',
          id: 'reward-program:' + card,
          card,
          name: val(f, 'program-name'),
          checkout: checkout
            ? { points: Number(val(f, 'checkout-points')), value: money(f, 'checkout-value') }
            : undefined,
          statement: statement
            ? {
                points: Number(val(f, 'statement-points')),
                value: money(f, 'statement-value'),
                minimumPoints: Number(val(f, 'minimum-points')),
              }
            : undefined,
        }
        cmd = { ...meta, type: 'reward-program', program }
      } else if (req.kind === 'reward-credit') {
        cmd = {
          ...meta,
          label: val(f, 'title'),
          type: 'reward-credit',
          manual: true,
          card,
          points: Number(points),
          amount: money(f, 'actual-credit'),
          statementCredit: readStatementCredit(f),
        }
      } else if (req.kind === 'cashback-expectation') {
        cmd = {
          ...meta,
          type: 'cashback-expectation',
          purchase: req.purchase!,
          rateBps: val(f, 'rate') ? parseMoney(val(f, 'rate')) : undefined,
          amount: opt(f, 'expected'),
        }
      } else {
        cmd = {
          ...meta,
          type: 'link-cashback',
          purchase: req.purchase!,
          credit: val(f, 'credit-reference') || val(f, 'credit'),
        }
      }
      await p.ledger.command(cmd)
    } catch (error) {
      setProblem(errorText(error))
      setBusy(false)
      return
    } finally {
      release()
    }
    after('Saved to your money book')
  }
  const cards = p.data.accounts.filter((a) => a.kind === 'card' && !a.archived)
  return (
    <Modal title={title} close={close} saving={saving}>
      <form autoComplete="off" className="entry-form" onSubmit={submit}>
        <fieldset className="form-grid editor-fields" disabled={saving}>
          {(req.kind === 'reward-credit' || req.kind === 'reward-program') && (
            <Field label="Credit card" wide>
              <select
                value={card}
                required
                disabled={req.kind === 'reward-program' && !!req.account}
                onChange={(e) => {
                  setCard(e.target.value)
                  setPoints('')
                }}
              >
                <option value="">Choose…</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {req.kind === 'reward-program' && (
            <>
              <Field label="Program name" wide>
                <input name="program-name" defaultValue={program?.name ?? 'Reward points'} required maxLength={100} />
              </Field>
              <fieldset className="wide reward-fieldset">
                <legend>Checkout rewards</legend>
                <label className="check">
                  <input type="checkbox" checked={checkout} onChange={(e) => setCheckout(e.target.checked)} /> Allow
                  redemption at purchase checkout
                </label>
                {checkout && <RateInputs prefix="checkout" rate={program?.checkout} />}
              </fieldset>
              <fieldset className="wide reward-fieldset">
                <legend>Statement rewards</legend>
                <label className="check">
                  <input type="checkbox" checked={statement} onChange={(e) => setStatement(e.target.checked)} /> Allow
                  conversion to issuer statement credit
                </label>
                {statement && (
                  <>
                    <RateInputs prefix="statement" rate={program?.statement} />
                    <Field label="Minimum points to redeem">
                      <input
                        type="number"
                        name="minimum-points"
                        min="1"
                        step="1"
                        required
                        defaultValue={Math.max(1, program?.statement?.minimumPoints ?? 1)}
                      />
                    </Field>
                  </>
                )}
              </fieldset>
              <p className="notice wide">
                Configure each mechanism independently. Direct cashback is a separate actual issuer credit. Points never
                contribute to cash balances or net worth before conversion.
              </p>
            </>
          )}
          {req.kind === 'reward-credit' && (
            <>
              <p className="notice wide">
                {balance.toLocaleString('en-IN')} points recorded.{' '}
                {program?.statement
                  ? 'Minimum ' +
                    program.statement.minimumPoints.toLocaleString('en-IN') +
                    ' points · ' +
                    program.statement.points +
                    ' points = ' +
                    fmt(program.statement.value)
                  : 'Configure statement-credit conversion before redeeming.'}
              </p>
              <Field label="Description" wide>
                <input required name="title" defaultValue="Issuer reward redemption credit" />
              </Field>
              <Field label="Actual issuer posting date">
                <input type="date" name="day" max={p.day} required defaultValue={p.day} />
              </Field>
              <Field label="Time">
                <input type="time" name="time" required defaultValue={localTime()} />
              </Field>
              <Field label="Points redeemed">
                <input
                  type="number"
                  min={Math.max(1, program?.statement?.minimumPoints ?? 1)}
                  step="1"
                  required
                  value={points}
                  onChange={(e) => setPoints(e.target.value)}
                />
              </Field>
              {moneyInput('Actual credited amount (₹)', 'actual-credit', undefined, true)}
              <p className="caption wide">
                Converted value: {value === undefined ? 'Enter a valid number of points' : fmt(value)}. Enter the exact
                credit already posted by your issuer, not a request for redemption.
              </p>
              <CreditApplication key={card} p={p} card={card} />
              <label className="check wide">
                <input type="checkbox" required /> Issuer has posted this credit and deducted the points.
              </label>
            </>
          )}
          {req.kind === 'cashback-expectation' &&
            (loading ? (
              <p role="status">Reading expectation…</p>
            ) : (
              <>
                <p className="notice wide">
                  An expected cashback is a note only. It does not change any account balance or statement outstanding.
                  Link or record the actual credit separately when it arrives.
                </p>
                <Field label="Expected cashback rate (%)">
                  <input
                    name="rate"
                    inputMode="decimal"
                    defaultValue={expectation?.rateBps === undefined ? '' : rupees(expectation.rateBps)}
                  />
                </Field>
                {moneyInput('Expected amount (₹)', 'expected', expectation?.amount)}
                <p className="caption wide">Both fields are optional. Leave both blank to remove the expectation.</p>
              </>
            ))}
          {req.kind === 'link-cashback' && (
            <>
              <p className="notice wide">
                Link a cashback credit already recorded in Activity. No new money movement will be made.
              </p>
              <Field label="Recent unlinked cashback" wide>
                <select name="credit">
                  <option value="">Choose or paste a reference…</option>
                  {p.data.recent
                    .filter((e) => e.kind === 'cashback' && !e.linked)
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {dateName(e.day, true)} · {e.label} · {fmt(e.amount)}
                      </option>
                    ))}
                </select>
              </Field>
              <Field
                label="Existing cashback reference"
                hint="Open the older credit in Activity and copy its reference."
                wide
              >
                <input name="credit-reference" placeholder="Paste reference" />
              </Field>
            </>
          )}
        </fieldset>
        <div className="modal-foot form-feedback">
          {problem && (
            <div className="notice error" role="alert">
              {problem}
            </div>
          )}
          <div className="save-actions">
            <p>On-device records only</p>
            <button type="button" className="button secondary" disabled={saving || busy} onClick={close}>
              Cancel
            </button>
            <button
              className="button primary"
              disabled={saving || busy || loading || (req.kind === 'reward-credit' && !program?.statement)}
            >
              {busy
                ? 'Saving…'
                : req.kind === 'reward-credit'
                  ? 'Record credit'
                  : req.kind === 'link-cashback'
                    ? 'Link credit'
                    : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
