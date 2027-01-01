import type { FormMode, FormRequest, Workspace } from '../../../shared/core/types'

/** What a form is called, what its button does, and what the app says once it is saved. */
export interface FormWords {
  title: string
  action: string
  saved: string
}
/** A form that adds a record and also edits one. */
const record = (name: string, noun = name): FormWords & { edit: string } => ({
  title: 'New ' + name,
  edit: 'Edit ' + name,
  action: 'Save ' + noun,
  saved: noun.charAt(0).toUpperCase() + noun.slice(1) + ' saved',
})
const holdingAccount = record('holding account', 'account')
const accountWords: Partial<Record<Workspace['accounts'][number]['kind'], ReturnType<typeof record>>> = {
  card: record('card'),
  person: record('person'),
  investment: holdingAccount,
  fd: holdingAccount,
  insurance: holdingAccount,
}
const postingWords: Record<Extract<FormRequest, { kind: 'card-emi-post' }>['entryKind'], FormWords> = {
  convert: { title: 'Confirm card conversion', action: 'Save conversion', saved: 'Conversion saved' },
  bill: { title: 'Record issuer instalment', action: 'Save instalment', saved: 'Instalment saved' },
  offset: { title: 'Record cashback or clawback', action: 'Save adjustment', saved: 'Cashback adjustment saved' },
  close: { title: 'Record issuer closure', action: 'Save closure', saved: 'EMI closure saved' },
}
type Listed = Exclude<FormMode, 'entry' | 'account' | 'card-emi-post'>
const words: Record<Listed, FormWords & { edit?: string }> = {
  project: record('trip or project'),
  subscription: record('subscription'),
  holding: record('holding schedule', 'schedule'),
  budget: record('monthly budget', 'budget'),
  reserve: record('reserve'),
  template: record('template'),
  plan: record('repayment plan', 'plan'),
  statement: { ...record('statement'), title: 'Add statement' },
  catalog: { title: 'Categories, merchants & tags', action: 'Save changes', saved: 'Changes saved' },
  batch: { title: 'Batch entry', action: 'Save batch', saved: 'All entries saved' },
  rewards: { title: 'Record points', action: 'Save points', saved: 'Points saved' },
  'reward-program': { title: 'Reward program', action: 'Save program', saved: 'Reward program saved' },
  'reward-credit': { title: 'Record reward credit', action: 'Save credit', saved: 'Reward credit saved' },
  reconcile: { title: 'Reconcile account', action: 'Confirm balance', saved: 'Balance confirmed' },
  installment: { title: 'Record instalment payment', action: 'Save payment', saved: 'Payment saved' },
  'loan-payment': { title: 'Record loan payment', action: 'Save payment', saved: 'Payment saved' },
  'loan-revise': { title: 'Update loan forecast', action: 'Save forecast', saved: 'Forecast updated' },
  'loan-contribution': { title: 'Receive loan contribution', action: 'Save contribution', saved: 'Contribution saved' },
  requote: { title: 'Change remaining instalments', action: 'Save instalments', saved: 'Instalments saved' },
  'cashback-expectation': {
    title: 'Expected cashback',
    action: 'Save expected cashback',
    saved: 'Expected cashback saved',
  },
  'link-cashback': { title: 'Link existing cashback', action: 'Link cashback', saved: 'Cashback linked' },
  'receipt-add': { title: 'Attach a receipt', action: 'Save receipt', saved: 'Receipt saved' },
}
/** `entry` is left out: that form names itself after the type of entry. */
export function formWords(req: Exclude<FormRequest, { kind: 'entry' }>, accounts: Workspace['accounts']): FormWords {
  if (req.kind === 'card-emi-post') return postingWords[req.entryKind]
  const kind = req.kind === 'account' ? (accounts.find((a) => a.id === req.id)?.kind ?? req.entryKind) : undefined
  const found = req.kind === 'account' ? ((kind && accountWords[kind]) ?? record('account')) : words[req.kind]
  // Only a form with an `edit` title opens an existing record. The others carry the id of what they act on.
  return { ...found, title: ('id' in req && req.id && found.edit) || found.title }
}
