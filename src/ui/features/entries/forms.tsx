import { useLeaveWarning } from '../../shared/forms/leave-warning'
import { useLayoutEffect, useRef } from 'react'
import type { MouseEvent, MutableRefObject } from 'react'
import type { BeginEditorSave, FormRequest, ScreenProps, FormMode } from '../../shared/core/types'
import { formSnapshot } from './form-draft'
import type { FormProps } from './forms/form-shell'
import { AccountForm } from './forms/account-form'
import { BatchForm } from './forms/batch-form'
import { BudgetForm } from './forms/budget-form'
import { CategoriesForm } from './forms/categories-form'
import { EmiPostingForm } from './forms/emi-posting-form'
import { ExpectedCashbackForm } from './forms/expected-cashback-form'
import { HoldingForm } from './forms/holding-form'
import { InstallmentForm } from './forms/installment-form'
import { LinkCashbackForm } from './forms/link-cashback-form'
import { LoanContributionForm } from './forms/loan-contribution-form'
import { LoanPaymentForm } from './forms/loan-payment-form'
import { LoanReviseForm } from './forms/loan-revise-form'
import { PlanForm } from './forms/plan-form'
import { PointsForm } from './forms/points-form'
import { ProjectForm } from './forms/project-form'
import { ReceiptForm } from './forms/receipt-form'
import { ReconcileForm } from './forms/reconcile-form'
import { RequoteForm } from './forms/requote-form'
import { ReserveForm } from './forms/reserve-form'
import { RewardCreditForm } from './forms/reward-credit-form'
import { RewardProgramForm } from './forms/reward-program-form'
import { StatementForm } from './forms/statement-form'
import { SubscriptionForm } from './forms/subscription-form'
import { TemplateForm } from './forms/template-form'
import { EntryForm } from './forms/entry-form'

interface Props {
  p: FormProps['p'] & Pick<ScreenProps, 'inspect'>
  req: FormRequest
  close: () => void
  after: (name: string) => void
  beginSave: BeginEditorSave
  saving: boolean
  discardGuard?: MutableRefObject<(() => boolean) | undefined>
}
const forms: Record<FormMode, string> = {
  entry: 'New entry',
  account: 'Account',
  project: 'Trip or project',
  plan: 'Repayment plan',
  installment: 'Record installment payment',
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
