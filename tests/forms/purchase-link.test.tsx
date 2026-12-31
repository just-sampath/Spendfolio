import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Children, isValidElement } from 'react'
import type { ReactNode, ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { demoBook, DEMO_DATE, DEMO_MONTH } from '../../src/data/demo/demo'
import { loadWorkspace } from '../../src/ui/shell/workspace/load-workspace'
import { entryField } from '../../src/ui/features/entries/field-contract'
import { LinkedPurchase } from '../../src/ui/features/entries/fields/fields'
import type { EntryLink } from '../../src/ui/features/entries/fields/entry-link'
import {
  entryLinkId,
  recentEntryLink,
  requirePurchaseSelection,
  requireCashbackSelection,
} from '../../src/ui/features/entries/fields/entry-link'
import { readLinkedPurchase } from '../../src/ui/features/entries/commands/read'
import { planCommand } from '../../src/ui/features/entries/commands/repayments'
import { CashbackCreditFields } from '../../src/ui/features/entries/forms/cards/link-cashback-form'
import { linkCashbackCommand } from '../../src/ui/features/entries/commands/rewards'
import { entryCommand } from '../../src/ui/features/entries/commands/entry'
import { entryDefaults, oneNoteEntry } from '../../src/ui/features/entries/commands/entry-defaults'
import type { Claim } from '../../src/domain/core/model'
import { drawnNames, renderedForm, submittedControls } from '../support/rendered-form'
import { entryAfter, screen } from '../support/entry-steps'
import type { EntryState } from '../support/entry-steps'
import { find, openEditor } from '../support/open-form'
import { EntryModeFields } from '../../src/ui/features/entries/forms/entry/mode-fields'
import type { EntryRequest } from '../../src/ui/shared/core/types'

function control(
  tree: ReactNode,
  name: string,
):
  | ReactElement<{
      name?: string
      onPick?: (value: string) => void
      onChange?: (event: { target: { value: string } }) => void
      children?: ReactNode
    }>
  | undefined {
  for (const node of Children.toArray(tree)) {
    if (!isValidElement(node)) continue
    const current = node as ReturnType<typeof control>
    if (current?.props.name === name) return current
    const found = control(current?.props.children, name)
    if (found) return found
  }
}
const common = {
  [entryField.day]: DEMO_DATE,
  [entryField.time]: '11:43',
  [entryField.title]: 'Synthetic correction',
  [entryField.note]: '',
  [entryField.merchant]: '',
  [entryField.tags]: '',
}
test('choosing recent purchase B after entering older purchase A applies the ₹25 refund only to B', async () => {
  const ledger = await demoBook()
  const ids = ['old-purchase-a', 'recent-purchase-b']
  for (const id of ids)
    await ledger.command({
      id,
      day: '2026-12-20',
      label: id,
      type: 'purchase',
      funding: [{ account: 'card', amount: 10000 }],
      category: 'food',
      shares: [],
    })
  const data = await loadWorkspace(ledger, DEMO_MONTH)
  const entries = await Promise.all(ids.map(async (id) => (await ledger.entry(id))!))
  const [a, b] = entries
  let selection: EntryLink = { kind: 'none' }
  const field = (fixed?: string) =>
    LinkedPurchase({
      purchase: fixed,
      selection,
      selectPurchase: (next) => {
        selection = next
      },
      recent: [b],
      mandatory: true,
    })
  control(field(), entryField.purchaseId)!.props.onChange!({ target: { value: a.id } })
  control(field(), entryField.purchase)!.props.onPick!(b.id)
  const draw = () => renderedForm(renderToStaticMarkup(<form>{field()}</form>))
  const req = { kind: 'entry', entryKind: 'refund', account: 'card' } as const
  async function submitRefund(operation: string, amount: string) {
    const linked = draw()
    const typed = {
      ...common,
      [entryField.account]: 'card',
      [entryField.amount]: amount,
      [entryField.refundCategory]: '',
    }
    for (const [key, value] of Object.entries(typed)) linked.data.set(key, value)
    const rest = [...Object.keys(typed), entryField.receipt]
    const f = { data: linked.data, drawn: drawnNames(rest, linked.drawn) }
    const active = entryLinkId(selection)
    requirePurchaseSelection(f, selection)
    const claim = await ledger.document<Claim>(active!)
    const { command, attachment } = await entryCommand(
      f,
      {
        operation,
        record: operation + ':record',
        label: 'Refund',
        day: DEMO_DATE,
      },
      {
        ...entryDefaults(req, data),
        mode: req.entryKind,
        automaticLabel: oneNoteEntry(req, req.entryKind),
        correct: false,
        accounts: data.accounts,
        statements: data.statements,
        claim,
        refundReady: true,
        manualRefund: false,
        useReward: false,
        rewardCard: '',
        rewardPoints: '',
      },
    )
    assert.equal(command.type, 'refund')
    assert.equal(command.purchase, active)
    await ledger.command(command, attachment)
  }
  assert.equal(draw().data.get(entryField.purchase), b.id)
  assert.equal(draw().data.get(entryField.purchaseId), '')
  assert.equal(entryLinkId(selection), b.id)
  await submitRefund('synthetic-refund-b', '25.00')
  assert.equal((await ledger.document<Claim>(a.id))!.refunded, 0, 'A must remain untouched after choosing B.')
  assert.equal((await ledger.document<Claim>(b.id))!.refunded, 2500, 'B receives all ₹25.00.')

  // An explicitly fixed request has no competing editable controls; it keeps A.
  const fixed = renderedForm(renderToStaticMarkup(<form>{field(a.id)}</form>))
  assert.equal(fixed.drawn.has(entryField.purchase), false)
  assert.equal(fixed.drawn.has(entryField.purchaseId), false)
  requirePurchaseSelection(fixed, selection, a.id)
  fixed.data.set(entryField.purchase, b.id)
  assert.throws(() => requirePurchaseSelection(fixed, selection, a.id), /references conflict/)

  // In the opposite direction, typing A clears B and can intentionally refund A.
  control(field(), entryField.purchaseId)!.props.onChange!({ target: { value: ' ' + a.id + ' ' } })
  assert.equal(draw().data.get(entryField.purchase), '')
  assert.equal(draw().data.get(entryField.purchaseId), ' ' + a.id + ' ')
  assert.equal(entryLinkId(selection), a.id)
  await submitRefund('synthetic-refund-a', '10.25')
  assert.equal((await ledger.document<Claim>(a.id))!.refunded, 1025)
  assert.equal((await ledger.document<Claim>(b.id))!.refunded, 2500)
  control(field(), entryField.purchase)!.props.onPick!('')
  assert.equal(readLinkedPurchase(draw()), undefined)
  requirePurchaseSelection(draw(), selection)
})

test('each entry type keeps its own linked purchase and credit account, and shows a reference it will use', async () => {
  const ledger = await demoBook()
  const p = screen(ledger, await loadWorkspace(ledger, DEMO_MONTH), await ledger.adapter.revision())
  const b = p.data.recent.find((entry) => entry.kind === 'purchase')!
  const drawn = (req: EntryRequest, ...steps: Parameters<typeof entryAfter>[2]) => {
    const { state, html } = entryAfter(p, req, steps, (state) => <EntryModeFields data={p.data} req={req} state={state} />)
    const form = renderedForm(html)
    requirePurchaseSelection(form, state.purchaseLink, req.purchase)
    return { form, linked: readLinkedPurchase(form, req.purchase), open: html.match(/<details[^>]* open=""/g)?.length ?? 0 }
  }
  const start = { kind: 'entry', entryKind: 'refund', account: 'main' } as const
  const chosen = [
    (state) => state.setEntryLink({ kind: 'reference', text: 'older-a' }),
    (state) => state.setCashbackAccount('card'),
    (state) => state.selectMode('cashback'),
  ] satisfies Parameters<typeof entryAfter>[2]

  const cashback = drawn(start, ...chosen)
  assert.equal(cashback.linked, undefined, 'A refund’s purchase must not reach a cashback.')
  assert.equal(cashback.form.data.get(entryField.account), 'main', 'A refund’s account must not reach a cashback.')
  assert.equal(cashback.open, 0)
  for (const mode of ['card-payment', 'settle-in', 'settle-out'] as const)
    assert.equal(drawn(start, ...chosen, (state) => state.selectMode(mode)).linked, undefined, mode)

  const back = drawn(
    start,
    ...chosen,
    (state) => state.setEntryLink({ kind: 'recent', entry: b }),
    (state) => state.setCashbackAccount('cash'),
    (state) => state.selectMode('refund'),
  )
  assert.equal(back.linked, 'older-a')
  assert.equal(back.form.data.get(entryField.account), 'card')
  assert.equal(back.open, 1, 'A reference that will be used is never folded away.')
  const again = drawn(
    start,
    ...chosen,
    (state) => state.setEntryLink({ kind: 'recent', entry: b }),
    (state) => state.setCashbackAccount('cash'),
    (state) => state.selectMode('refund'),
    (state) => state.selectMode('cashback'),
  )
  assert.deepEqual([again.linked, again.form.data.get(entryField.account)], [b.id, 'cash'])

  // A card payment folds its link away, so it opens for either kind of link.
  const payment = { kind: 'entry', entryKind: 'card-payment', account: 'card' } as const
  const roundTrip = (link: EntryLink) =>
    drawn(
      payment,
      (state) => state.setEntryLink(link),
      (state) => state.selectMode('income'),
      (state) => state.selectMode('card-payment'),
    )
  assert.deepEqual(roundTrip({ kind: 'none' }).open, 0)
  const recent = roundTrip({ kind: 'recent', entry: b })
  assert.deepEqual([recent.linked, recent.open], [b.id, 1])
  const older = roundTrip({ kind: 'reference', text: 'older-a' })
  assert.deepEqual([older.linked, older.open], ['older-a', 2])
  const fixed = drawn({ ...payment, purchase: b.id })
  assert.deepEqual([fixed.linked, fixed.open], [b.id, 1])
})

test('conflicting original-purchase references reject in every linked entry mapper and the EMI plan reader', async () => {
  const ledger = await demoBook()
  const data = await loadWorkspace(ledger, DEMO_MONTH)
  const revision = await ledger.adapter.revision()
  const conflicting = submittedControls([
    ...Object.entries({ ...common, [entryField.purchase]: 'recent-b', [entryField.purchaseId]: 'old-a' }),
    [entryField.receipt, null],
  ])
  const base = { operation: 'ambiguous-link', record: 'ambiguous-record', label: 'Test link', day: DEMO_DATE }
  for (const mode of ['refund', 'cashback', 'card-payment', 'settle-in', 'settle-out'] as const) {
    const req = { kind: 'entry', entryKind: mode, account: 'card' } as const
    await assert.rejects(
      entryCommand(conflicting, base, {
        ...entryDefaults(req, data),
        mode,
        automaticLabel: false,
        correct: false,
        accounts: data.accounts,
        statements: data.statements,
        refundReady: false,
        manualRefund: false,
        useReward: false,
        rewardCard: '',
        rewardPoints: '',
      }),
      /references conflict/,
    )
  }
  assert.throws(() => planCommand(conflicting, base, false, 'exact'), /references conflict/)
  assert.equal(await ledger.adapter.revision(), revision)
})

test('empty and equivalent references remain valid; a fixed or selected purchase cannot be silently redirected', () => {
  const data = submittedControls([
    [entryField.purchase, null],
    [entryField.purchaseId, null],
  ])
  assert.equal(readLinkedPurchase(data), undefined)
  assert.equal(readLinkedPurchase(data, 'fixed-a'), 'fixed-a')
  data.data.set(entryField.purchase, '')
  data.data.set(entryField.purchaseId, '  same-a  ')
  assert.equal(readLinkedPurchase(data), 'same-a')
  data.data.set(entryField.purchase, 'same-a')
  assert.equal(readLinkedPurchase(data), 'same-a')
  assert.equal(readLinkedPurchase(data, 'same-a'), 'same-a')
  assert.throws(() => readLinkedPurchase(data, 'different-b'), /references conflict/)
  assert.throws(
    () => requirePurchaseSelection(data, { kind: 'reference', text: 'different-b' }),
    /selected original purchase/,
  )
})

test('choosing a recent ₹7 credit instead of a hidden older ₹3 credit links the intended cashback', async () => {
  const ledger = await demoBook()
  await ledger.command({
    id: 'cashback-target',
    day: '2026-12-20',
    label: 'Synthetic purchase',
    type: 'purchase',
    funding: [{ account: 'card', amount: 10000 }],
    category: 'food',
    shares: [],
  })
  for (const [id, amount] of [
    ['old-credit-a', 300],
    ['recent-credit-b', 700],
  ] as const) {
    await ledger.command({ id, day: '2026-12-21', label: id, type: 'cashback', account: 'card', amount })
  }
  const credit = (await ledger.entry('recent-credit-b'))!
  let selection: EntryLink = { kind: 'none' }
  const fields = () =>
    CashbackCreditFields({
      recent: [credit],
      selection,
      selectCredit: (next) => {
        selection = next
      },
    })
  control(fields(), entryField.creditReference)!.props.onChange!({ target: { value: 'old-credit-a' } })
  control(fields(), entryField.credit)!.props.onChange!({ target: { value: 'recent-credit-b' } })
  const draw = () => renderedForm(renderToStaticMarkup(<form>{fields()}</form>))
  const data = draw()
  assert.equal(data.data.get(entryField.credit), 'recent-credit-b')
  assert.equal(data.data.get(entryField.creditReference), '')
  requireCashbackSelection(data, selection)
  const base = { operation: 'link-credit', record: 'link-credit-record', label: 'Link credit', day: DEMO_DATE }
  const command = linkCashbackCommand(data, base, 'cashback-target')
  assert.equal(command.type, 'link-cashback')
  assert.equal(command.credit, 'recent-credit-b')
  await ledger.command(command)
  assert.equal((await ledger.document<Claim>('cashback-target'))!.cashback, 700)

  data.data.set(entryField.creditReference, 'old-credit-a')
  assert.throws(() => linkCashbackCommand(data, base, 'cashback-target'), /references conflict/)
  control(fields(), entryField.creditReference)!.props.onChange!({ target: { value: 'old-credit-a' } })
  assert.equal(draw().data.get(entryField.credit), '')
  assert.equal(draw().data.get(entryField.creditReference), 'old-credit-a')
  requireCashbackSelection(draw(), selection)
})

test('a chosen purchase that is deleted while the form is open is shown as gone and is not saved', async () => {
  const ledger = await demoBook()
  for (const id of ['kept', 'deleted'])
    await ledger.command({
      id,
      day: '2026-11-20',
      label: id,
      type: 'purchase',
      funding: [{ account: 'card', amount: 10000 }],
      category: 'food',
      shares: [],
    })
  const chosen = async (id: string) => recentEntryLink(await ledger.entry(id))
  const links = { kept: await chosen('kept'), deleted: await chosen('deleted') }
  await ledger.command({ id: 'removal', day: DEMO_DATE, label: 'Delete', type: 'delete', entry: 'deleted' })
  const p = screen(ledger, await loadWorkspace(ledger, DEMO_MONTH), await ledger.adapter.revision())
  // Neither is among the recent entries, which say nothing about them.
  assert.ok(!p.data.recent.some(({ id }) => id in links))

  const pick = (link: EntryLink) => (tree: ReactNode) =>
    (find(tree, (props) => 'selectPurchase' in props).props.selectPurchase as (link: EntryLink) => void)(link)
  const pickInEntry = (link: EntryLink) => (tree: ReactNode) =>
    (find(tree, (props) => 'state' in props).props.state as EntryState).setEntryLink(link)
  const forms = [
    { req: { kind: 'plan' }, choose: pick },
    ...(['cashback', 'settle-in', 'card-payment'] as const).map((entryKind) => ({
      req: { kind: 'entry', entryKind, account: 'card' } as const,
      choose: pickInEntry,
    })),
  ] as const
  for (const { req, choose } of forms)
    for (const [id, link] of Object.entries(links)) {
      const { html } = await openEditor(p, req, [choose(link)])
      const gone = html.includes('Selected purchase is no longer available')
      assert.equal(gone, id === 'deleted', req.kind + ' ' + id)
      const form = renderedForm('<form>' + html + '</form>')
      if (gone) assert.throws(() => requirePurchaseSelection(form, link), /selected original purchase/)
      else requirePurchaseSelection(form, link)
    }
})
