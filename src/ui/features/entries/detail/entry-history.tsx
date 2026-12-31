import { dateName } from '../../../../domain/core/math'
import { Button } from '../../../shared/components/button'
import type { EntryRecord } from './use-entry-record'

export function EntryHistory({
  corrections,
  amendments,
  openEntry,
}: Pick<EntryRecord, 'corrections' | 'amendments'> & { openEntry: (id: string) => void }) {
  return (
    <div className="receipt-section">
      <h3>Audit history</h3>
      {corrections.map((c) => (
        <div key={c.id} className="audit-item">
          <strong>{dateName(c.day, true)}</strong>
          <small>{c.reason}</small>
          <div className="toolbar inline">
            <Button tone="text" onClick={() => openEntry(c.original)}>
              Original
            </Button>
            <Button tone="text" onClick={() => openEntry(c.reversal)}>
              Compensating entry
            </Button>
            {c.replacement && (
              <Button tone="text" onClick={() => openEntry(c.replacement!)}>
                Corrected entry
              </Button>
            )}
          </div>
        </div>
      ))}
      {amendments.map((a) => (
        <p key={a.id} className="caption">
          {dateName(a.day, true)} · Previous description: {a.previous.label}
        </p>
      ))}
    </div>
  )
}
