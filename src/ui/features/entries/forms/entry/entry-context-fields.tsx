import { useLayoutEffect, useRef } from 'react'
import { ChevronDown, Paperclip } from 'lucide-react'
import { localTime } from '../../../../../domain/core/math'
import { receiptTypes } from '../../../../../data/core/repository'
import { Field } from '../../../../shared/components/panels'
import type { EntryMode, EntryRequest, ScreenProps } from '../../../../shared/core/types'
import { entryField } from '../../field-contract'
import { titleSlot } from '../form-draft'
import { EntryWhen } from '../../fields/editor-controls'
import { NameField, NoteField } from '../../fields/fields'
import type { EntryState } from './entry-section-props'
import { FileInput, TextInput } from '../../../../shared/components/inputs'
import { Button } from '../../../../shared/components/button'

export function EntryDateTime({
  mode,
  action,
  source: dup,
  originalEntry,
  formDate,
  setEntryDay,
  day,
  today,
}: Pick<EntryState, 'mode' | 'originalEntry' | 'formDate' | 'setEntryDay'> &
  Pick<EntryRequest, 'action'> & {
    source: EntryState['defaults']['dup']
    day: string
    today: ScreenProps['todayForAction']
  }) {
  return (
    <div className="form-grid wide entry-when-fields">
      {mode !== 'amend' && (
        <EntryWhen
          label="Date"
          type="date"
          name={entryField.day}
          max={day}
          required
          initial={formDate}
          onToday={today}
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
            : action === 'correct' && !dup?.time
              ? 'Original time is unknown; enter the corrected posting’s actual time.'
              : undefined
        }
        initial={
          mode === 'amend' || mode === 'reversal'
            ? (originalEntry?.time ?? (mode === 'amend' ? '' : localTime()))
            : action === 'correct'
              ? (dup?.time ?? '')
              : localTime()
        }
      />
    </div>
  )
}

export function EntryMetadata({
  data,
  req,
  state,
  singleNote,
  noteVisible,
}: {
  data: Pick<ScreenProps['data'], 'catalog'>
  req: Pick<EntryRequest, 'action'>
  state: Pick<
    EntryState,
    'mode' | 'defaults' | 'originalEntry' | 'receiptName' | 'setReceiptName' | 'drafted' | 'draftCustomTitle'
  >
  singleNote: boolean
  noteVisible: boolean
}) {
  const { mode, originalEntry, receiptName, setReceiptName, drafted } = state
  const { dup, template } = state.defaults
  const receiptAllowed = mode !== 'amend' && req.action !== 'correct'
  const metadataLabel = ['Merchant', 'tags', ...(!noteVisible ? ['note'] : []), ...(receiptAllowed ? ['receipt'] : [])]
  const summary = metadataLabel.slice(0, -1).join(', ') + ' & ' + metadataLabel.at(-1)
  // Text carried over from another entry type is saved with this one, so it must be seen.
  const carried = (!noteVisible && drafted(entryField.note)) || drafted(entryField.merchant) || drafted(entryField.tags)
  // Closed by hand in one type, it opens again in the next. A new element would lose the attached receipt.
  const section = useRef<HTMLDetailsElement>(null)
  useLayoutEffect(() => {
    if (carried && section.current) section.current.open = true
  }, [mode, carried])
  return (
    <>
      {singleNote && <CustomDescription key={titleSlot(mode, false)} mode={mode} initial={state.draftCustomTitle} />}
      {mode !== 'reversal' && (
        <details ref={section} className="wide form-details" open={mode === 'amend' || carried || undefined}>
          <summary>
            {summary} <ChevronDown size={15} />
          </summary>
          <div className="form-grid">
            <Field label="Merchant">
              <TextInput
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
              <TextInput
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
            {!noteVisible && <NoteField initial={originalEntry?.note ?? dup?.note ?? template?.note} />}
            {receiptAllowed && (
              <label className="receipt-file wide">
                <Paperclip size={17} />
                <span>
                  {receiptName || 'Attach a local receipt'}
                  <small>JPEG, PNG, WebP or PDF (up to 5 MiB)</small>
                </span>
                <FileInput
                  name={entryField.receipt}
                  accept={receiptTypes.join(',')}
                  onChange={(e) => setReceiptName(e.target.files?.[0]?.name ?? '')}
                />
              </label>
            )}
          </div>
        </details>
      )}
    </>
  )
}

/** Several entries at once, or a saved template to start from. */
export function TemplateShortcuts({
  req,
  templates,
  open,
}: Pick<ScreenProps, 'open'> & { req: EntryRequest; templates: ScreenProps['data']['templates'] }) {
  return (
    <div className="entry-switches wide">
      <Button size="compact" onClick={() => open({ kind: 'batch' })}>
        Several at once
      </Button>
      {templates.length > 0 && (
        <div className="pick-template" role="group" aria-label="Quick templates">
          {templates.map((t) => (
            <Button key={t.id} tone="bare" className="badge soft" onClick={() => open({ ...req, template: t.id })}>
              {t.name}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

/** A restored custom title must be visible because it overrides the automatic label. */
export function CustomDescription({ mode, initial }: { mode: EntryMode; initial?: string }) {
  return (
    <details className="wide form-details custom-description" open={Boolean(initial?.trim()) || undefined}>
      <summary>
        Custom description (optional) <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <NameField mode={mode} caption="Description" required={false} initial={initial} />
    </details>
  )
}
