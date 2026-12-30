import type {
  Account,
  Budget,
  Catalog,
  Deletion,
  Entry,
  Holding,
  Obligation,
  Plan,
  Project,
  Reserve,
  Rewards,
  RewardProgram,
  Rollup,
  Statement,
  Subscription,
  Template,
} from '../../domain/model'
import type { Filters } from '../../data/queries'
import type { Ledger } from '../../data/repository'

export type Route =
  | 'overview'
  | 'activity'
  | 'accounts'
  | 'cards'
  | 'card-analytics'
  | 'people'
  | 'projects'
  | 'planning'
  | 'plans'
  | 'subscriptions'
  | 'holdings'
  | 'budgets'
  | 'reports'
  | 'settings'
export type FormMode =
  | 'entry'
  | 'account'
  | 'project'
  | 'plan'
  | 'installment'
  | 'statement'
  | 'rewards'
  | 'subscription'
  | 'holding'
  | 'budget'
  | 'reserve'
  | 'catalog'
  | 'template'
  | 'card-emi-post'
  | 'reconcile'
  | 'batch'
  | 'receipt-add'
  | 'requote'
  | 'reward-program'
  | 'reward-credit'
  | 'cashback-expectation'
  | 'link-cashback'
  | 'loan-revise'
  | 'loan-contribution'
  | 'loan-payment'
/** Acquire the active editor's write slot and return its release function. */
export type BeginEditorSave = () => (() => void) | undefined
export interface FormRequest {
  kind: FormMode
  id?: string
  entryKind?: string
  account?: string
  person?: string
  project?: string
  purchase?: string
  schedule?: string
  statement?: string
  template?: string
  subscription?: string
  holding?: string
  obligation?: string
  settlement?: Pick<Obligation, 'label' | 'day' | 'person' | 'remaining'>
  source?: Entry
  action?: 'duplicate' | 'correct'
}
export interface Workspace {
  accounts: Account[]
  catalog: Catalog
  recent: Entry[]
  statements: Statement[]
  rewards: Rewards[]
  rewardPrograms: RewardProgram[]
  plans: Plan[]
  projects: Project[]
  holdings: Holding[]
  subscriptions: Subscription[]
  reserves: Reserve[]
  budgets: Budget[]
  templates: Template[]
  months: Rollup[]
  /** Entries that a correction or reversal has taken out of the totals. */
  voided: ReadonlyMap<string, 'corrected' | 'reversed'>
  /** Deleted entries that can still be restored, latest first. */
  deletions: Deletion[]
}
export interface ReadStatus {
  loading: boolean
  updating: boolean
  error?: string
  again: () => void
}
export interface ScreenProps {
  data: Workspace
  ledger: Ledger
  month: string
  day: string
  demo: boolean
  rev: number
  todayForAction: () => string
  workspaceRead?: ReadStatus
  initialFilters?: Filters
  remindersFailed: boolean
  navigate: (r: Route, filters?: Filters) => void
  open: (request: FormRequest) => void
  inspect: (e: Entry) => void
  saved: (notice?: string) => void
}
