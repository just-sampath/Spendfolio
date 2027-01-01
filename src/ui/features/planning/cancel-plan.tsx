import { useState } from 'react'
import { newId } from '../../../domain/core/math'
import { planPaid } from '../../../domain/planning/loans'
import { Confirm } from '../../shared/components/confirm'
import type { ScreenProps } from '../../shared/core/types'
import { Button } from '../../shared/components/button'

/** For a plan that nothing has been posted against yet, or what is left of one that can stop after a payment. */
export function CancelPlan({
  ledger,
  todayForAction,
  saved,
  plan,
  quote = false,
}: {
  ledger: ScreenProps['ledger']
  todayForAction: ScreenProps['todayForAction']
  saved: ScreenProps['saved']
  plan: ScreenProps['data']['plans'][number]
  quote?: boolean
}) {
  const [asking, setAsking] = useState(false),
    [id] = useState(newId),
    noun = quote ? 'quote' : 'plan'
  return (
    <>
      <Button size={quote ? 'regular' : 'compact'} onClick={() => setAsking(true)}>
        Cancel this {noun}
      </Button>
      {asking && (
        <Confirm
          title={'Cancel this ' + noun + '?'}
          action={'Cancel ' + noun}
          danger
          close={() => setAsking(false)}
          run={async () => {
            await ledger.command({
              id,
              type: 'plan-cancel',
              plan: plan.id,
              day: todayForAction(),
              label: 'Cancel ' + noun,
            })
            setAsking(false)
            saved(quote ? 'EMI quote cancelled' : 'Plan cancelled')
          }}
        >
          <p>
            {plan.name} leaves your plans.{' '}
            {quote
              ? 'The purchase stays on the card in full, and you can add another quote for it later.'
              : (planPaid(plan) ? 'Payments already recorded stay. ' : '') +
                'What you owe stays as it is, and you can add the right plan for it later.'}
          </p>
        </Confirm>
      )}
    </>
  )
}
