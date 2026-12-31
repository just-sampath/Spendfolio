import { estimateCardEmi, expectedRow, billTotal } from '../../domain/cards/card-emi'
import { addMonths, estimatedSchedule, installmentDue } from '../../domain/core/math'
import type { Account, Command, Funding, Kind, Plan, Subscription } from '../../domain/core/model'
import type { Adapter } from '../core/repository'
import { Ledger, MemoryAdapter } from '../core/repository'

import { DEMO_MONTH } from './demo-calendar'
export { DEMO_MONTH, DEMO_DATE } from './demo-calendar'
const INR = (n: number) => Math.round(n * 100)
export async function demoBook(adapter: Adapter = new MemoryAdapter()) {
  const l = new Ledger(adapter)
  let serial = 0
  const meta = (day: string, label: string, id?: string) => ({
    id: id ?? 'demo-' + String(++serial).padStart(4, '0'),
    day,
    label,
  })
  const command = (cmd: Command) => l.command(cmd)
  const accounts: [string, string, Kind, number, Partial<Account>?][] = [
    ['main', 'Axis Everyday', 'bank', 64870, { institution: 'Axis Bank', lastFour: '3092' }],
    ['savings', 'ICICI Savings', 'bank', 82650, { institution: 'ICICI Bank', lastFour: '7142' }],
    ['wallet', 'UPI Wallet', 'wallet', 1430],
    ['cash', 'Cash on hand', 'cash', 4250],
    [
      'card',
      'HDFC Millennia',
      'card',
      -8390,
      { limit: INR(160000), cycleDay: 12, dueDay: 30, institution: 'HDFC Bank', lastFour: '4821' },
    ],
    [
      'neo',
      'Axis Neo',
      'card',
      -1425,
      { limit: INR(85000), cycleDay: 19, dueDay: 7, institution: 'Axis Bank', lastFour: '1796' },
    ],
    ['loan', 'Education loan', 'loan', -98260],
    ['fund', 'Index funds', 'investment', 283440, { institution: 'Long-term portfolio' }],
    ['fd', 'SBI fixed deposit', 'fd', 375000, { institution: 'State Bank of India' }],
    ['policy', 'Life policy value', 'insurance', 0],
    ['mira', 'Mira', 'person', 0],
    ['rohan', 'Rohan', 'person', 0],
    ['asha', 'Asha', 'person', 0],
  ]
  for (const [id, name, kind, balance, extra] of accounts)
    await command({
      ...meta('2026-07-01', 'Opening balance'),
      type: 'account',
      account: { type: 'account', id, name, kind, balance: 0, ...extra },
      opening: INR(balance),
    })
  for (const p of [
    {
      id: 'coorg',
      name: 'A week in Coorg',
      kind: 'trip' as const,
      start: '2026-12-04',
      end: '2026-12-08',
      goal: INR(35000),
      color: '#6d657f',
      people: ['mira', 'rohan', 'asha'],
      status: 'complete' as const,
      notes: 'A long weekend in the hills, shared between four friends.',
    },
    {
      id: 'studio',
      name: 'Home studio',
      kind: 'project' as const,
      start: '2026-10-05',
      goal: INR(65000),
      color: '#8e7860',
      people: [],
      status: 'open' as const,
      notes: 'A slow upgrade to the work corner.',
    },
  ])
    await command({ ...meta(p.start, p.name), type: 'save', record: { type: 'project', ...p } })
  const purchase = async (
    day: string,
    label: string,
    amount: number,
    account: string,
    category: string,
    extra: { id?: string; project?: string; shares?: { person: string; amount: number }[]; funding?: Funding[] } = {},
  ) =>
    command({
      ...meta(day, label, extra.id),
      type: 'purchase',
      category,
      funding: extra.funding ?? [{ account, amount: INR(amount) }],
      shares: extra.shares ?? [],
      project: extra.project,
      merchant: label,
    })
  const income = (day: string, label: string, amount: number, account = 'main') =>
    command({ ...meta(day, label), type: 'income', amount: INR(amount), account })
  for (let month = 0; month < 5; month++) {
    const m = addMonths('2026-07-01', month).slice(0, 7)
    await income(m + '-01', 'Monthly salary', 89500 + month * 500)
    await command({
      ...meta(m + '-03', 'Home savings'),
      type: 'transfer',
      from: 'main',
      to: 'fund',
      amount: INR(18000),
    })
    for (const [i, cat] of [
      'home',
      'food',
      'groceries',
      'transport',
      'shopping',
      'food',
      'health',
      'travel',
      'groceries',
      'tools',
      'shopping',
      'home',
    ].entries())
      await purchase(
        m + '-' + String(2 + i * 2).padStart(2, '0'),
        [
          'Apartment rent',
          'Filter coffee',
          'Fresh Market',
          'Metro & cab',
          'Local makers',
          'Dinner out',
          'Wellness store',
          'Weekend ticket',
          'Neighbourhood market',
          'Software tools',
          'Supply store',
          'Internet and power',
        ][i],
        i === 0 ? 25900 : 520 + (((i + month * 11) * 886) % 3100),
        'main',
        cat,
      )
  }
  await income('2026-12-01', 'Monthly salary', 94600)
  await purchase('2026-12-02', 'Apartment rent', 25900, 'main', 'home')
  await purchase('2026-12-03', 'Grocery run', 2240, 'main', 'groceries')
  await purchase('2026-12-04', 'Hillside homestay', 15600, 'card', 'travel', {
    id: 'homestay',
    project: 'coorg',
    shares: [
      { person: 'mira', amount: INR(3900) },
      { person: 'rohan', amount: INR(3900) },
      { person: 'asha', amount: INR(3900) },
    ],
  })
  await purchase('2026-12-05', 'Coffee estate visit', 2470, 'cash', 'travel', {
    project: 'coorg',
    shares: [
      { person: 'mira', amount: INR(600) },
      { person: 'rohan', amount: INR(600) },
      { person: 'asha', amount: INR(600) },
    ],
  })
  await purchase('2026-12-07', 'Coorg cab & tolls', 3940, 'main', 'travel', {
    project: 'coorg',
    funding: [
      { account: 'cash', amount: INR(1160) },
      { account: 'main', amount: INR(2780) },
    ],
    shares: [
      { person: 'asha', amount: INR(980) },
      { person: 'mira', amount: INR(980) },
      { person: 'rohan', amount: INR(980) },
    ],
  })
  await purchase('2026-12-09', 'Fresh Market', 1587, 'main', 'groceries')
  await purchase('2026-12-10', 'JS Park Café', 415, 'wallet', 'food')
  await purchase('2026-12-11', 'Studio display', 33614.16, 'neo', 'shopping', {
    project: 'studio',
    id: 'display',
    shares: [
      { person: 'mira', amount: INR(9000) },
      { person: 'rohan', amount: INR(8000) },
    ],
  })
  await purchase('2026-12-12', 'Utility payment', 1640, 'main', 'home')
  await income('2026-12-13', 'Freelance invoice', 7250, 'savings')
  await purchase('2026-12-13', 'Display stand', 2499, 'card', 'shopping', { project: 'studio', id: 'stand' })
  await command({
    ...meta('2026-12-14', 'Refund · Display stand'),
    type: 'refund',
    purchase: 'stand',
    account: 'card',
    amount: INR(1499),
  })
  await purchase('2026-12-14', 'Metro card top-up', 600, 'main', 'transport')
  await command({
    ...meta('2026-12-15', 'Mira’s homestay share'),
    type: 'settle-in',
    person: 'mira',
    account: 'main',
    purchase: 'homestay',
    amount: INR(2500),
  })
  await command({
    ...meta('2026-12-15', 'Credit card cashback'),
    type: 'cashback',
    account: 'card',
    purchase: 'homestay',
    amount: INR(425),
  })
  await purchase('2026-12-16', 'Bookshop', 890, 'wallet', 'shopping')
  await purchase('2026-12-17', 'Coffee with friends', 520, 'card', 'food')
  await purchase('2026-12-18', 'Weekly groceries', 2160, 'main', 'groceries')
  await purchase('2026-12-19', 'Metro & autos', 384, 'wallet', 'transport')
  await purchase('2026-12-20', 'Dinner at Tamarind', 1840, 'card', 'food')
  await purchase('2026-12-21', 'Anthropic', 1899, 'card', 'tools')
  await purchase('2026-12-22', 'Farmers’ market', 1245, 'main', 'groceries')
  await command({
    ...meta('2026-12-22', 'ATM cash withdrawal'),
    type: 'transfer',
    from: 'main',
    to: 'cash',
    amount: INR(3000),
  })
  await command({
    ...meta('2026-12-15', 'Lent to Rohan'),
    type: 'lend',
    person: 'rohan',
    account: 'savings',
    amount: INR(1200),
  })
  await command({
    ...meta('2026-12-14', 'Borrowed from Asha'),
    type: 'borrow',
    person: 'asha',
    account: 'wallet',
    amount: INR(7000),
  })
  await command({
    ...meta('2026-12-12', 'December card statement'),
    type: 'statement',
    statement: {
      id: 'dec-hdfc',
      card: 'card',
      name: 'December statement',
      start: '2026-11-13',
      close: '2026-12-12',
      due: '2026-12-30',
      total: INR(23990.35),
      minimum: INR(1200),
      rounding: true,
    },
  })
  await command({
    ...meta('2026-12-16', 'Statement part payment'),
    type: 'card-payment',
    card: 'card',
    statement: 'dec-hdfc',
    funding: [{ account: 'main', amount: INR(10000) }],
  })
  await command({
    ...meta('2026-12-14', 'December earned points'),
    type: 'reward',
    card: 'card',
    points: 4270,
    kind: 'earn',
  })
  await command({
    ...meta('2026-12-16', 'Points redeemed'),
    type: 'reward',
    card: 'card',
    points: -625,
    kind: 'adjust',
  })
  const plan = (p: Plan) => command({ ...meta('2026-12-12', p.name), type: 'plan', plan: p })
  const displayQuote = estimateCardEmi(
    {
      offer: 'upfront',
      checkout: INR(35000),
      payInFull: INR(35000),
      down: 0,
      booked: 0,
      aprBps: 1400,
      booking: '2026-12-11',
      basis: '30-day',
      firstDays: 30,
      gstBps: 1800,
      feeExGst: INR(299),
      offset: 0,
    },
    6,
    '2026-12-19',
  )
  await plan({
    type: 'plan',
    id: 'display-emi',
    name: 'Studio display',
    debt: 'neo',
    purchase: 'display',
    project: 'studio',
    certainty: 'exact',
    noCost: true,
    subsidy: displayQuote.terms.offset,
    installments: displayQuote.installments,
    cardTerms: displayQuote.terms,
  })
  await command({ ...meta('2026-12-12', 'Studio display conversion'), type: 'emi-convert', plan: 'display-emi' })
  const firstBill = expectedRow(displayQuote.installments[0])
  await command({
    ...meta('2026-12-19', 'December card statement'),
    type: 'statement',
    statement: {
      id: 'dec-neo',
      card: 'neo',
      name: 'December statement',
      start: '2026-11-20',
      close: '2026-12-19',
      due: '2027-01-07',
      total: INR(1425) + billTotal(firstBill),
      minimum: INR(400),
      rounding: false,
    },
  })
  await command({
    ...meta('2026-12-19', 'Display installment · 01'),
    type: 'emi-bill',
    plan: 'display-emi',
    installment: displayQuote.installments[0].id,
    actual: { ...firstBill, day: '2026-12-19', statement: 'dec-neo' },
  })
  await command({
    ...meta('2026-12-20', 'Axis Neo statement payment'),
    type: 'card-payment',
    card: 'neo',
    statement: 'dec-neo',
    funding: [{ account: 'main', amount: INR(1425) + billTotal(firstBill) }],
  })
  await command({
    ...meta('2026-12-21', 'Rohan’s display share'),
    type: 'settle-in',
    person: 'rohan',
    account: 'main',
    purchase: 'display',
    amount: INR(8000),
  })
  await command({
    ...meta('2026-12-21', 'Mira’s display part payment'),
    type: 'settle-in',
    person: 'mira',
    account: 'main',
    purchase: 'display',
    amount: INR(3000),
  })
  await plan({
    type: 'plan',
    id: 'edu-emi',
    name: 'Education loan',
    debt: 'loan',
    certainty: 'estimated',
    noCost: false,
    subsidy: 0,
    installments: estimatedSchedule(12, '2026-12-07', INR(98260), INR(4800), 0),
  })
  const edu = await l.document<Plan>('edu-emi')
  await command({
    ...meta('2026-12-09', 'Education installment · 01'),
    type: 'emi-payment',
    plan: 'edu-emi',
    installment: edu!.installments[0].id,
    funding: [{ account: 'main', amount: installmentDue(edu!.installments[0]) }],
  })
  for (const [id, name, amount, day, category, cadence] of [
    ['claude', 'Claude Pro', 1899, '2027-01-21', 'tools', 'monthly'],
    ['chat', 'ChatGPT Plus', 1999, '2026-12-26', 'tools', 'monthly'],
    ['music', 'Apple Music', 119, '2026-12-27', 'other', 'monthly'],
    ['storage', 'Cloud storage', 1300, '2027-01-08', 'tools', 'yearly'],
  ] as const) {
    const s: Subscription = {
      type: 'subscription',
      id,
      name,
      amount: INR(amount),
      category,
      account: 'card',
      next: day,
      cadence,
      status: 'active',
      reminder: false,
    }
    await command({ ...meta('2026-12-01', name), type: 'save', record: s })
  }
  for (const [category, amount] of [
    ['food', 8500],
    ['groceries', 10000],
    ['transport', 5600],
    ['shopping', 37500],
    ['travel', 15000],
  ] as const) {
    await command({
      ...meta('2026-12-01', 'Monthly budget'),
      type: 'save',
      record: {
        type: 'budget',
        id: 'budget:' + DEMO_MONTH + ':' + category,
        month: DEMO_MONTH,
        category,
        amount: INR(amount),
      },
    })
  }
  await command({
    ...meta('2026-12-08', 'Emergency reserve'),
    type: 'save',
    record: {
      type: 'reserve',
      id: 'reserve',
      name: 'Emergency reserve',
      account: 'savings',
      amount: INR(60000),
      goal: INR(120000),
    },
  })
  await command({
    ...meta('2026-12-01', 'Filter coffee'),
    type: 'save',
    record: {
      type: 'template',
      id: 'coffee-template',
      name: 'Filter coffee',
      account: 'wallet',
      category: 'food',
      amount: INR(120),
    },
  })
  await command({
    ...meta('2026-12-01', 'SBI FD details'),
    type: 'save',
    record: {
      type: 'holding',
      id: 'fd-note',
      name: 'SBI two-year deposit',
      account: 'fd',
      invested: INR(375000),
      next: '2027-08-15',
      expected: INR(430500),
      cadence: 'once',
      note: 'Maturity amount copied from the deposit advice.',
    },
  })
  await command({
    ...meta('2026-12-01', 'Insurance renewal'),
    type: 'save',
    record: {
      type: 'holding',
      id: 'insurance-note',
      name: 'Annual life premium',
      account: 'policy',
      invested: 0,
      next: '2027-03-02',
      expected: INR(8500),
      cadence: 'yearly',
      note: 'Term cover only; no current cash value.',
    },
  })
  return l
}
