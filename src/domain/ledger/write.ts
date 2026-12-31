import { defaultCatalog, liquidKinds } from '../core/model'
import type {
  Account,
  Catalog,
  Command,
  Document,
  Entry,
  EventKind,
  Funding,
  Id,
  Patch,
  Project,
  Reader,
  Plan,
  Reserve,
} from '../core/model'
import { holdsUnbilled } from '../cards/card-emi'
import { addRollup, integer, key, money, must, sum } from '../core/math'
import { applyRollup } from './rollup'

/** `Extract` answers never for a command that shares its shape with others, so take the union apart. */
export type CommandOf<Type extends Command['type']> = Command extends infer One
  ? One extends { type: infer Types }
    ? Type extends Types
      ? One & { type: Type }
      : never
    : never
  : never

export const EQUITY = '@equity'

export const SPEND = '@spend'

export const INCOME = '@income'

export const CASHBACK = '@cashback'

export const REWARD_CREDIT = '@reward-credit'

export const clone = <T>(x: T) => structuredClone(x)

export const unique = <T>(items: T[], message: string) => must(items.length === new Set(items).size, message)

export const add = (e: Entry, account: Id, delta: number) => {
  if (delta) e.legs.push({ account, delta: integer(delta) })
}

export const pay = (e: Entry, list: Funding[]) => {
  e.split = list
  for (const f of list) add(e, f.account, -f.amount)
}

export type Write = ReturnType<typeof startWrite>
/** A planner either leaves its changes on the write or answers with a finished patch. */
export type Planned = Promise<Patch | void>

/** One command while it is planned: what it has read, changed and recorded so far. */
export function startWrite(reader: Reader, command: Command, was?: Entry) {
  const removeDocs: Id[] = [],
    touched = new Map<Id, Entry>()
  let entry: Entry | undefined
  const docs = new Map<Id, Document>()
  let book: Catalog | undefined
  const reading = async <T extends Document>(id: Id) =>
    (docs.get(id) as T | undefined) ?? clone(await reader.document<T>(key(id)))
  const requireDoc = async <T extends Document>(id: Id, type: T['type']) => {
    const d = await reading<T>(id)
    must(d && d.type === type, 'A linked record is no longer available.')
    return d
  }
  const put = (d: Document) => docs.set(key(d.id), d)
  const catalog = async () => (book ??= (await reading<Catalog>('catalog')) ?? defaultCatalog())
  const account = async (id: Id, kinds?: string[]) => {
    const a = await requireDoc<Account>(id, 'account')
    must(!a.archived, 'That account is archived.')
    if (kinds) must(kinds.includes(a.kind), 'That account cannot be used for this action.')
    return a
  }
  /** Unbilled EMI principal belongs to its plan; only issuer postings move it. */
  const issuerOnly = async (id: Id) =>
    must(
      !holdsUnbilled(id) && !(await related<Plan>('plan', 'emiAccount', id)).length,
      'This account holds unbilled EMI principal, so only that plan’s issuer postings can change it. Choose the card or another account.',
    )
  const project = async (id: Id | undefined) => {
    if (id) await requireDoc<Project>(id, 'project')
  }
  const category = async (id: Id) =>
    must(
      (await catalog()).categories.some((c) => c.id === id && (!c.archived || was?.category === id)),
      'Choose an active category.',
    )
  const record = (kind: EventKind, amount: number, own = amount): Entry =>
    (entry = {
      id: command.id,
      day: command.day,
      ...(command.time !== undefined ? { time: command.time } : {}),
      ...(command.timeFilled ? { timeFilled: command.timeFilled } : {}),
      label: command.label.trim(),
      kind,
      amount,
      own,
      receipt: command.receipt,
      note: command.note?.trim(),
      merchant: command.merchant?.trim(),
      tags: [...new Set(command.tags ?? [])],
      legs: [],
      income: 0,
      spend: 0,
      cashback: 0,
      refund: 0,
      cashIn: 0,
      cashOut: 0,
    })
  const funding = async (list: Funding[], kinds: string[]) => {
    must(list.length >= 1 && list.length <= 30, 'Choose at least one funding source (up to 30).')
    unique(
      list.map((f) => f.account),
      'Choose each funding source only once.',
    )
    await Promise.all(list.map((f) => account(f.account, kinds)))
    return money(sum(list.map((f) => money(f.amount))))
  }
  const related = async <T extends Document>(kind: T['type'], field: string, value: Id) => {
    const rows = reader.related
      ? await reader.related<T>(kind, field, value)
      : (await reader.list<T>(kind)).filter((x) => (x as unknown as Record<string, unknown>)[field] === value)
    return [
      ...new Map(
        [
          ...rows,
          ...([...docs.values()].filter(
            (d) => d.type === kind && (d as unknown as Record<string, unknown>)[field] === value,
          ) as T[]),
        ].map((d) => [d.id, d]),
      ).values(),
    ]
  }
  return {
    reader,
    command,
    was,
    docs,
    touched,
    removeDocs,
    /** The posting that this command records, once there is one. */
    get entry() {
      return entry
    },
    record,
    reading,
    requireDoc,
    put,
    catalog,
    account,
    issuerOnly,
    project,
    category,
    funding,
    related,
  }
}
export async function finishWrite(write: Write): Promise<Patch> {
  const e = write.entry
  if (!e) {
    must(!write.command.receipt, 'A receipt must be attached to a posting.')
    return {
      docs: [...write.docs.values()],
      ...(write.touched.size ? { entries: [...write.touched.values()] } : {}),
      ...(write.removeDocs.length ? { removeDocs: write.removeDocs } : {}),
    }
  }

  const condensed = new Map<Id, number>()
  for (const leg of e.legs) condensed.set(leg.account, sum([condensed.get(leg.account) ?? 0, leg.delta]))
  e.legs = [...condensed].filter(([, n]) => n !== 0).map(([account, delta]) => ({ account, delta }))
  const fullyRedeemed =
    e.amount === 0 &&
    e.legs.length === 0 &&
    Boolean(e.rewardUse) &&
    (e.kind === 'purchase' || (e.kind === 'reversal' && e.reversalKind === 'purchase'))
  must((fullyRedeemed || e.legs.length >= 2) && sum(e.legs.map((l) => l.delta)) === 0, 'The posting does not balance.')
  let cash = 0
  for (const l of e.legs)
    if (!l.account.startsWith('@')) {
      const a = await write.account(l.account)
      // Taking back an entry that an earlier version accepted here has to stay possible.
      if (a.kind === 'loan' && !['emi-convert', 'emi-bill', 'emi-close', 'emi-adopt', 'reversal'].includes(e.kind))
        await write.issuerOnly(a.id)
      a.balance = sum([a.balance, l.delta])
      if (liquidKinds.includes(a.kind) && l.delta < 0) {
        const earmarked = sum(
          (await write.related<Reserve>('reserve', 'account', a.id)).filter((x) => x.loanPlan).map((x) => x.amount),
        )
        must(
          !earmarked || a.balance >= earmarked,
          'This movement would spend earmarked loan contributions. Record the linked loan payment instead.',
        )
      }
      if (a.kind === 'loan' && l.delta > 0) {
        const ids = new Set((await write.related<Plan>('plan', 'debt', a.id)).map((p) => p.id))
        if (ids.size) {
          const all = await write.reader.list<Reserve>('reserve')
          const current = [
            ...new Map(
              [...all, ...[...write.docs.values()].filter((d): d is Reserve => d.type === 'reserve')].map((d) => [
                d.id,
                d,
              ]),
            ).values(),
          ]
          const reserved = sum(current.filter((d) => d.loanPlan && ids.has(d.loanPlan)).map((d) => d.amount))
          must(
            !reserved || reserved <= Math.max(0, -a.balance),
            'This debt change would strand earmarked contributions. Apply them to an actual loan payment first.',
          )
        }
      }
      if (a.kind === 'person')
        must(
          sum([a.receivable ?? 0, -(a.payable ?? 0)]) === a.balance,
          'The person’s open obligations no longer match the ledger.',
        )
      write.put(a)
      if (liquidKinds.includes(a.kind)) cash = sum([cash, l.delta])
    }
  if (
    !['opening', 'valuation', 'adjustment', 'statement-rounding'].includes(e.kind) &&
    !(e.kind === 'reversal' && ['opening', 'valuation', 'adjustment'].includes(e.reversalKind ?? ''))
  ) {
    // Taking an entry back on its own date is bookkeeping: it removes the cash the
    // original counted. A dated reversal is money that really moved back.
    const source = e.kind === 'reversal' ? write.touched.get(e.linked!) : undefined
    if (source && source.day === e.day) {
      e.cashIn = 0 - source.cashIn
      e.cashOut = 0 - source.cashOut
    } else {
      e.cashIn = Math.max(0, cash)
      e.cashOut = Math.max(0, -cash)
    }
  }
  const c = await write.catalog()
  const m = e.day.slice(0, 7)
  const month = clone(await write.reader.month(m)) ?? addRollup(m)
  applyRollup(month, e)
  if (!c.months.includes(m)) {
    c.months.push(m)
    c.months.sort()
    write.put(c)
  }
  if (e.merchant && !c.merchants.includes(e.merchant)) {
    c.merchants = [...c.merchants, e.merchant].slice(-1000)
    write.put(c)
  }
  if (e.tags?.some((t) => !c.tags.includes(t))) {
    c.tags = [...new Set([...c.tags, ...e.tags])].slice(-150)
    write.put(c)
  }
  return {
    docs: [...write.docs.values()],
    entry: e,
    ...(write.touched.size ? { entries: [...write.touched.values(), e] } : {}),
    rollup: month,
  }
}
