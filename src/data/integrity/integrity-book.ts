import { canonical, must, sum, today, validDay } from '../../domain/core/math'
import { everyKind } from '../../domain/core/model'
import type {
  Account,
  Claim,
  Document,
  Entry,
  EventKind,
  Obligation,
  Plan,
  Rollup,
  Statement,
  Id,
  Catalog,
  Command,
  ReceiptLink,
  RewardUse,
  RewardProgram,
  Rewards,
  Deletion,
} from '../../domain/core/model'
import type { DatedIssuerCashback } from '../../domain/ledger/issuer-offsets'
import type { Store } from '../core/repository'

export interface RecordSource {
  scan<T>(store: Store): AsyncIterable<{ hash: string; value: T }>
  entry(id: Id): Promise<Entry | undefined>
  operationHash(id: Id): Promise<string>
}
export const fail = (message: string) => 'Book integrity: ' + message + ' Nothing was replaced.'
export const need = (ok: unknown, message: string): void => must(ok, fail(message))
export const eventKinds = everyKind<EventKind>({
  purchase: true,
  income: true,
  transfer: true,
  opening: true,
  adjustment: true,
  refund: true,
  cashback: true,
  'card-payment': true,
  lend: true,
  borrow: true,
  'settle-in': true,
  'settle-out': true,
  'loan-draw': true,
  'emi-payment': true,
  valuation: true,
  reversal: true,
  'emi-convert': true,
  'emi-bill': true,
  'emi-offset': true,
  'emi-close': true,
  'emi-adopt': true,
  'emi-tax': true,
  'statement-rounding': true,
  'reward-credit': true,
  'loan-contribution': true,
})
export const eq = (a: unknown, b: unknown) => canonical(a) === canonical(b)
export const sortedDay = (s: string) => {
  validDay(s)
  return s <= today()
}

export type Stats = {
  q: Claim
  purchase?: { day: string; label: string }
  refund: number
  ownRefund: number
  cashback: number
  shareRefund: Map<Id, number>
  settled: Map<Id, number>
  reversed: boolean
}
export const plus = (m: Map<string, number>, key: string, n: number) => m.set(key, sum([m.get(key) ?? 0, n]))

export interface SourceMeta {
  kind: EventKind
  day: string
  issuerDay?: string
  amount: number
  revision?: number
  category?: Id
  linked?: Id
  person?: Id
  allocations?: Id[]
  card?: Id
  installment?: Id
  statement?: Id
  time?: string
  rewardUse?: RewardUse
  statementCredit?: Entry['statementCredit']
  creditAccount?: Id
}
export interface StatementRecording {
  operation: Id
  revision: number
  statement: Extract<Command, { type: 'statement' }>['statement']
}
export interface Rounding {
  id: Id
  statement: Id
  day: string
  delta: number
  revision?: number
  adjusted?: true
  undo?: true
}
/** The balancing view of one entry's legs. */
export interface Legs {
  real: Entry['legs']
  virtual: Entry['legs']
  pos: Entry['legs']
  neg: Entry['legs']
  pseudo: (id: string) => number
}
export const singleEquity = (e: Entry, { real, virtual }: Legs) =>
  need(
    real.length === 1 &&
      virtual.length === 1 &&
      virtual[0].account === '@equity' &&
      Math.abs(real[0].delta) === e.amount,
    'Invalid balance adjustment.',
  )

/** What more than one part of the check reads or fills. */
export function openBook(source: RecordSource, check: () => void) {
  const accounts = new Map<Id, Account>(),
    docs = new Map<Id, Document>(),
    claims = new Map<Id, Stats>(),
    docKeys = new Map<Id, string>()
  const acct = (id: Id, kinds?: string[]) => {
    const a = accounts.get(id)
    must(a && (!kinds || kinds.includes(a.kind)), fail('Missing or incompatible account.'))
    return a
  }
  const doc = (id: Id, type: string) => {
    need(docKeys.get(id) === type, 'Broken ' + type + ' reference.')
  }
  const claim = (id: Id | undefined) => {
    const s = id ? claims.get(id) : undefined
    must(s, fail('Missing original purchase link.'))
    return s
  }
  const kindOf = (l: { account: Id }) => acct(l.account).kind
  return {
    source,
    check,
    catalog: undefined as Catalog | undefined,
    accounts,
    docs,
    claims,
    docKeys,
    acct,
    doc,
    claim,
    kindOf,
    plans: new Map<Id, Plan>(),
    bills: new Map<Id, Statement>(),
    obligations: new Map<Id, Obligation>(),
    expectedObligations: new Map<Id, Obligation>(),
    allocated: new Map<Id, number>(),
    loanReversals: new Set<Id>(),
    receipts: new Map<Id, Id>(),
    receiptLinks: [] as ReceiptLink[],
    receiptHashes: new Map<Id, string>(),
    entryHashes: new Map<Id, string>(),
    sourceMeta: new Map<Id, SourceMeta>(),
    rolls: new Map<string, Rollup>(),
    totals: new Map<Id, number>(),
    loanReserves: new Map<string, number>(),
    loanReserveDates: new Map<string, string>(),
    planEvents: new Map<Id, Entry[]>(),
    issuerCashback: new Map<Id, DatedIssuerCashback[]>(),
    reversedOriginal: new Set<Id>(),
    deletions: new Map<Id, Deletion>(),
    sameDayPayments: new Map<Id, number>(),
    sameDayCredits: new Map<Id, number>(),
    creditAmounts: new Map<Id, number>(),
    creditMinimums: new Map<Id, number>(),
    deferred: new Map<Id, number>(),
    nextCycles: new Map<Id, Id[] | undefined>(),
    originalCycles: new Map<Id, Id[] | undefined>(),
    statementRecordings: new Map<Id, StatementRecording>(),
    billEdits: new Map<Id, number>(),
    closes: new Map<Id, Set<string>>(),
    linkedLater: new Set<Id>(),
    billLinked: [] as { revision: number; command: Extract<Command, { type: 'bill-link' }> }[],
    laterChecks: [] as (() => void)[],
    roundings: new Map<Id, Rounding>(),
    rewardRows: new Map<Id, Rewards>(),
    checkedRewards: new Set<Id>(),
    linkAudits: new Map<Id, { purchase: Id; id: Id; day: string }>(),
    linkedCreditOps: new Set<Id>(),
    programHistory: new Map<Id, { revision: number; record: RewardProgram }[]>(),
    redemptionHistory: [] as { id: Id; revision: number; use: RewardUse; kind: 'checkout' | 'statement-credit' }[],
    latestPrograms: new Map<Id, { revision: number; record: RewardProgram }>(),
    latestExpectations: new Map<Id, { revision: number; record: Document }>(),
  }
}
export type Book = ReturnType<typeof openBook>
