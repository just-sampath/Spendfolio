import { ChevronDown } from 'lucide-react'
import { liquidKinds } from '../../../../../domain/core/model'
import { fmt, sum } from '../../../../../domain/core/math'
import { Field } from '../../../../shared/components/panels'
import { FundingRows, ShareRows, asDraft } from '../../fields/form-fields'
import { CategoryField, ProjectField, categoryOptions } from '../../fields/fields'
import type { EntryRequest, ScreenProps } from '../../../../shared/core/types'
import type { EntryState } from './entry-section-props'
import { NumberInput, Select } from '../../../../shared/components/inputs'

export function PurchaseBasics({
  data,
  action,
  defaults,
  fundedAmount,
  useReward,
  rows,
  entryDay,
  formDate,
}: Pick<EntryState, 'fundedAmount' | 'useReward' | 'rows' | 'entryDay' | 'formDate'> & {
  data: Pick<ScreenProps['data'], 'accounts' | 'statements' | 'catalog'>
  action: EntryRequest['action']
  defaults: Pick<EntryState['defaults'], 'dup' | 'sub' | 'template' | 'insurance' | 'paidBy' | 'sourceFunds'>
}) {
  const { dup, sub, template, insurance, paidBy, sourceFunds } = defaults
  return (
    <div className="entry-primary-fields purchase-basics form-grid wide">
      <CategoryField
        categories={categoryOptions(data.catalog.categories)}
        initial={dup?.category ?? sub?.category ?? template?.category ?? (insurance ? 'other' : undefined)}
      />
      {fundedAmount === 0 && useReward ? (
        <p className="notice wide">Fully covered by points; no payment-account movement.</p>
      ) : (
        <FundingRows
          data={data}
          mode="purchase"
          initial={paidBy}
          prefill={rows.current.purchase ?? asDraft(sourceFunds)}
          permitted={[...liquidKinds, 'card', 'loan']}
          gross={fundedAmount}
          day={entryDay ?? formDate}
          nextBill={action === 'correct' ? dup?.nextCycle : undefined}
        />
      )}
    </div>
  )
}

export function PurchaseExtras({
  data,
  project: requestedProject,
  person,
  defaults,
  rewardCard,
  setRewardCard,
  rewardPoints,
  setRewardPoints,
  useReward,
  discount,
  checkoutProgram,
  visibleAmount,
  fundedAmount,
  draftProject,
  rows,
}: Pick<
  EntryState,
  | 'rewardCard'
  | 'setRewardCard'
  | 'rewardPoints'
  | 'setRewardPoints'
  | 'useReward'
  | 'discount'
  | 'checkoutProgram'
  | 'visibleAmount'
  | 'fundedAmount'
  | 'draftProject'
  | 'rows'
> &
  Pick<EntryRequest, 'project' | 'person'> & {
    data: Pick<ScreenProps['data'], 'projects' | 'rewardPrograms' | 'rewards' | 'accounts'>
    defaults: Pick<EntryState['defaults'], 'samePoints' | 'dup'>
  }) {
  const { samePoints, dup } = defaults
  const projectOpts = data.projects.map((project) => (
    <option key={project.id} value={project.id}>
      {project.name}
    </option>
  ))
  return (
    <>
      {data.rewardPrograms.some((x) => x.checkout) && (
        <details className="wide form-details" open={Boolean(samePoints) || undefined}>
          <summary>
            Points used at checkout <ChevronDown size={15} />
          </summary>
          <Field label="Redeem from">
            <Select
              value={rewardCard}
              onChange={(e) => {
                setRewardCard(e.target.value)
                setRewardPoints('')
              }}
            >
              <option value="">No points redeemed</option>
              {data.rewardPrograms
                .filter((x) => x.checkout && data.accounts.some((a) => a.id === x.card && !a.archived))
                .map((x) => (
                  <option key={x.id} value={x.card}>
                    {x.name}
                    {data.accounts.find((a) => a.id === x.card)?.name
                      ? ' (' + data.accounts.find((a) => a.id === x.card)?.name + ')'
                      : ''}
                  </option>
                ))}
            </Select>
          </Field>
          {useReward && (
            <>
              <p className="caption">
                {sum(data.rewards.filter((r) => r.card === rewardCard).map((r) => r.points)).toLocaleString('en-IN')}{' '}
                points recorded. {checkoutProgram?.checkout?.points} points ={' '}
                {fmt(checkoutProgram?.checkout?.value ?? 0)}
              </p>
              <Field label="Points used">
                <NumberInput
                  min={1}
                  step={1}
                  required
                  value={rewardPoints}
                  onChange={(e) => setRewardPoints(e.target.value)}
                />
              </Field>
              <div className="notice checkout-breakdown">
                <div>
                  <small>Gross checkout</small>
                  <strong>{fmt(visibleAmount ?? 0)}</strong>
                </div>
                <div>
                  <small>Points discount</small>
                  <strong>{discount === undefined ? '—' : fmt(discount)}</strong>
                </div>
                <div>
                  <small>Net to pay</small>
                  <strong>
                    {discount === undefined || fundedAmount === undefined || fundedAmount < 0
                      ? 'Check amounts'
                      : fmt(fundedAmount)}
                  </strong>
                </div>
                <small className="checkout-explainer">
                  Split funding and friend shares apply only to this net actual expense.
                </small>
              </div>
            </>
          )}
        </details>
      )}
      <details
        className="wide form-details fast-details"
        open={
          requestedProject ||
          dup?.project ||
          person ||
          dup?.shares?.length ||
          rows.current.shares?.length ||
          draftProject
            ? true
            : undefined
        }
      >
        <summary>
          Share with friends or link a trip / project <ChevronDown size={15} />
        </summary>
        <div className="form-grid">
          <ProjectField projectOpts={projectOpts} initial={requestedProject ?? dup?.project} />
          <ShareRows
            accounts={data.accounts}
            person={person}
            prefill={rows.current.shares ?? asDraft(dup?.shares?.map((s) => ({ account: s.person, amount: s.amount })))}
            gross={fundedAmount}
          />
        </div>
      </details>
    </>
  )
}
