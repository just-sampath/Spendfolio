import { FileCheck2 } from 'lucide-react'
import type { ParsedStatement, StatementImport } from '../../../../domain/statements/statement-import'
import { Button } from '../../../shared/components/button'
import { Tick } from '../../../shared/components/inputs'
import type { ScreenProps } from '../../../shared/core/types'
import { signed } from '../review/review-labels'
import { StatementEvidence } from './statement-evidence'

export type ReadPreview = {
  data: ParsedStatement
  cardEnding?: string
  sourceHash: string
  previous?: StatementImport
}

/** What was read from the PDF, and the confirmation that saves it for review. */
export function ImportReview({
  preview,
  accounts,
  cardName,
  ending,
  chosen,
  mismatch,
  likely,
  roundingCandidate,
  rounding,
  setRounding,
  otherNumber,
  setOtherNumber,
  reviewed,
  setReviewed,
  saving,
  problem,
  reset,
  save,
}: {
  preview: ReadPreview
  accounts: ScreenProps['data']['accounts']
  cardName: string
  ending?: string
  chosen?: string
  mismatch: boolean
  likely: ScreenProps['data']['accounts']
  roundingCandidate?: number
  rounding: boolean
  setRounding: (value: boolean) => void
  otherNumber: boolean
  setOtherNumber: (value: boolean) => void
  reviewed: boolean
  setReviewed: (value: boolean) => void
  saving: boolean
  problem: string
  reset: () => void
  save: () => Promise<void>
}) {
  return (
    <>
      {preview.previous && (
        <p className="notice">
          This is the same PDF previously discarded on{' '}
          {accounts.find((a) => a.id === preview.previous!.card)?.name ?? 'the earlier card'}. Reuse its saved figures
          on <strong>{cardName}</strong> in a fresh review. The earlier placement and dates stay in history. No money
          will move.
        </p>
      )}
      {mismatch ? (
        <div className="notice error" role="alert">
          <strong>This statement may belong to another card.</strong> It is printed for a card ending {ending}, and{' '}
          {cardName} ends {chosen}.
          {likely.length === 1 &&
            ' ' + likely[0].name + ' ends ' + likely[0].lastFour + '. Close this and import the PDF from that card.'}
        </div>
      ) : !ending && preview.previous && chosen ? (
        <p className="caption">
          The card number could not be read again from this PDF, so it was not compared with {cardName}. Check it
          yourself.
        </p>
      ) : (
        ending &&
        !chosen && (
          <p className="caption">
            This statement is printed for a card ending {ending}. Add the last four digits to {cardName} and the app
            will compare them next time.
          </p>
        )
      )}
      <StatementEvidence data={preview.data} />
      {roundingCandidate !== undefined && (
        <Tick checked={rounding} onChange={(e) => setRounding(e.target.checked)} disabled={saving}>
          The issuer explicitly rounded the printed bill by <span className="money">{signed(roundingCandidate)}</span>.
          Keep the difference in the review.
        </Tick>
      )}
      {mismatch && (
        <Tick checked={otherNumber} onChange={(e) => setOtherNumber(e.target.checked)} disabled={saving}>
          The numbers differ, but this statement is for {cardName}, for example after a replacement card.
        </Tick>
      )}
      <Tick checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} disabled={saving}>
        I checked this is the right card and statement. Save its extracted figures for review only.
      </Tick>
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <div className="form-actions">
        <Button onClick={reset} disabled={saving}>
          Choose another PDF
        </Button>
        <Button tone="primary" onClick={() => save()} disabled={!reviewed || (mismatch && !otherNumber) || saving}>
          <FileCheck2 size={16} />
          {saving ? 'Saving review…' : preview.previous ? 'Reuse on this card' : 'Save for review'}
        </Button>
      </div>
    </>
  )
}
