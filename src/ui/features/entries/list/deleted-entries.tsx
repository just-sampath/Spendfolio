import { useState } from 'react'
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react'
import type { Entry } from '../../../../domain/core/model'
import { dateName, newId, today } from '../../../../domain/core/math'
import { restorableUntil } from '../../../../domain/ledger/journal-operations'
import { Badge, Money } from '../../../shared/components/panels'
import { ReadNotice, useRead } from '../../../shared/components/reading'
import { useSave } from '../../../shared/forms/save'
import type { BeginEditorSave, ScreenProps } from '../../../shared/core/types'
import { restoreEntryOutcome } from './restore-entry'
import { restoreCommand } from '../commands/journal'
import { Button } from '../../../shared/components/button'

type RestoreProps = Pick<ScreenProps, 'ledger' | 'day' | 'demo' | 'saved'>

function RestoreEntry({
  ledger,
  day,
  demo,
  saved,
  entry,
  small = false,
  beginSave,
}: RestoreProps & {
  entry: Entry
  small?: boolean
  beginSave?: BeginEditorSave
}) {
  const [id] = useState(newId)
  const [restored, setRestored] = useState(false)
  const { busy, problem, save } = useSave(beginSave)
  const restore = async () => {
    let notice: string
    await save(
      async () => {
        notice = await restoreEntryOutcome(
          ledger,
          restoreCommand(id, entry.id, demo ? day : today()),
          Boolean(entry.statementCredit),
        )
      },
      () => {
        setRestored(true)
        saved(notice)
      },
    )
  }
  return (
    <>
      <Button
        size={small ? 'compact' : 'regular'}
        disabled={busy || restored}
        onClick={restore}
        aria-label={'Restore ' + entry.label}
      >
        <RotateCcw size={15} /> Restore
      </Button>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}
/** The last row of Activity: what was deleted and can still come back. */
export function RecentlyDeleted({
  deletions,
  rev,
  inspect,
  ...restore
}: RestoreProps & Pick<ScreenProps, 'rev' | 'inspect'> & { deletions: ScreenProps['data']['deletions'] }) {
  const [open, setOpen] = useState(false)
  const read = useRead(
    open && deletions.length ? JSON.stringify(deletions.map((deletion) => deletion.entry)) : undefined,
    rev,
    async () => {
      const entries = await Promise.all(deletions.map((deletion) => restore.ledger.entry(deletion.entry)))
      return entries.flatMap((entry) => (entry ? [entry] : []))
    },
  )
  const entries = read.value ?? []
  return (
    <section className="deleted-entries">
      <Button tone="bare" className="deleted-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Trash2 size={17} />
        <span>
          <strong>Recently deleted</strong>
          <small>
            {deletions.length === 0
              ? 'Deleted entries stay here for 30 days'
              : deletions.length === 1
                ? 'You can still restore it'
                : 'You can still restore them'}
          </small>
        </span>
        <span>{deletions.length === 1 ? '1 entry' : deletions.length + ' entries'}</span>
        <ChevronDown size={16} />
      </Button>
      {open &&
        (deletions.length === 0 ? (
          <p className="muted">Nothing deleted lately</p>
        ) : (
          <>
            <p className="caption">
              Not counted in any balance or total. Each one can be restored for 30 days after you deleted it.
            </p>
            <ReadNotice read={read} loading="Reading deleted entries…" updating="Updating deleted entries…" />
            <ul className="simple-list" aria-label="Recently deleted entries">
              {deletions.map((d) => {
                const e = entries.find((x) => x.id === d.entry)
                return (
                  e && (
                    <li key={d.id}>
                      <Button tone="bare" className="deleted-entry" onClick={() => inspect(e)}>
                        <strong>{e.label}</strong>
                        <small>
                          {dateName(e.day, true)} · Kept until {dateName(restorableUntil(d.day))}
                        </small>
                      </Button>
                      <Money value={e.amount} />
                      <RestoreEntry {...restore} entry={e} small />
                    </li>
                  )
                )
              })}
            </ul>
          </>
        ))}
    </section>
  )
}
/** Why an entry no longer counts, and the way to bring a deleted one back. */
export function VoidedNote({
  deletions,
  entry,
  how,
  openEntry,
  beginSave,
  ...restore
}: RestoreProps & {
  deletions: ScreenProps['data']['deletions']
  entry: Entry
  how: 'corrected' | 'reversed' | 'deleted'
  openEntry: (id: string) => void
  beginSave: BeginEditorSave
}) {
  const deletion = deletions.find((d) => d.entry === entry.id)
  if (how === 'deleted')
    return (
      <div className="notice">
        <p>
          {deletion
            ? 'Deleted on ' +
              dateName(deletion.day, true) +
              '. You can restore it until ' +
              dateName(restorableUntil(deletion.day), true) +
              '.'
            : 'Deleted. The 30 days to restore it have passed, or a restored copy has replaced it.'}
        </p>
        {deletion && <RestoreEntry {...restore} entry={entry} beginSave={beginSave} />}
      </div>
    )
  return (
    <div className="notice">
      <p>
        <Badge>{how === 'corrected' ? 'Corrected' : 'Reversed'}</Badge>{' '}
        {how === 'corrected' ? 'A corrected entry replaced this one.' : 'This entry was reversed.'} It no longer counts
        in your totals.
      </p>
      {entry.voided && (
        <Button tone="text" onClick={() => openEntry(entry.voided!.by)}>
          Open the reversing entry
        </Button>
      )}
    </div>
  )
}
