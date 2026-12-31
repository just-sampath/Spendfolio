import { useMemo } from 'react'
import { InlineValidation, useInvalidFocus } from '../../../../shared/components/inline-validation'
import { entryField, entryHasField } from '../../field-contract'
import { everydayKind } from '../../commands/entry-defaults'
import { Modal } from '../../../../shared/components/dialog'
import { ReadNotice } from '../../../../shared/components/reading'
import type { EntryRequest } from '../../../../shared/core/types'
import { NoteField } from '../../fields/fields'
import type { FormProps } from '../form-shell'
import { useEntryController } from './use-entry-controller'
import { EntryModeFields } from './mode-fields'
import { PurchaseExtras } from './purchase-fields'
import { EntryDateTime, EntryMetadata, TemplateShortcuts } from './entry-context-fields'
import { EntryAmountField, EntryDescription, EntryTypeSwitch, SettlementPreview } from './entry-lead-fields'
import { EntryFooter } from './entry-footer'

export function EntryForm({ form }: { form: FormProps<EntryRequest> }) {
  const { p, req, close, saving } = form
  const { data } = p
  const state = useEntryController(form)
  const {
    defaults,
    automaticLabel,
    mode,
    problem,
    title,
    submit,
    needsOriginal,
    original,
    originalRead,
    originalEntry,
    amountInput,
    setAmountProblem,
    keypadOpen,
    setKeypadOpen,
    formRef,
    selectMode,
  } = state
  const feedbackScope = useMemo(() => ({ mode }), [mode])
  const { focusInvalid, attempt } = useInvalidFocus()
  const { dup, template, spent, samePoints, settlement } = defaults
  const fields = { data, req, state }
  const fast = req.kind === 'entry'
  const quickType = fast && Boolean(everydayKind(mode))
  const singleNote = automaticLabel
  const noteVisible =
    mode !== 'reversal' &&
    (singleNote ||
      Boolean(req.action || req.template || req.holding || req.subscription || mode === 'amend' || originalEntry?.note))
  const useTemplates = quickType && !req.action && !req.holding && !req.subscription && mode === 'purchase'
  const takesAmount = entryHasField(mode, entryField.amount)
  const body = (
    <>
      {!req.subscription && !req.holding && !req.action && !settlement && !needsOriginal && (
        <EntryTypeSwitch mode={mode} selectMode={selectMode} />
      )}
      {mode === 'reversal' ? (
        <p className="notice wide">
          This adds a separate reversing entry for <strong>{originalEntry?.label ?? 'the selected posting'}</strong>.
          The original stays visible, marked as reversed. Keep its own date if it never happened. Use the day the money
          came back if it did.
        </p>
      ) : null}
      <div className="form-grid wide" key={needsOriginal ? mode + originalEntry?.id : 'entry'}>
        {settlement && <SettlementPreview settlement={settlement} accounts={data.accounts} />}
        {takesAmount && (
          <EntryAmountField
            mode={mode}
            entryDefault={state.entryDefault}
            changeAmount={state.changeAmount}
            amountInput={amountInput}
            amountMethod={state.amountMethod}
            amountProblem={state.amountProblem}
            adjusting={state.adjusting}
          />
        )}
        {!singleNote && <EntryDescription mode={mode} originalEntry={originalEntry} defaults={defaults} />}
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
        <EntryDateTime
          mode={mode}
          action={req.action}
          source={dup}
          originalEntry={originalEntry}
          formDate={state.formDate}
          setEntryDay={state.setEntryDay}
          day={p.day}
          today={p.todayForAction}
        />
        {useTemplates && <TemplateShortcuts req={req} templates={data.templates} open={p.open} />}
        {mode === 'purchase' && (
          <PurchaseExtras
            data={data}
            project={req.project}
            person={req.person}
            defaults={defaults}
            rewardCard={state.rewardCard}
            setRewardCard={state.setRewardCard}
            rewardPoints={state.rewardPoints}
            setRewardPoints={state.setRewardPoints}
            useReward={state.useReward}
            discount={state.discount}
            checkoutProgram={state.checkoutProgram}
            visibleAmount={state.visibleAmount}
            fundedAmount={state.fundedAmount}
            draftProject={state.draftProject}
            rows={state.rows}
          />
        )}
        {req.action === 'correct' && (
          <>
            <p className="notice wide">
              The original stays in your history. The entry cancelling it and the corrected entry are saved together.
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
  const hasKeypad = fast && takesAmount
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
        onInvalidCapture={(event) => {
          const input = amountInput.current
          if (input && event.target === input) setAmountProblem(input.validationMessage)
          focusInvalid(event)
        }}
        className={'entry-form ' + (fast ? 'fast-entry' : '')}
      >
        <div className={fast ? 'entry-tape' : ''}>
          <fieldset className="form-grid editor-fields" disabled={saving}>
            <InlineValidation value={feedbackScope}>{body}</InlineValidation>
          </fieldset>
          {attempt > 0 && (
            <span className="constraint-announcement" role="alert" key={attempt}>
              Review the highlighted fields before saving.
            </span>
          )}
        </div>
        {fast && problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
        <EntryFooter
          action={req.action}
          fast={fast}
          hasKeypad={hasKeypad}
          saving={saving}
          close={close}
          mode={mode}
          busy={state.busy}
          keypadOpen={keypadOpen}
          setKeypadOpen={setKeypadOpen}
          amountMethod={state.amountMethod}
          showKeypad={state.showKeypad}
          useDeviceKeyboard={state.useDeviceKeyboard}
          amountInput={amountInput}
          changeAmount={state.changeAmount}
          sourceBlocked={state.sourceBlocked}
          useReward={state.useReward}
          discount={state.discount}
          visibleAmount={state.visibleAmount}
          saveAmount={state.saveAmount}
        />
      </form>
    </Modal>
  )
}
