import type { Account, Command, Kind, Project, Subscription, Budget } from '../../../../domain/model'
import type { FormBase } from './meta'
import { formMeta } from './meta'
import { value, optional, amount, number } from './read'

export function accountCommand(f: FormData, base: FormBase, accountKind: Kind, a?: Account): Command {
  const meta = formMeta(f, base, !a)
  const account: Account = {
    type: 'account',
    id: base.record,
    name: value(f, 'title'),
    kind: accountKind,
    balance: 0,
    institution: optional(f, 'institution'),
    lastFour: optional(f, 'lastfour'),
    limit: accountKind === 'card' ? amount(f, 'limit') : undefined,
    cycleDay: optional(f, 'cycle') ? number(f, 'cycle') : undefined,
    dueDay: optional(f, 'due') ? number(f, 'due') : undefined,
    archived: f.has('archived'),
    ...(a?.closingDayNextBill === undefined ? {} : { closingDayNextBill: a.closingDayNextBill }),
  }
  return { ...meta, type: 'account', account, opening: optional(f, 'opening') ? amount(f, 'opening') : 0 }
}
export function projectCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  const record: Project = {
    type: 'project',
    id: base.record,
    name: value(f, 'title'),
    kind: value(f, 'project-kind') as Project['kind'],
    start: value(f, 'start'),
    end: optional(f, 'end'),
    goal: optional(f, 'goal') ? amount(f, 'goal') : undefined,
    color: value(f, 'color'),
    notes: optional(f, 'note'),
    people: f.getAll('people').map(String),
    status: value(f, 'status') as Project['status'],
  }
  return { ...meta, type: 'save', record }
}
export function statementCommand(f: FormData, base: FormBase, selectedCard: string): Command {
  const meta = formMeta(f, base)
  return {
    ...meta,
    type: 'statement',
    statement: {
      id: base.record,
      name: value(f, 'title'),
      card: selectedCard,
      start: value(f, 'start'),
      close: value(f, 'close'),
      due: value(f, 'due'),
      total: amount(f, 'amount'),
      minimum: amount(f, 'minimum'),
      rounding: f.has('rounding'),
    },
  }
}
export function pointsCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  return {
    ...meta,
    type: 'reward',
    card: value(f, 'card'),
    points: value(f, 'reward-kind') === 'expire' ? -Math.abs(number(f, 'points')) : number(f, 'points'),
    kind: value(f, 'reward-kind') as 'earn' | 'adjust' | 'expire',
  }
}
export function subscriptionCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  return {
    ...meta,
    type: 'save',
    record: {
      type: 'subscription',
      id: base.record,
      name: value(f, 'title'),
      amount: amount(f, 'amount'),
      category: value(f, 'category'),
      account: value(f, 'account'),
      next: value(f, 'next'),
      cadence: value(f, 'cadence') as Subscription['cadence'],
      status: value(f, 'status') as Subscription['status'],
      reminder: f.has('reminder'),
    },
  }
}
export function holdingCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  return {
    ...meta,
    type: 'save',
    record: {
      type: 'holding',
      id: base.record,
      name: value(f, 'title'),
      account: value(f, 'account'),
      invested: amount(f, 'invested'),
      next: optional(f, 'next'),
      expected: optional(f, 'expected') ? amount(f, 'expected') : undefined,
      cadence: value(f, 'cadence') as 'once' | 'monthly' | 'yearly',
      note: optional(f, 'note'),
      entry: optional(f, 'purchase-id'),
    },
  }
}
export function budgetCommand(f: FormData, base: FormBase, budget?: Budget): Command {
  const meta = formMeta(f, base)
  const id = 'budget:' + value(f, 'month') + ':' + value(f, 'category')
  return {
    ...meta,
    type: 'save',
    record: {
      type: 'budget',
      id,
      month: value(f, 'month'),
      category: value(f, 'category'),
      amount: amount(f, 'amount'),
    },
    ...(budget && budget.id !== id ? { replaces: budget.id } : {}),
  }
}
export function reserveCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  return {
    ...meta,
    type: 'save',
    record: {
      type: 'reserve',
      id: base.record,
      name: value(f, 'title'),
      account: value(f, 'account'),
      amount: amount(f, 'amount'),
      goal: optional(f, 'goal') ? amount(f, 'goal') : undefined,
    },
  }
}
export function categoriesCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  const icons = f.getAll('cat-icon'),
    names = f.getAll('cat-name'),
    colors = f.getAll('cat-color')
  return {
    ...meta,
    type: 'catalog',
    categories: f.getAll('cat-id').map((id, i) => ({
      id: String(id),
      name: String(names[i]),
      icon: String(icons[i]),
      tint: String(colors[i]),
      archived: f.has('archive-' + id),
    })),
    merchant: optional(f, 'merchant'),
    tag: optional(f, 'tag'),
  }
}
export function templateCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  return {
    ...meta,
    type: 'save',
    record: {
      type: 'template',
      id: base.record,
      name: value(f, 'title'),
      account: value(f, 'account'),
      category: value(f, 'category'),
      amount: amount(f, 'amount'),
      merchant: optional(f, 'merchant'),
      note: optional(f, 'note'),
      tags: meta.tags,
    },
  }
}
