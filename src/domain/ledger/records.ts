import { holdingKinds, liquidKinds } from '../core/model'
import type { Account, Subscription, Plan, Editable, Reserve, Holding } from '../core/model'
import {
  dueDay,
  installmentDue,
  integer,
  key,
  label,
  LIMIT,
  money,
  must,
  sum,
  validDay,
  validMonth,
  remainingBill,
} from '../core/math'
import type { CommandOf, Write, Planned } from './write'
import { EQUITY, clone, unique, add } from './write'
import { addObligation } from './debts'
import { cardBills } from './bill-links'

const allKinds = [...liquidKinds, ...holdingKinds, 'card', 'loan', 'person']
const tinted = (s: string) => /^#[a-f0-9]{6}$/i.test(s)

export async function planAccount(write: Write, command: CommandOf<'account'>): Planned {
  const a = clone(command.account)
  key(a.id)
  label(a.name)
  must(a.type === 'account' && allKinds.includes(a.kind), 'Choose a valid account type.')
  if (a.institution) label(a.institution)
  if (a.lastFour) must(/^\d{4}$/.test(a.lastFour), 'Enter four digits or leave them blank.')
  if (a.kind === 'card') {
    money(a.limit ?? 0)
    for (const day of [a.cycleDay, a.dueDay])
      if (day !== undefined) must(Number.isInteger(day) && day >= 1 && day <= 31, 'Cycle day must be 1–31.')
  }
  must(
    a.closingDayNextBill === undefined || (a.kind === 'card' && typeof a.closingDayNextBill === 'boolean'),
    'Only a credit card can have a closing-day rule.',
  )
  const prev = await write.reading<Account>(a.id)
  must(!prev || (prev.type === 'account' && a.kind === prev.kind), 'Account type cannot be changed.')
  must(!prev || command.opening === 0, 'Use a balance adjustment for an existing account.')
  a.balance = prev?.balance ?? 0
  if (a.kind === 'person') {
    a.receivable = prev?.receivable ?? Math.max(0, a.balance)
    a.payable = prev?.payable ?? Math.max(0, -a.balance)
  }
  if (a.archived && a.kind === 'person')
    must(!a.receivable && !a.payable, 'Settle both directions of this person’s obligations before archiving.')
  if (a.archived && a.kind === 'card') {
    const open = (await cardBills(write, a.id)).sort((a, b) => b.close.localeCompare(a.close))[0]
    must(!open || remainingBill(open) === 0, 'Reconcile the latest bill before archiving.')
  }
  if (a.archived) {
    must(a.balance === 0 && command.opening === 0, 'Only zero-balance accounts can be archived.')
    must(
      !(await write.related<Reserve>('reserve', 'account', a.id)).some((x) => x.amount > 0),
      'Release reserved money before archiving this account.',
    )
    must(
      !(await write.related<Subscription>('subscription', 'account', a.id)).some((x) => x.status === 'active'),
      'Pause, cancel or change the payment account of active subscriptions first.',
    )
    must(
      !(await write.related<Plan>('plan', 'debt', a.id)).some(
        (x) => x.installments.some((i) => !i.actual && installmentDue(i) > 0) && !x.closed && !x.cancelled,
      ),
      'Resolve active repayment plans before archiving this account.',
    )
    must(
      !(await write.related<Holding>('holding', 'account', a.id)).some((x) => x.next),
      'Resolve or remove future holding schedules before archiving this account.',
    )
  }
  write.put(a)
  integer(command.opening, LIMIT)
  if (command.opening && a.kind === 'person')
    await addObligation(write, {
      type: 'obligation',
      id: 'opening:' + command.id,
      person: a.id,
      source: command.id,
      day: command.day,
      label: command.label,
      kind: 'opening',
      original: command.opening,
      remaining: command.opening,
    })
  if (command.opening) {
    const e = write.record('opening', Math.abs(command.opening))
    add(e, a.id, command.opening)
    add(e, EQUITY, -command.opening)
  }
}

export async function planCatalog(write: Write, command: CommandOf<'catalog'>): Planned {
  const c = await write.catalog()
  if (command.categories) {
    must(command.categories.length > 0 && command.categories.length <= 150, 'Keep between 1 and 150 categories.')
    unique(
      command.categories.map((c) => key(c.id)),
      'Category identifiers must be unique.',
    )
    for (const cat of command.categories) {
      label(cat.name, 80)
      label(cat.icon, 40)
      must(tinted(cat.tint), 'Choose a valid category colour.')
    }
    for (const previous of c.categories)
      must(
        command.categories.some((x) => x.id === previous.id),
        'Archive a category to retain its history.',
      )
    c.categories = clone(command.categories)
  }
  if (command.merchant) c.merchants = [...new Set([...c.merchants, label(command.merchant)])].slice(-1000)
  if (command.tag) c.tags = [...new Set([...c.tags, label(command.tag, 60)])].slice(-150)
  write.put(c)
}

export async function planSavedRecord(write: Write, command: CommandOf<'save'>): Planned {
  const record: Editable = clone(command.record)
  const prev = await write.reading(record.id)
  must(!prev || prev.type === record.type, 'This identifier is already used.')
  if ('name' in record) label(record.name)
  switch (record.type) {
    case 'project':
      validDay(record.start)
      if (record.end) must(validDay(record.end) >= record.start, 'The end date must follow the start date.')
      must(
        ['trip', 'project'].includes(record.kind) &&
          ['open', 'complete'].includes(record.status) &&
          tinted(record.color),
        'Choose a valid project type or status.',
      )
      must(record.people.length <= 30, 'A project can have up to 30 people.')
      unique(record.people, 'Project people must be unique.')
      await Promise.all(record.people.map((p) => write.account(p, ['person'])))
      if (record.goal !== undefined) money(record.goal, true)
      if (record.notes) label(record.notes, 2000)
      break
    case 'budget':
      validMonth(record.month)
      if (record.category !== 'all') await write.category(record.category)
      money(record.amount)
      break
    case 'reserve': {
      must(
        !record.loanPlan && !(prev?.type === 'reserve' && prev.loanPlan) && !record.id.startsWith('loan-reserve:'),
        'Loan contributions are released only through their linked payment.',
      )
      const a = await write.account(record.account, liquidKinds)
      money(record.amount, true)
      const existing = await write.reader.list<Reserve>('reserve')
      const reserved = sum(existing.filter((x) => x.id !== record.id && x.account === a.id).map((x) => x.amount))
      must(
        record.amount === 0 || sum([record.amount, reserved]) <= a.balance,
        'This reserve plus existing reserves exceeds the selected account balance.',
      )
      if (record.goal !== undefined) money(record.goal)
      break
    }
    case 'template':
      await write.account(record.account, [...liquidKinds, 'card'])
      await write.category(record.category)
      money(record.amount)
      if (record.merchant) label(record.merchant)
      if (record.note) label(record.note, 2000)
      if (record.tags) {
        must(record.tags.length <= 16, 'Choose up to 16 tags.')
        record.tags.forEach((t) => label(t, 60))
      }
      break
    case 'subscription':
      await write.account(record.account, [...liquidKinds, 'card'])
      await write.category(record.category)
      money(record.amount)
      validDay(record.next)
      must(
        ['monthly', 'quarterly', 'yearly'].includes(record.cadence) &&
          ['active', 'paused', 'cancelled'].includes(record.status),
        'Choose a valid subscription cycle or status.',
      )
      must(typeof record.reminder === 'boolean', 'Choose whether to display an app reminder.')
      record.lastPaid = (prev as Subscription | undefined)?.lastPaid
      record.anchorDay =
        prev?.type === 'subscription' && prev.next === record.next ? prev.anchorDay : Number(record.next.slice(-2))
      break
    case 'holding':
      await write.account(record.account, holdingKinds)
      money(record.invested, true)
      record.lastPaid = prev?.type === 'holding' ? prev.lastPaid : undefined
      if (record.next) validDay(record.next)
      record.anchorDay = !record.next
        ? undefined
        : prev?.type === 'holding' && prev.next === record.next
          ? prev.anchorDay
          : dueDay(record.next)
      if (record.expected !== undefined) money(record.expected, true)
      if (record.cadence)
        must(['once', 'monthly', 'yearly'].includes(record.cadence), 'Choose a valid holding schedule.')
      if (record.note) label(record.note, 2000)
      if (record.entry) must(await write.reader.entry(key(record.entry)), 'The linked posting was not found.')
      break
    default:
      throw new Error('Unknown record type.')
  }
  if (command.replaces !== undefined && command.replaces !== record.id) {
    const before = await write.reading(command.replaces)
    must(
      record.type === 'budget' && before?.type === 'budget',
      'Only a budget can be moved to another month or category.',
    )
    must(!prev, 'A budget already exists for that month and category. Edit that one, or remove it first.')
    write.removeDocs.push(before.id)
  }
  write.put(record)
}

export async function planRemoveBudget(write: Write, command: CommandOf<'remove-budget'>): Planned {
  must(!command.receipt, 'A budget has no receipt.')
  const budget = await write.reading(command.budget)
  must(budget?.type === 'budget', 'That budget is no longer here.')
  return { docs: [], removeDocs: [budget.id] }
}

export async function planAmend(write: Write, command: CommandOf<'amend'>): Planned {
  must(!command.receipt, 'Attachments cannot be changed from this form.')
  const existing = await write.reader.entry(key(command.entry))
  must(existing, 'That entry could not be found.')
  const c = await write.catalog()
  const { label: oldLabel, note, merchant, tags, time } = existing
  write.put({
    type: 'amendment',
    id: command.id,
    entry: existing.id,
    day: command.day,
    previous: { label: oldLabel, note, merchant, tags, time },
  })
  const updated = {
    ...existing,
    ...(command.time !== undefined
      ? { time: command.time, ...(command.time !== existing.time ? { timeFilled: undefined } : {}) }
      : {}),
    label: command.label.trim(),
    note: command.note?.trim(),
    merchant: command.merchant?.trim(),
    tags: [...new Set(command.tags ?? [])],
  }
  if (updated.merchant && !c.merchants.includes(updated.merchant)) {
    c.merchants = [...c.merchants, updated.merchant].slice(-1000)
    write.put(c)
  }
  if (updated.tags.some((t) => !c.tags.includes(t))) {
    c.tags = [...new Set([...c.tags, ...updated.tags])].slice(-150)
    write.put(c)
  }
  return { docs: [...write.docs.values()], entry: updated }
}
