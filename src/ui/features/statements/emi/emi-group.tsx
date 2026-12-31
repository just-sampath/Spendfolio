import type { Dispatch, SetStateAction } from 'react'
import { fmt } from '../../../../domain/core/math'
import type { Paise } from '../../../../domain/core/model'
import type { StatementImportRow } from '../../../../domain/statements/statement-import'
import { emiParts } from '../../../../domain/statements/statement-reconciliation'
import type { EmiPart, ReviewRowRef } from '../../../../domain/statements/statement-reconciliation'
import { Select, Tick } from '../../../shared/components/inputs'
import { Field } from '../../../shared/components/panels'
import { names, number } from '../review/review-labels'

export function EmiGroup({
  eligibleParts,
  group,
  setGroup,
  parts,
  setParts,
  setPick,
  setAccept,
  refs,
  validGroup,
  groupAmount,
  disabled,
}: {
  eligibleParts: StatementImportRow[]
  group: boolean
  setGroup: Dispatch<SetStateAction<boolean>>
  parts: Record<string, EmiPart>
  setParts: Dispatch<SetStateAction<Record<string, EmiPart>>>
  setPick: (pick: string) => void
  setAccept: (accept: boolean) => void
  refs: ReviewRowRef[]
  validGroup: boolean
  groupAmount: Paise
  disabled: boolean
}) {
  return (
    <div className="review-group">
      <Tick
        checked={group}
        onChange={(e) => {
          setGroup(e.target.checked)
          setParts({})
          setPick('')
          setAccept(false)
        }}
        disabled={disabled}
      >
        Group lines for one billed EMI
      </Tick>
      {group && (
        <div className="review-emi-rows" aria-label="Choose actual EMI components">
          <p className="caption">
            Identify each line’s component from the issuer’s actual bill. Do not use estimates or combine different
            instalments. You must include this row.
          </p>
          {eligibleParts.map((candidate) => (
            <Field
              key={candidate.id}
              label={'Row ' + number(candidate.id) + ': ' + candidate.description + ' (' + fmt(candidate.amount) + ')'}
            >
              <Select
                value={parts[candidate.id] ?? ''}
                disabled={disabled}
                onChange={(e) => {
                  const next = { ...parts }
                  if (e.target.value) next[candidate.id] = e.target.value as EmiPart
                  else delete next[candidate.id]
                  setParts(next)
                  setPick('')
                  setAccept(false)
                }}
              >
                <option value="">Not included</option>
                {emiParts.map((k) => (
                  <option value={k} key={k}>
                    {names[k]}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
          {validGroup && (
            <strong>
              {fmt(groupAmount)} billed across {refs.length} statement {refs.length === 1 ? 'row' : 'rows'}
            </strong>
          )}
        </div>
      )}
    </div>
  )
}
