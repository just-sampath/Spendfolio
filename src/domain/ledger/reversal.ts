import { reviewId } from '../statements/statement-reconciliation'
import type { StatementReconciliation } from '../statements/statement-reconciliation'
import type { CashbackExpectation, Claim, Plan, Reversed, Obligation, ScheduleRevision } from '../core/model'
import { canonical, key, must, sum, principalLeft } from '../core/math'
import { hasCashbackExpectation } from '../cards/rewards'
import { cardDelta, paidCard } from '../statements/statements'
import { sourceLineage } from '../statements/statement-attribution'
import { isStandalone, undoable, statementEmiUndoKinds } from './kinds'
import { rewindRenewal } from './renewals'
import type { CommandOf, Write, Planned } from './write'
import { clone, add } from './write'
import { addObligation, refreshShare } from './debts'
import { rewardEntry } from './reward-points'
import { cardBills, releaseFromBills } from './bill-links'

export async function planReversal(write: Write, command: CommandOf<'reversal'>): Planned {
  const original = await write.reader.entry(key(command.entry))
  const owned = command.statementUndo
    ? await write.reading<StatementReconciliation>(reviewId(command.statementUndo))
    : undefined
  must(
    original &&
      (undoable.has(original.kind) || (command.statementUndo && statementEmiUndoKinds.includes(original.kind))),
    'Record a linked issuer or repayment correction instead of reversing this dependent posting.',
  )
  if (command.statementUndo) {
    must(owned?.type === 'statement-reconciliation', 'This statement undo has no originating review.')
    const ids = [
      ...owned.origins.map((x) => x.entry),
      ...('relatedEntries' in owned && Array.isArray(owned.relatedEntries) ? owned.relatedEntries : []),
      ...('ownedEntries' in owned && Array.isArray(owned.ownedEntries) ? owned.ownedEntries : []),
    ]
    let owns = ids.includes(original.id)
    for (const id of ids) if (!owns) owns = (await sourceLineage(write.reader, id)) === original.id
    must(owns, 'This statement undo does not own the selected posting.')
  } else must(!command.keepQuote, 'A quote can be restored only while undoing a statement import.')
  const marker = 'reversed:' + command.entry
  must(!(await write.reading<Reversed>(marker)), 'This entry has already been reversed.')
  must(command.day >= original.day, 'The reversal cannot precede the original.')
  // On its own date, the entry is taken back as if it had never been made.
  const undo = command.day === original.day
  must(undo || isStandalone(original.kind), 'This entry can only be taken back on its own date. Delete it instead.')
  const e = write.record('reversal', original.amount, original.own)
  e.linked = original.id
  e.reversalKind = original.kind
  if (command.how === 'deleted') e.hidden = true
  if (command.statementUndo) must(undo, 'A statement reversal must be dated to the original journal posting.')
  if (original.kind === 'emi-tax' && original.linked) {
    const plan = await write.requireDoc<Plan>(original.linked, 'plan'),
      actual = plan.installments.find((i) => i.id === original.installment)?.actual
    must(actual?.laterTax?.entry === original.id, 'A later installment change depends on this tax.')
    delete actual.laterTax
    write.put(plan)
  }
  if (original.kind === 'emi-bill') {
    const plan = await write.requireDoc<Plan>(original.linked!, 'plan')
    const audit = await write.requireDoc<ScheduleRevision>('issuer-schedule:' + original.id, 'schedule-revision')
    const current = plan.installments.find((i) => i.id === original.installment)?.actual
    const amounts = (rows: Plan['installments']) =>
      rows.map((i) => ({ ...i, actual: i.actual ? { ...i.actual, statement: undefined } : undefined }))
    must(
      !plan.closed &&
        audit.plan === plan.id &&
        current &&
        !current.laterTax &&
        audit.after &&
        canonical(amounts(audit.after)) === canonical(amounts(plan.installments)) &&
        Boolean(audit.afterStaleQuote) === Boolean(plan.staleQuote) &&
        audit.afterIssuerLoan === plan.issuerLoan,
      'A later installment, fee, tax or schedule update depends on this installment. Undo that effect first.',
    )
    const now = new Map(plan.installments.map((i) => [i.id, i.actual?.statement]))
    plan.installments = clone(audit.previous)
    for (const i of plan.installments) if (i.actual) i.actual.statement = now.get(i.id)
    if (audit.previousStaleQuote) plan.staleQuote = true
    else delete plan.staleQuote
    if (audit.previousIssuerLoan) plan.issuerLoan = audit.previousIssuerLoan
    else delete plan.issuerLoan
    write.put(plan)
  }
  if (original.kind === 'emi-adopt' || original.kind === 'emi-convert') {
    const plan = await write.requireDoc<Plan>(original.linked!, 'plan')
    must(
      !plan.closed &&
        !plan.cancelled &&
        !plan.offsetNet &&
        !plan.offsetPosted &&
        plan.installments.every((i) => !i.actual && !i.paidPrincipal && !i.paidInterest && !i.paidFee) &&
        Boolean(plan.adopted) === (original.kind === 'emi-adopt') &&
        plan.emiAccount &&
        plan.converted === original.day,
      'A later payment or change depends on this EMI. Undo that effect first.',
    )
    const unbilled = await write.account(plan.emiAccount, ['loan'])
    must(unbilled.balance === -original.amount, 'The issuer opening balance has later movements.')
    if (command.keepQuote)
      must(original.kind === 'emi-convert' && plan.purchase, 'Only an existing conversion quote can be restored.')
    else {
      if (plan.purchase) {
        const claim = await write.requireDoc<Claim>(plan.purchase, 'claim')
        claim.plans = claim.plans.filter((id) => id !== plan.id)
        write.put(claim)
      }
      plan.cancelled = command.day
    }
    // Closed books keep the zeroed backing account for audit, and a restored
    // pre-existing quote may reuse precisely that account on conversion.
    delete plan.emiAccount
    delete plan.converted
    delete plan.adopted
    write.put(plan)
  }
  if (original.kind === 'purchase') {
    const q = await write.requireDoc<Claim>(original.id, 'claim')
    must(
      !q.reversed && !q.refunded && !q.cashback && !q.plans.length && q.shares.every((s) => !s.settled),
      'Other entries depend on this purchase. Delete its refund, cashback or reimbursement, or cancel its EMI quote, then try again.',
    )
    const expectation = await write.reading<CashbackExpectation>('cashback-expectation:' + q.id)
    must(
      !hasCashbackExpectation(expectation),
      'Clear the purchase’s cashback expectation before reversing its posting.',
    )
    q.reversed = true
    write.put(q)
    for (const s of q.shares) await refreshShare(write, q, s)
    if (original.linked) {
      must(undo, 'Take back a renewal or premium on its own date.')
      await rewindRenewal(write, original, e)
    }
  }
  if (original.kind === 'refund') {
    const q = await write.requireDoc<Claim>(original.linked!, 'claim')
    q.refunded = sum([q.refunded, -original.amount])
    q.ownRefunded = sum([q.ownRefunded, -original.own])
    for (const part of original.shares ?? []) {
      const share = q.shares.find((s) => s.person === part.person)
      must(share, 'This refund share is unavailable.')
      share.refunded = sum([share.refunded, -part.amount])
    }
    write.put(q)
    for (const share of q.shares) await refreshShare(write, q, share)
    e.refund = -original.refund
  }
  if (original.kind === 'cashback') {
    if (original.linked) {
      const q = await write.requireDoc<Claim>(original.linked, 'claim')
      q.cashback = sum([q.cashback, -original.amount])
      must(q.cashback >= 0, 'Take back the later cashback clawback first.')
      write.put(q)
    }
    e.cashback = -original.cashback
  }
  if (original.kind === 'lend' || original.kind === 'borrow') {
    const o = await write.requireDoc<Obligation>('obligation:' + original.id, 'obligation')
    must(o.original === o.remaining, 'Part of this was already repaid. Delete that repayment first.')
    await addObligation(write, { ...o, remaining: 0 })
    e.person = original.person
  }
  if (['settle-in', 'settle-out', 'card-payment'].includes(original.kind)) {
    must(
      original.allocations?.length || (!original.shares?.length && original.kind === 'card-payment'),
      'This older entry has no record of which debts it settled, so it cannot be taken back.',
    )
    for (const a of original.allocations ?? []) {
      const o = await write.requireDoc<Obligation>(a.obligation, 'obligation')
      if (o.purchase) {
        const q = await write.requireDoc<Claim>(o.purchase, 'claim'),
          share = q.shares.find((s) => s.person === o.person)
        must(share && !q.reversed, 'This purchase share is unavailable.')
        share.settled = sum([share.settled, -a.amount])
        must(
          share.settled >= 0 && share.settled <= share.amount,
          'A later repayment depends on this one. Delete that repayment first.',
        )
        write.put(q)
      }
      await addObligation(write, { ...o, remaining: sum([o.remaining, a.amount]) })
    }
    if (original.allocations?.length)
      e.allocations = original.allocations.map((a) => ({ obligation: a.obligation, amount: -a.amount }))
    if (original.projectSettlements?.length)
      e.projectSettlements = original.projectSettlements.map((x) => ({ project: x.project, amount: -x.amount }))
    if (original.person) e.person = original.person
  }
  if (original.kind === 'card-payment') e.cardPaymentTo = paidCard(original)
  if (original.kind === 'loan-draw') {
    const loan = original.legs.find((l) => l.delta < 0)!.account,
      debt = await write.account(loan, ['loan'])
    const planned = sum(
      (await write.related<Plan>('plan', 'debt', loan)).filter((p) => !p.cardTerms).map(principalLeft),
    )
    must(
      planned <= Math.max(0, -debt.balance - original.amount),
      'A repayment plan covers this loan money. Cancel that plan first.',
    )
  }
  for (const leg of original.legs) {
    if (leg.account.startsWith('@')) continue
    const a = await write.account(leg.account)
    if (a.kind === 'card' && !undo)
      must(
        !(await cardBills(write, a.id)).some((s) => s.close >= original.day),
        'This movement belongs to an issuer statement. Take it back on its own date instead, or record the actual linked credit.',
      )
    if (a.kind === 'person' && original.kind === 'adjustment') {
      const o = await write.requireDoc<Obligation>('adjustment:' + original.id, 'obligation')
      must(o.original === o.remaining, 'Settle or correct the linked person obligation first.')
      await addObligation(write, { ...o, remaining: 0 })
    }
  }
  if (undo) {
    await releaseFromBills(write, original)
    if (original.statementAllocations) e.statementAllocations = original.statementAllocations
    if (original.statementCredit) e.statementCredit = original.statementCredit
    if (original.nextCycle) {
      e.nextCycle = original.nextCycle
      for (const card of original.nextCycle) {
        const s = (await cardBills(write, card)).find((s) => s.start <= original.day && original.day <= s.close)
        if (s) {
          s.deferred = sum([s.deferred ?? 0, -cardDelta(original, card)]) || undefined
          write.put(s)
        }
      }
    }
  }
  if (original.rewardUse && (original.kind === 'purchase' || original.kind === 'reward-credit')) {
    await write.account(original.rewardUse.card, ['card'])
    e.rewardUse = original.rewardUse
    await rewardEntry(write, original.rewardUse, 'return', e)
  }
  e.category = original.category
  e.project = original.project
  e.shares = original.shares
  if (original.issuerDay && undo) e.issuerDay = original.issuerDay
  for (const l of original.legs) add(e, l.account, -l.delta)
  e.income = -original.income
  e.spend = -original.spend
  write.touched.set(original.id, {
    ...original,
    voided: { by: command.id, how: command.how ?? 'reversed' },
    ...(command.how === 'deleted' ? { hidden: true as const } : {}),
  })
  write.put({ type: 'reversed', id: marker, by: command.id })
}
