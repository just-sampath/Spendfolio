import type { Account, Deletion, Entry, EventKind, Plan, Reversed, Rollup, Slice } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { addRollup, canonical, monthEnd, must, sum, validDay } from '../domain/math'
import { applyRollup } from '../domain/ledger/rollup'
import { earlierChargeDates, explicitChargeId, placementFor, sourcePlacements } from '../domain/statement-attribution'
import type { PlacementIndex } from '../domain/statement-attribution'
import type { Ledger } from './repository'
import { normal, term } from './references'
import { inMovementCycle } from './card-activity'
import type { MovementCycle } from './card-activity'
import { makeReportProjection, matchesAccounts, selectedAccounts } from './report-scope'
import type { ReportMeasure, ReportRollup } from './report-scope'

export interface Filters {
  from?: string
  through?: string
  search?: string
  account?: string
  accounts?: string[]
  report?: boolean
  measures?: ReportMeasure[]
  category?: string
  project?: string
  person?: string
  kind?: EventKind
  order?: 'new' | 'old' | 'amount'
  merchant?: string
  tag?: string
  linked?: string
  /** One card billing cycle, which can differ from the entries' own dates. */
  cycle?: MovementCycle
  /** Include deleted entries and the postings that cancel them. */
  deleted?: boolean
}
type EntryKey = Pick<Entry, 'id' | 'day' | 'amount' | 'time'>
export interface QueryCursor {
  month: number
  identity: string
  revision: number
  filters: string
  last: EntryKey
}
export interface QueryResult {
  items: Entry[]
  next?: QueryCursor
}
const lex = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1)
function beyondCycleRange(e: Entry, f: Filters, placements?: PlacementIndex) {
  if (!f.cycle) return false
  const inRange = (!f.from || e.day >= f.from) && (!f.through || e.day <= f.through)
  if (inRange) return false
  if (placements && placementFor(e, placements)) return inMovementCycle(e, f.cycle, placements)
  return Boolean(f.from && e.day < f.from && f.cycle.closing && explicitChargeId(e) === f.cycle.closing.id)
}
/** Resolve the same explicit bill ownership as V3/V4. Reach older posted
 * installments through the card's plan index and the journal's plan index,
 * without scanning the card's unrelated history or a missing cycle. */
async function cyclePins(book: Ledger, f: Filters, placements?: PlacementIndex) {
  const pins = new Map<string, Entry[]>()
  if (!f.cycle || !f.from) return pins
  const add = (e: Entry) => {
    if (!beyondCycleRange(e, f, placements)) return
    const m = e.day.slice(0, 7),
      p = pins.get(m) ?? []
    if (!p.some((x) => x.id === e.id)) p.push(e)
    pins.set(m, p)
  }
  for (const [id, slot] of placements ?? []) {
    if (
      f.cycle.closing
        ? slot.close !== f.cycle.closing.close || slot.start !== f.cycle.closing.start
        : f.cycle.after && slot.close <= f.cycle.after.close
    )
      continue
    if (slot.day && slot.day >= f.from && (!f.through || slot.day <= f.through)) continue
    const e = await book.entry(id)
    if (e) {
      add(e)
      if (e.voided?.by) {
        const x = await book.entry(e.voided.by)
        if (x && x.day === e.day) add(x)
      }
    }
  }
  if (!f.cycle.closing) return pins
  for (const p of await book.related<Plan>('plan', 'debt', f.cycle.card)) {
    const dates = earlierChargeDates(p, f.cycle.closing.id, f.from)
    for (const month of new Set([...dates].map((d) => d.slice(0, 7)))) {
      for await (const e of postings(book, month, term('linked', p.id))) {
        if (dates.has(e.day) && inMovementCycle(e, f.cycle, placements)) add(e)
      }
    }
  }
  return pins
}
function matcher(f: Filters, placements?: PlacementIndex) {
  const search = f.search ? normal(f.search) : undefined
  return (e: Entry) => {
    if ((e.hidden && !f.deleted) || (f.cycle && !inMovementCycle(e, f.cycle, placements))) return false
    if (((f.from && e.day < f.from) || (f.through && e.day > f.through)) && !beyondCycleRange(e, f, placements))
      return false
    if (!matchesAccounts(e, f) || (f.person && !e.legs.some((l) => l.account === f.person))) return false
    if (
      (f.category && f.category !== 'all' && e.category !== f.category) ||
      (f.project && e.project !== f.project && !e.projectSettlements?.some((x) => x.project === f.project)) ||
      (f.kind && e.kind !== f.kind) ||
      (f.linked && e.linked !== f.linked)
    )
      return false
    if (
      (f.merchant && normal(e.merchant ?? '') !== normal(f.merchant)) ||
      (f.tag && !(e.tags ?? []).some((t) => normal(t) === normal(f.tag!)))
    )
      return false
    return (
      !search || normal([e.label, e.note, e.merchant, ...(e.tags ?? [])].filter(Boolean).join(' ')).includes(search)
    )
  }
}
/** Postings that no longer count: an entry corrected, deleted or taken back on its
 * own date, and the one that cancels it. A reversal dated later is money that moved
 * back, so it stays. Markers also cover entries saved before they carried a flag. */
async function cancelledPostings(book: Ledger): Promise<ReadonlySet<string>> {
  const pairs = await Promise.all(
    (await book.list<Reversed>('reversed')).map(async ({ id, by }) => {
      const original = id.slice('reversed:'.length)
      // Corrections and deletions always cancel an entry on that entry's date.
      return by.endsWith(':reversal') || (await book.entry(by))?.day === (await book.entry(original))?.day
        ? [original, by]
        : []
    }),
  )
  return new Set(pairs.flat())
}
/** An entry as it stands now: under its new identity once it was deleted and restored. */
export async function entryNow(book: Ledger, id: string): Promise<Entry | undefined> {
  const entry = await book.entry(id),
    restored =
      entry?.voided?.how === 'deleted' ? (await book.document<Deletion>('deletion:' + id))?.restored : undefined
  return restored ? entryNow(book, restored) : entry
}
/** Money that came back: a refund of a purchase, or an entry reversed later. */
const returning: EventKind[] = ['refund', 'reversal']
/** Both are found under the merchant and tags, as they are now, of the entry they
 * give back. A merchant entered on the refund itself wins, and its tags are added. */
function returnedNames(book: Ledger, f: Filters) {
  type Names = Pick<Entry, 'merchant' | 'tags'>
  const known = new Map<string, Promise<Names>>()
  const names = async (e: Entry | undefined): Promise<Names> => {
    if (!e?.linked || !returning.includes(e.kind)) return { merchant: e?.merchant, tags: e?.tags }
    const linked = e.linked,
      from = known.get(linked) ?? book.entry(linked).then(names)
    known.set(linked, from)
    const { merchant, tags = [] } = await from
    return { merchant: e.merchant || merchant, tags: [...(e.tags ?? []), ...tags] }
  }
  return async (e: Entry): Promise<Entry> =>
    returning.includes(e.kind) && (f.merchant || f.tag || f.search) ? { ...e, ...(await names(e)) } : e
}
/** The merchant and tag indexes list these only under names of their own, so the
 * month's refunds and reversals are read beside them. */
const readApart = (f: Filters, reference: string | undefined): readonly EventKind[] =>
  reference && [f.merchant && term('merchant', f.merchant), f.tag && term('tag', f.tag)].includes(reference)
    ? returning.filter((kind) => !f.kind || f.kind === kind)
    : []
async function* postings(book: Ledger, month: string, reference?: string): AsyncGenerator<Entry> {
  let marker: string | undefined
  do {
    const p = await book.page(month, 96, marker, reference)
    marker = p.next
    yield* p.items
  } while (marker)
}
/** A month's stored summary, without the postings that cancel each other out. */
async function monthTotals(book: Ledger, month: string, cancelled: ReadonlySet<string>): Promise<Rollup | undefined> {
  const roll = await book.month(month)
  if (!roll || !cancelled.size) return roll
  const taken: Entry[] = []
  for await (const e of postings(book, month, term('kind', 'reversal')))
    if (cancelled.has(e.id) && !e.hidden) taken.push(e)
  if (taken.every((e) => e.cashIn <= 0 && e.cashOut <= 0)) return { ...roll, entries: roll.entries - 2 * taken.length }
  // An earlier version counted the cancelled amount as money in and money out.
  const rebuilt = addRollup(month)
  for await (const e of postings(book, month)) if (!e.hidden && !cancelled.has(e.id)) applyRollup(rebuilt, e)
  return rebuilt
}
/** Summaries of the months that have entries, in the order asked for. */
export async function monthRolls(book: Ledger, months: readonly string[]): Promise<Rollup[]> {
  const cancelled = await cancelledPostings(book)
  return (await Promise.all(months.map((month) => monthTotals(book, month, cancelled)))).filter(
    (roll) => roll !== undefined,
  )
}
function monthSet(months: string[], f: Filters) {
  if (f.from) validDay(f.from)
  if (f.through) validDay(f.through)
  must(!f.from || !f.through || f.from <= f.through, 'The report end must be on or after the start.')
  return months
    .filter((m) => (!f.from || m >= f.from.slice(0, 7)) && (!f.through || m <= f.through.slice(0, 7)))
    .reverse()
}
export async function narrowest(book: Ledger, month: string, f: Filters) {
  const choices: string[] = []
  for (const [field, value] of Object.entries({
    account: selectedAccounts(f).length === 1 ? selectedAccounts(f)[0] : undefined,
    project: f.project,
    category: f.category === 'all' ? undefined : f.category,
    kind: f.kind,
    merchant: f.merchant,
    tag: f.tag,
    linked: f.linked,
  }))
    if (value) choices.push(term(field, value))
  if (f.person) choices.push(term('account', f.person))
  const unique = [...new Set(choices)]
  if (!unique.length) return undefined
  const counts = await Promise.all(unique.map(async (key) => ({ key, count: await book.count(month, key) })))
  counts.sort((a, b) => a.count - b.count || lex(a.key, b.key))
  return counts[0].key
}
export async function queryEvents(
  book: Ledger,
  f: Filters,
  cursor?: QueryCursor,
  pageLimit = 50,
): Promise<QueryResult> {
  const revision = await book.adapter.revision(),
    identity = book.adapter.identity(),
    filters = canonical(f)
  if (cursor)
    must(
      cursor.identity === identity && cursor.revision === revision && cursor.filters === filters,
      'This result changed. Restart the report from its first page.',
    )
  const check = async () => must(revision === (await book.adapter.revision()), 'The ledger changed; rerun this report.')
  const placements = f.cycle ? (await sourcePlacements(book, f.cycle.card)).placement : undefined
  const normalMonths = new Set(monthSet((await book.book()).months, f)),
    pins = await cyclePins(book, f, placements),
    old = f.order === 'old',
    amount = f.order === 'amount'
  const months = [...new Set([...normalMonths, ...pins.keys()])].sort((a, b) => (old ? lex(a, b) : lex(b, a)))
  const match = matcher(f, placements),
    named = returnedNames(book, f)
  const hits: Entry[] = []
  // Local time is encrypted, never included in the storage/index order key. Unknown
  // historical times sort before known times ascending and after them descending.
  const chronological = (a: EntryKey, b: EntryKey) =>
    lex(a.day, b.day) || lex(a.time ?? '', b.time ?? '') || lex(a.id, b.id)
  const compare = amount
    ? (a: EntryKey, b: EntryKey) => b.amount - a.amount || chronological(b, a)
    : old
      ? chronological
      : (a: EntryKey, b: EntryKey) => chronological(b, a)
  const key = (e: Entry): EntryKey => ({ id: e.id, day: e.day, amount: e.amount, time: e.time })
  // Regular pages remain 50 rows. A live refresh may reread its already
  // visible window, issuing a cursor from the same new journal revision.
  must(Number.isSafeInteger(pageLimit) && pageLimit > 0, 'Enter a valid result limit.')
  const trim = () => {
    hits.sort(compare)
    if (hits.length > pageLimit + 1) hits.length = pageLimit + 1
  }
  const result = (): QueryResult => {
    trim()
    const items = hits.slice(0, pageLimit)
    const last = items.at(-1)
    return {
      items,
      next:
        hits.length > pageLimit && last
          ? { month: amount ? 0 : months.indexOf(last.day.slice(0, 7)), last: key(last), identity, revision, filters }
          : undefined,
    }
  }
  if (cursor)
    must(
      cursor.last && Number.isInteger(cursor.month) && cursor.month >= 0,
      'This result changed. Restart the report from its first page.',
    )
  // All rows on the cursor's day must be reconsidered: ID order doesn't encode
  // time. A date prefix jumps straight to that day without a scan of newer days.
  const boundary = (day: string) => day.slice(-2) + (old ? ':' : ':\uffff')
  for (let i = amount ? 0 : (cursor?.month ?? 0); i < months.length; i++) {
    const month = months[i]
    const explicit = pins.get(month) ?? [],
      seenPins = new Set(explicit.map((e) => e.id))
    const keep = async (e: Entry) => {
      if (match(await named(e)) && (!cursor || (!amount && i > cursor.month) || compare(e, cursor.last) > 0))
        hits.push(e)
    }
    for (const e of explicit) await keep(e)
    if (!normalMonths.has(month)) {
      trim()
      await check()
      if (!amount && hits.length > pageLimit) return result()
      continue
    }
    const reference = await narrowest(book, month, f),
      apart = readApart(f, reference)
    for (const kind of apart)
      for await (const e of postings(book, month, term('kind', kind))) if (!seenPins.has(e.id)) await keep(e)
    let row: string | undefined
    if (!amount && cursor && i === cursor.month) row = boundary(cursor.last.day)
    else if (!amount) {
      const limit = old ? f.from : f.through
      if (limit?.slice(0, 7) === month) row = boundary(limit)
    }
    do {
      const p = await book.page(month, 96, row, reference, old ? 'next' : 'prev')
      row = p.next
      for (const e of p.items) if (!seenPins.has(e.id) && !apart.includes(e.kind)) await keep(e)
      trim()
      await check()
      // Stop only once the physical scan has passed the day's boundary of the
      // 50th result. A later ID on that same date might have an earlier clock
      // time. Keep only the best 51 rows plus the current bounded storage page.
      if (!amount && hits.length > pageLimit) {
        const physicalLast = p.items.at(-1),
          cutoff = hits[pageLimit - 1]
        if (!row || (physicalLast && (old ? physicalLast.day > cutoff.day : physicalLast.day < cutoff.day)))
          return result()
      }
      const physicalLast = p.items.at(-1)
      if (
        !amount &&
        physicalLast &&
        (old ? f.through && physicalLast.day > f.through : f.from && physicalLast.day < f.from)
      )
        break
    } while (row)
  }
  await check()
  return result()
}
export async function monthReports(book: Ledger, f: Filters) {
  const revision = await book.adapter.revision()
  const placements = f.cycle ? (await sourcePlacements(book, f.cycle.card)).placement : undefined
  const normalMonths = new Set(monthSet((await book.book()).months, f)),
    pins = await cyclePins(book, f, placements),
    months = [...new Set([...normalMonths, ...pins.keys()])].sort(),
    result: ReportRollup[] = []
  const projection = f.report ? await makeReportProjection(book, f) : undefined
  const scoped = Boolean(
    f.cycle ||
    f.report ||
    f.accounts?.length ||
    (f.category && f.category !== 'all') ||
    f.account ||
    f.project ||
    f.person ||
    f.kind ||
    f.search ||
    f.merchant ||
    f.tag ||
    f.linked,
  )
  const match = matcher(f, placements),
    named = returnedNames(book, f),
    cancelled = await cancelledPostings(book)
  for (const month of months) {
    const whole = !scoped && (!f.from || f.from <= month + '-01') && (!f.through || f.through >= monthEnd(month))
    if (whole) {
      const roll = await monthTotals(book, month, cancelled)
      if (roll) result.push(roll)
      continue
    }
    const roll = addRollup(month),
      explicit = pins.get(month) ?? [],
      seenPins = new Set(explicit.map((e) => e.id))
    const count = async (e: Entry) => {
      if (!cancelled.has(e.id) && match(await named(e))) {
        if (projection) await projection(roll, e)
        else applyRollup(roll, e)
      }
    }
    for (const e of explicit) await count(e)
    if (normalMonths.has(month)) {
      const reference = await narrowest(book, month, f),
        apart = readApart(f, reference)
      for await (const e of postings(book, month, reference))
        if (!seenPins.has(e.id) && !apart.includes(e.kind)) await count(e)
      for (const kind of apart)
        for await (const e of postings(book, month, term('kind', kind))) if (!seenPins.has(e.id)) await count(e)
    }
    must(revision === (await book.adapter.revision()), 'The ledger changed; rerun this report.')
    result.push(roll)
  }
  must(revision === (await book.adapter.revision()), 'The ledger changed; rerun this report.')
  return result
}
export function balances(a: Account[]) {
  const net = sum(a.map((x) => x.balance))
  const cash = sum(a.filter((x) => liquidKinds.includes(x.kind)).map((x) => x.balance))
  const holdings = sum(a.filter((x) => holdingKinds.includes(x.kind)).map((x) => x.balance))
  const cards = sum(a.filter((x) => x.kind === 'card').map((x) => x.balance))
  const loans = sum(a.filter((x) => x.kind === 'loan').map((x) => x.balance))
  const receivable = sum(a.filter((x) => x.kind === 'person').map((x) => x.receivable ?? Math.max(0, x.balance)))
  const payable = sum(a.filter((x) => x.kind === 'person').map((x) => x.payable ?? Math.max(0, -x.balance)))
  return { net, cash, holdings, cards, loans, receivable, payable }
}
export function projectSlice(rolls: Rollup[], id: string): Slice {
  const entries = rolls.flatMap((r) => (r.projects[id] ? [r.projects[id]] : []))
  return {
    gross: sum(entries.map((r) => r.gross)),
    own: sum(entries.map((r) => r.own)),
    recovered: sum(entries.map((r) => r.recovered)),
    refunded: sum(entries.map((r) => r.refunded)),
    expected: sum(entries.map((r) => r.expected)),
  }
}
