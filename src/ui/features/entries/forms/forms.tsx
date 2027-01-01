import { useLeaveWarning } from '../../../shared/forms/leave-warning'
import { useLayoutEffect, useRef } from 'react'
import type { MouseEvent, MutableRefObject } from 'react'
import type { BeginEditorSave, FormRequest, ScreenProps, FormMode } from '../../../shared/core/types'
import { formSnapshot } from './form-draft'
import type { FormProps } from './form-shell'
import { AccountForm } from './book/account-form'
import { BatchForm } from './book/batch-form'
import { BudgetForm } from './planning/budget-form'
import { CategoriesForm } from './book/categories-form'
import { EmiPostingForm } from './planning/emi-posting-form'
import { ExpectedCashbackForm } from './cards/expected-cashback-form'
import { HoldingForm } from './book/holding-form'
import { InstallmentForm } from './planning/installment-form'
import { LinkCashbackForm } from './cards/link-cashback-form'
import { LoanContributionForm } from './planning/loan-contribution-form'
import { LoanPaymentForm } from './planning/loan-payment-form'
import { LoanReviseForm } from './planning/loan-revise-form'
import { PlanForm } from './planning/plan-form'
import { PointsForm } from './cards/points-form'
import { ProjectForm } from './planning/project-form'
import { ReceiptForm } from './book/receipt-form'
import { ReconcileForm } from './book/reconcile-form'
import { RequoteForm } from './planning/requote-form'
import { ReserveForm } from './planning/reserve-form'
import { RewardCreditForm } from './cards/reward-credit-form'
import { RewardProgramForm } from './cards/reward-program-form'
import { StatementForm } from './cards/statement-form'
import { SubscriptionForm } from './planning/subscription-form'
import { TemplateForm } from './book/template-form'
import { EntryForm } from './entry/entry-form'

interface Props {
  p: FormProps['p'] & Pick<ScreenProps, 'inspect'>
  req: FormRequest
  close: () => void
  after: (name: string) => void
  beginSave: BeginEditorSave
  saving: boolean
  discardGuard?: MutableRefObject<(() => boolean) | undefined>
}
/** What a record is called when its form leaves the name out. The form's own title is in form-words.ts. */
const forms: Record<FormMode, string> = {
  entry: 'New entry',
  account: 'Account',
  project: 'Trip or project',
  plan: 'Repayment plan',
  installment: 'Record instalment payment',
  statement: 'Card statement',
  rewards: 'Reward points',
  subscription: 'Subscription',
  holding: 'Holding schedule',
  budget: 'Monthly budget',
  reserve: 'Money reserve',
  catalog: 'Categories, merchants & tags',
  template: 'Quick template',
  'card-emi-post': 'Issuer-confirmed posting',
  reconcile: 'Reconcile account',
  batch: 'Batch entries',
  'receipt-add': 'Attach receipt',
  requote: 'Update forecast',
  'reward-program': 'Reward program',
  'reward-credit': 'Reward credit',
  'cashback-expectation': 'Expected cashback',
  'link-cashback': 'Link existing cashback',
  'loan-revise': 'Update loan forecast',
  'loan-contribution': 'Receive loan contribution',
  'loan-payment': 'Record actual loan payment',
}
function selectedForm(props: Props) {
  const { req } = props
  switch (req.kind) {
    case 'link-cashback':
      return <LinkCashbackForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'cashback-expectation':
      return <ExpectedCashbackForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'reward-credit':
      return <RewardCreditForm form={{ ...props, req }} />
    case 'reward-program':
      return <RewardProgramForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'requote':
      return <RequoteForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'receipt-add':
      return <ReceiptForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'batch':
      return <BatchForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'reconcile':
      return <ReconcileForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'installment':
      return <InstallmentForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'loan-payment':
      return <LoanPaymentForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'loan-contribution':
      return <LoanContributionForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'loan-revise':
      return <LoanReviseForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'card-emi-post':
      return <EmiPostingForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'plan':
      return <PlanForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'template':
      return <TemplateForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'catalog':
      return <CategoriesForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'reserve':
      return <ReserveForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'budget':
      return <BudgetForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'holding':
      return <HoldingForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'subscription':
      return <SubscriptionForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'rewards':
      return <PointsForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'statement':
      return <StatementForm inspect={props.p.inspect} form={{ ...props, req }} label={forms[req.kind]} />
    case 'project':
      return <ProjectForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'account':
      return <AccountForm form={{ ...props, req }} label={forms[req.kind]} />
    case 'entry':
      return <EntryForm form={{ ...props, req }} />
    default:
      req satisfies never
  }
}
export default function Forms(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    initial = useRef(''),
    interacted = useRef(false)
  const dirty = () => interacted.current && formSnapshot(host.current) !== initial.current
  useLayoutEffect(() => {
    initial.current = formSnapshot(host.current)
    if (props.discardGuard) props.discardGuard.current = dirty
    return () => {
      if (props.discardGuard) props.discardGuard.current = undefined
    }
  }, [props.discardGuard])
  useLeaveWarning(dirty)
  const beforeInteraction = () => {
    if (!interacted.current) initial.current = formSnapshot(host.current)
  }
  const mark = () => {
    interacted.current = true
  }
  // Trying a failed read again is not an edit. The draft starts from the fields that it brings.
  const clicked = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as Element).closest('[data-read-retry]')) mark()
  }
  return (
    <div
      ref={host}
      style={{ display: 'contents' }}
      onPointerDownCapture={beforeInteraction}
      onKeyDownCapture={beforeInteraction}
      onBeforeInputCapture={beforeInteraction}
      onInputCapture={mark}
      onChangeCapture={mark}
      onClickCapture={clicked}
    >
      {selectedForm(props)}
    </div>
  )
}
