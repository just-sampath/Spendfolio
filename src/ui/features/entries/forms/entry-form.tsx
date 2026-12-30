import { entryField } from '../field-contract'
import { Check, ShieldCheck } from 'lucide-react'
import { dateName, fmt } from '../../../../domain/math'
import { owes } from '../owed-check'
import { Money } from '../../../shared/components/panels'
import { Modal } from '../../../shared/components/dialog'
import { Button } from '../../../shared/components/button'
import { ReadNotice } from '../../../shared/components/reading'
import { EntryTypeMenu } from '../editor-controls'
import { Amount } from '../form-fields'
import { amountSlot, titleSlot } from '../form-draft'
import type { EntryRequest } from '../../../shared/types'
import { NameField, NoteField } from './fields'
import type { FormProps } from './form-shell'
import { AmountKeypad } from './amount-keypad'
import { useEntryController, entryModeLabels as types } from './use-entry-controller'
import { EntryModeFields } from './mode-fields'
import { PurchaseExtras } from './purchase-fields'
import { EntryDateTime, EntryMetadata } from './entry-context-fields'

export function EntryForm({ form }: { form: FormProps<EntryRequest> }) {
  const { p, req, close, saving } = form
  const { data } = p
  const state = useEntryController(form)
  const {
    defaults,
    automaticLabel,
    mode,
    busy,
    problem,
    title,
    submit,
    needsOriginal,
    original,
    originalRead,
    originalEntry,
    sourceBlocked,
    entryDefault,
    discount,
    useReward,
    visibleAmount,
    adjusting,
    amountInput,
    amountProblem,
    setAmountProblem,
    changeAmount,
    keypadOpen,
    setKeypadOpen,
    amountMethod,
    showKeypad,
    useDeviceKeyboard,
    formRef,
    selectMode,
    saveAmount,
  } = state
  const { sub, template, insurance, dup, spent, samePoints, settlement } = defaults
  const fields = { data, req, state }
  const fast = req.kind === 'entry'
  const quickType = fast && ['purchase', 'income', 'transfer'].includes(mode)
  const singleNote = automaticLabel
  const noteVisible =
    mode !== 'reversal' &&
    (singleNote ||
      Boolean(req.action || req.template || req.holding || req.subscription || mode === 'amend' || originalEntry?.note))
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
        {!singleNote && (
          <NameField
            key={titleSlot(mode, true)}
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
        <div className="entry-primary-fields wide form-grid">
          <EntryModeFields {...fields} />
        </div>
        {noteVisible && <NoteField initial={originalEntry?.note ?? dup?.note ?? template?.note} />}
        <EntryDateTime req={req} state={state} day={p.day} today={p.todayForAction} />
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
        {mode === 'purchase' && <PurchaseExtras {...fields} />}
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
        <EntryMetadata {...fields} singleNote={singleNote} noteVisible={noteVisible} />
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
