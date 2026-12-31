import assert from 'node:assert/strict'
import { isValidElement } from 'react'
import type { ReactNode } from 'react'
import { newId, today } from '../../src/domain/math'
import type { Entry } from '../../src/domain/model'
import { statementImportId } from '../../src/domain/statement-import'
import type { StatementImport, StatementImportRow } from '../../src/domain/statement-import'
import type { ReviewAction, ReviewCycle, StatementReconciliation } from '../../src/domain/statement-reconciliation'
import { reviewId } from '../../src/domain/statement-reconciliation'
import type { ReviewView } from '../../src/domain/statement-reconciliation-work'
import type { StatementSessionCommand } from '../../src/domain/statement-session'
import { RowEditor } from '../../src/ui/features/statements/row-editor'
import { Components, DateTime, SplitFields, TermsFields } from '../../src/ui/features/statements/statement-issuer'
import { loadWorkspace } from '../../src/ui/shell/load-workspace'
import type { SubmittedForm } from '../../src/ui/shared/form-data'
import { Field } from '../../src/ui/shared/components/panels'
import { cardBook } from './book'
import type { Book } from './book'
import { screen } from './entry-steps'
import { elements, find, settled, submitForm } from './open-form'
import type { Component, Drawn, Props, Step } from './open-form'

export const november: ReviewCycle = { start: '2026-11-01', close: '2026-11-30', due: '2026-12-19' }
export const december: ReviewCycle = { start: '2026-12-01', close: '2026-12-20', due: '2026-12-30' }

export type Line = Omit<StatementImportRow, 'id' | 'page'>
const credits = ['payment', 'refund', 'cashback', 'other-credit']
export const line = (day: string, description: string, amount: number, more: Partial<Line> = {}): Line => ({
  ...{ day, description, amount, time: '10:52', kind: 'purchase', bucket: 'transactions' },
  direction: more.kind && credits.includes(more.kind) ? 'credit' : 'charge',
  ...more,
})

let sources = 0
/** A made-up statement whose printed totals agree with its rows. */
export function statement(
  rows: Line[],
  { issuer = 'hdfc', period = november, previousBalance = 0, printed = {} }: Partial<StatementData> = {},
): StatementImport {
  const sourceHash = (++sources).toString(16).padStart(64, '0')
  const total = (direction: string) =>
    rows.filter((row) => row.direction === direction).reduce((sum, row) => sum + row.amount, 0)
  const [totalDebits, totalCredits] = [total('charge'), total('credit')]
  return {
    ...{ type: 'statement-import', id: statementImportId(sourceHash), card: 'card', sourceHash },
    ...{ stagedOn: '2026-12-21', reviewed: { defaultTime: '00:30' } },
    data: {
      ...{ version: 1, issuer, currency: 'INR', pages: ['text'], period, issues: [] },
      rows: rows.map((row, index) => ({ ...row, page: 1, id: 'row:' + (index + 1) })),
      printed: {
        ...{ previousBalance, totalDebits, totalCredits, financeCharges: 0, minimumDue: 0 },
        totalDue: previousBalance + totalDebits - totalCredits,
        ...printed,
      },
    },
  }
}
type StatementData = Pick<StatementImport['data'], 'issuer' | 'period' | 'printed'> & { previousBalance: number }

export const entries = (book: Book) => [...book.adapter.records.get('entries')!.values()] as Entry[]
/** The entries that were stored while the work ran. */
export async function added(book: Book, work: () => Promise<unknown>) {
  const before = new Set(entries(book).map(({ id }) => id))
  await work()
  return entries(book).filter(({ id }) => !before.has(id))
}
/** A stored entry without its generated id. */
export const unnamed = ({ id: _, ...entry }: Entry) => entry

/** A card and bank account with the source staged, as the app has it when the review opens. */
export async function stagedBook(source: StatementImport, setup: (book: Book) => Promise<unknown> = async () => {}) {
  const book = await cardBook()
  await setup(book)
  await book.run({ type: 'statement-import', staged: source, day: source.stagedOn })
  return { book, review: await openReview(book, source) }
}

/** Holds one review and sends the commands that `useStatementReview` sends. */
export async function openReview(book: Book, source: StatementImport) {
  let saving: Promise<unknown> = Promise.resolve()
  const session = (action: StatementSessionCommand['action']) => {
    const command: StatementSessionCommand = {
      ...{ type: 'statement-session', id: newId(), day: today(), label: 'Credit card statement review' },
      ...{ importId: source.id, expectedRevision: review.view.revision, action },
    }
    review.sent.push(command)
    saving = book.ledger.command(command)
    // A refusal is reported by whoever waits for the save.
    saving.catch(() => {})
    return saving.then(() => true)
  }
  const review = {
    book,
    view: (await book.ledger.statementReview(source.id)) as ReviewView,
    sent: [] as StatementSessionCommand[],
    session,
    confirm: (action: ReviewAction) => session({ type: 'review', action }),
    async saved() {
      await saving
      review.view = await book.ledger.statementReview(source.id)
    },
    async stored() {
      return (await book.ledger.document<StatementReconciliation>(reviewId(source.id)))!
    },
  }
  return review
}
export type Review = Awaited<ReturnType<typeof openReview>>

/** Children without state of their own, opened so that their controls can be used. */
const opened = new Set<unknown>([Components, DateTime, SplitFields, TermsFields])
function* parts(tree: ReactNode): Generator<Drawn> {
  for (const element of elements(tree)) {
    yield element
    if (opened.has(element.type)) yield* parts((element.type as Component)(element.props))
  }
}
const words = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(words).join('')
  return isValidElement<Props>(node) ? words(node.props.children) : ''
}
function part(tree: ReactNode, what: string, matches: (element: Drawn) => boolean) {
  for (const element of parts(tree)) if (matches(element)) return element.props
  throw new Error('The form does not draw ' + what + '.')
}
/** The control under a field's caption. */
export const control = (tree: ReactNode, label: string) =>
  (part(tree, label, ({ type, props }) => type === Field && props.label === label).children as Drawn).props
export const named = (tree: ReactNode, key: string, value: string) =>
  part(tree, value, ({ props }) => props[key] === value)
/** The box of a tick or radio row, found by its words. */
export function box(tree: ReactNode, text: string) {
  const row = part(tree, text, ({ type, props }) => type === 'label' && words(props.children).includes(text))
  return part(row.children, text, ({ type }) => type === 'input')
}
export const button = (tree: ReactNode, text: string) =>
  part(tree, text, ({ type, props }) => type === 'button' && words(props.children).includes(text))

const call = (props: Props, name: string, argument?: unknown) => (props[name] as (value: unknown) => void)(argument)
export const change = (props: Props, value: string) => call(props, 'onChange', { target: { value } })
export const set =
  (label: string, value: string): Step =>
  (tree) =>
    change(control(tree, label), value)
export const tick =
  (text: string): Step =>
  (tree) => {
    const props = box(tree, text)
    call(props, 'onChange', { target: { checked: !props.checked } })
  }
export const click =
  (text: string): Step =>
  (tree) => {
    const props = button(tree, text)
    assert.ok(!props.disabled, text + ' is disabled')
    call(props, 'onClick')
  }

/** Skips a step until the read behind its control has ended. A press or a check of the saved
 * record then fails if the control never appeared. */
export const onceRead =
  (step: Step): Step =>
  (tree) => {
    try {
      step(tree)
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('The form does not draw'))) throw error
    }
  }

/** Presses a button and waits for the one command that it must send. */
export async function press(
  review: Review,
  tree: ReactNode,
  text: string,
  fields: SubmittedForm = { data: new FormData(), drawn: new Map() },
) {
  const props = button(tree, text)
  assert.ok(!props.disabled, text + ' is disabled')
  const before = review.sent.length
  if (props.onClick) call(props, 'onClick')
  else await submitForm(tree, fields)
  assert.equal(review.sent.length, before + 1, text + ' sends one command')
  await review.saved()
}

const plain = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .trim()
/** The captions of the drawn fields and tick rows, in order. */
export const captions = (html: string) =>
  [...html.matchAll(/<label class="(field|check)[^"]*"[^>]*>(.*?)<\/label>/g)].map(([, kind, inner]) =>
    plain(kind === 'field' ? /<span[^>]*>(.*?)<\/span>/.exec(inner)![1] : inner),
  )

export async function screenOf(book: Book) {
  return screen(book.ledger, await loadWorkspace(book.ledger, '2026-11'), await book.adapter.revision())
}
/** One row's editor with the props that the review screen passes to it. */
export async function rowEditor(review: Review, id: string, steps: Step[] = []) {
  const { view } = review
  const row = view.source.data.rows.find((candidate) => candidate.id === id)!
  const props: Parameters<typeof RowEditor>[0] = {
    ...{ p: await screenOf(review.book), view, row, disabled: false },
    state: view.report.rows.find((candidate) => candidate.row === id)!,
    match: { ...view.validation!.items.find((item) => item.row === id)!, row },
    ...{ save: review.confirm, act: review.session },
    stale: () => assert.fail('The review is not stale.'),
    manual: () => assert.fail('No manual entry is opened.'),
  }
  return settled(() => RowEditor(props), steps)
}
/** The props that a drawn parent passes to one of its child components. */
export const childProps = <P,>(tree: ReactNode, child: (props: P) => ReactNode) =>
  find(tree, (_, type) => type === child).props as unknown as P
