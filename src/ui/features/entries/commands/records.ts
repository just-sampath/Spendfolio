import { hasFormRowCount } from '../../../shared/form-data'
import { archiveCategoryField, checkEditorSubmission, entryField } from '../field-contract'
import type { Account, Command, Kind, Project, Subscription, Budget } from '../../../../domain/model'
import { must } from '../../../../domain/math'
import type { FormBase } from './meta'
import { formMeta, datedFormMeta } from './meta'
import { value, values, optional, amount, number } from './read'

export function accountCommand(f: FormData, base: FormBase, accountKind: Kind, a?: Account): Command {
  const meta = a ? formMeta(f, base) : datedFormMeta(f, base, true)
  const account: Account = {
    type: 'account',
    id: base.record,
    name: value(f, entryField.title),
    kind: accountKind,
    balance: 0,
    institution: optional(f, entryField.institution),
    lastFour: optional(f, entryField.lastfour),
    limit: accountKind === 'card' ? amount(f, entryField.limit) : undefined,
    cycleDay: optional(f, entryField.cycle) ? number(f, entryField.cycle) : undefined,
    dueDay: optional(f, entryField.due) ? number(f, entryField.due) : undefined,
    archived: f.has(entryField.archived),
    ...(a?.closingDayNextBill === undefined ? {} : { closingDayNextBill: a.closingDayNextBill }),
  }
  return {
    ...meta,
    type: 'account',
    account,
    opening: a ? 0 : amount(f, entryField.opening),
  }
}
export function projectCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  const record: Project = {
    type: 'project',
    id: base.record,
    name: value(f, entryField.title),
    kind: value(f, entryField.projectKind) as Project['kind'],
    start: value(f, entryField.start),
    end: optional(f, entryField.end),
    goal: optional(f, entryField.goal) ? amount(f, entryField.goal) : undefined,
    color: value(f, entryField.color),
    notes: optional(f, entryField.note),
    people: values(f, entryField.people),
    status: value(f, entryField.status) as Project['status'],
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
      name: value(f, entryField.title),
      card: selectedCard,
      start: value(f, entryField.start),
      close: value(f, entryField.close),
      due: value(f, entryField.due),
      total: amount(f, entryField.amount),
      minimum: amount(f, entryField.minimum),
      rounding: f.has(entryField.rounding),
    },
  }
}
export function pointsCommand(f: FormData, base: FormBase): Command {
  const meta = datedFormMeta(f, base)
  const kind = value(f, entryField.rewardKind)
  must(kind === 'earn' || kind === 'adjust' || kind === 'expire', 'Choose the points activity type.')
  return {
    ...meta,
    type: 'reward',
    card: value(f, entryField.card),
    points: kind === 'expire' ? -Math.abs(number(f, entryField.points)) : number(f, entryField.points),
    kind,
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
      name: value(f, entryField.title),
      amount: amount(f, entryField.amount),
      category: value(f, entryField.category),
      account: value(f, entryField.account),
      next: value(f, entryField.next),
      cadence: value(f, entryField.cadence) as Subscription['cadence'],
      status: value(f, entryField.status) as Subscription['status'],
      reminder: f.has(entryField.reminder),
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
      name: value(f, entryField.title),
      account: value(f, entryField.account),
      invested: amount(f, entryField.invested),
      next: optional(f, entryField.next),
      expected: optional(f, entryField.expected) ? amount(f, entryField.expected) : undefined,
      cadence: value(f, entryField.cadence) as 'once' | 'monthly' | 'yearly',
      note: optional(f, entryField.note),
      entry: optional(f, entryField.purchaseId),
    },
  }
}
export function budgetCommand(f: FormData, base: FormBase, budget?: Budget): Command {
  const meta = formMeta(f, base)
  const id = 'budget:' + value(f, entryField.month) + ':' + value(f, entryField.category)
  return {
    ...meta,
    type: 'save',
    record: {
      type: 'budget',
      id,
      month: value(f, entryField.month),
      category: value(f, entryField.category),
      amount: amount(f, entryField.amount),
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
      name: value(f, entryField.title),
      account: value(f, entryField.account),
      amount: amount(f, entryField.amount),
      goal: optional(f, entryField.goal) ? amount(f, entryField.goal) : undefined,
    },
  }
}
export function categoriesCommand(f: FormData, base: FormBase): Command {
  const meta = formMeta(f, base)
  const ids = values(f, entryField.catId)
  checkEditorSubmission(f, 'catalog', undefined, ids.map(archiveCategoryField))
  const names = values(f, entryField.catName)
  const colors = values(f, entryField.catColor)
  const icons = values(f, entryField.catIcon)
  must(
    hasFormRowCount(f, entryField.catCount, ids.length) &&
      [names, colors, icons].every((column) => column.length === ids.length),
    'Complete every category row.',
  )
  return {
    ...meta,
    type: 'catalog',
    categories: ids.map((id, i) => ({
      id,
      name: names[i],
      icon: icons[i],
      tint: colors[i],
      archived: f.has(archiveCategoryField(id)),
    })),
    merchant: optional(f, entryField.merchant),
    tag: optional(f, entryField.tag),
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
      name: value(f, entryField.title),
      account: value(f, entryField.account),
      category: value(f, entryField.category),
      amount: amount(f, entryField.amount),
      merchant: optional(f, entryField.merchant),
      note: optional(f, entryField.note),
      tags: meta.tags,
    },
  }
}
