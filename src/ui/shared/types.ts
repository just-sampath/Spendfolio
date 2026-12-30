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
export type EntryMode =
  | 'purchase'
  | 'income'
  | 'transfer'
  | 'refund'
  | 'cashback'
  | 'card-payment'
  | 'adjustment'
  | 'valuation'
  | 'lend'
  | 'borrow'
  | 'settle-in'
  | 'settle-out'
  | 'loan-draw'
  | 'reversal'
  | 'amend'
export interface EntryRequest {
  kind: 'entry'
  entryKind?: EntryMode
  account?: string
  person?: string
  project?: string
  template?: string
  subscription?: string
  holding?: string
  statement?: string
  purchase?: string
  obligation?: string
  settlement?: Pick<Obligation, 'label' | 'day' | 'person' | 'remaining'>
  source?: Entry
  action?: 'duplicate' | 'correct'
}
/** One shape for each form, with the ids that it cannot work without. */
export type FormRequest =
  | EntryRequest
  | { kind: 'account'; id?: string; entryKind?: Account['kind'] }
  | { kind: 'project'; id?: string }
  | { kind: 'subscription'; id?: string }
  | { kind: 'holding'; id?: string }
  | { kind: 'budget'; id?: string }
  | { kind: 'reserve'; id?: string }
  | { kind: 'template'; id?: string }
  | { kind: 'catalog' }
  | { kind: 'batch' }
  | { kind: 'statement'; id?: string; account?: string }
  | { kind: 'rewards'; account?: string }
  | { kind: 'reward-program'; account: string }
  | { kind: 'reward-credit'; account: string }
  | { kind: 'reconcile'; account: string }
  | { kind: 'plan'; account?: string; person?: string; purchase?: string; project?: string }
  | { kind: 'card-emi-post'; id: string; entryKind: 'convert' | 'bill' | 'offset' | 'close'; schedule?: string }
  | { kind: 'installment'; id: string; schedule?: string }
  | { kind: 'loan-payment'; id: string; schedule?: string }
  | { kind: 'requote'; id: string }
  | { kind: 'loan-revise'; id: string }
  | { kind: 'loan-contribution'; id: string }
  | { kind: 'cashback-expectation'; purchase: string }
  | { kind: 'link-cashback'; purchase: string }
  | { kind: 'receipt-add'; source: Entry }
export type FormMode = FormRequest['kind']
/** Acquire the active editor's write slot and return its release function. */
export type BeginEditorSave = () => (() => void) | undefined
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
