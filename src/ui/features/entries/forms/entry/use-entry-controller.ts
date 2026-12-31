import { useState } from 'react'
import type { FormEvent } from 'react'
import { safeValue } from '../../../../../domain/cards/rewards'
import { useSave } from '../../../../shared/forms/save'
import { submittedForm } from '../../../../shared/forms/form-data'
import type { EntryMode, EntryRequest } from '../../../../shared/core/types'
import { typedMoney } from '../../fields/entry-amount'
import { entryDefaults, everydayKind, namedByNote, oneNoteEntry } from '../../commands/entry-defaults'
import type { FormProps } from '../form-shell'
import { useFormBase } from '../use-form-base'
import { isBalanceMode } from './balance-account'
import { useBalanceTargets } from './use-balance-targets'
import { useChoiceByMode } from './use-choice-by-mode'
import { useEntryDraft } from './use-entry-draft'
import { useEntrySources } from './use-entry-sources'
import { recordEntry } from './record-entry'

export const entryModeLabels: Record<EntryMode, string> = {
  purchase: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  refund: 'Refund',
  cashback: 'Cashback',
  'card-payment': 'Card payment',
  adjustment: 'Balance adjustment',
  lend: 'Lend money',
  borrow: 'Borrow money',
  'settle-in': 'Receive reimbursement',
  'settle-out': 'Repay someone',
  'loan-draw': 'Loan draw',
  valuation: 'Valuation change',
  reversal: 'Reverse posting',
  amend: 'Edit entry details',
}
export function useEntryController({
  p,
  req,
  after,
  beginSave,
}: Pick<FormProps<EntryRequest>, 'p' | 'req' | 'after' | 'beginSave'>) {
  const { busy, problem, save } = useSave(beginSave)
  const { data } = p
  const [mode, setMode] = useState<EntryMode>(req.entryKind ?? 'purchase')
  const sources = useEntrySources(req, p, mode)
  const editor = useEntryDraft(req.kind, mode, setMode)
  const { originalEntry, claim, refundReady, manualRefund } = sources
  const { typedAmount, paymentTotal } = editor
  const defaults = entryDefaults(req, data)
  const { sub, template, dup, samePoints, settlement, amountDefault } = defaults
  // A changed or copied entry goes on being named by its note, or by its own type.
  const source = mode === 'amend' ? originalEntry : dup
  const typeName = entryModeLabels[(source && everydayKind(source.kind)) ?? mode]
  const automaticLabel = source ? namedByNote(source, typeName) : oneNoteEntry(req, mode)
  const adjusted = dup?.legs.find((leg) => !leg.account.startsWith('@'))
  const balance = useBalanceTargets(data, mode, req.account ?? adjusted?.account ?? '', (account) => {
    // A valuation typed by the user stays, whatever its figure. Only the earlier holding's own value gives way.
    if (typedAmount === undefined) editor.resetAmount(dup ? undefined : account?.balance)
  })
  const sourceBlocked = sources.sourceBlocked || (isBalanceMode(mode) && !balance.balanceAccount)
  const [selectedCard, selectCard] = useState(req.account ?? '')
  const [paymentBill, setPaymentBill] = useState(req.statement ?? '')
  const setCard = (card: string) => {
    if (card !== selectedCard) setPaymentBill('')
    selectCard(card)
  }
  const [receiptName, setReceiptName] = useState('')
  const entryDefault =
    mode === 'valuation'
      ? dup
        ? undefined
        : balance.balanceAccount?.balance
      : mode === 'adjustment' && dup
        ? dup.legs.find((l) => !l.account.startsWith('@'))?.delta
        : amountDefault
  const [rewardCard, setRewardCard] = useState(samePoints?.card ?? ''),
    [rewardPoints, setRewardPoints] = useState(samePoints ? String(samePoints.points) : ''),
    [cashbackAccount, setCashbackAccount] = useChoiceByMode(mode, req.account ?? '')
  const checkoutProgram = data.rewardPrograms.find((x) => x.card === rewardCard),
    discount = safeValue(checkoutProgram?.checkout, rewardPoints)
  const useReward = mode === 'purchase' && !!rewardCard
  const visibleAmount =
    mode === 'card-payment' ? paymentTotal : typedAmount === undefined ? entryDefault : typedMoney(typedAmount)
  const fundedAmount =
    useReward && visibleAmount !== undefined && discount !== undefined ? visibleAmount - discount : visibleAmount
  const [entryDay, setEntryDay] = useState<string>()
  const title =
    req.action === 'correct'
      ? 'Correct posting'
      : req.action === 'duplicate'
        ? 'Duplicate posting'
        : req.holding
          ? 'Record insurance premium'
          : req.subscription
            ? 'Record renewal'
            : req.entryKind && (mode === 'amend' || mode === 'reversal')
              ? entryModeLabels[mode]
              : 'New entry'
  // The date fields keep the day the form opened on, so everything worked out from it must too.
  const [openingDate] = useState(settlement || p.demo || p.month >= p.day.slice(0, 7) ? p.day : p.month + '-01')
  const formDate =
    req.action === 'correct' && dup ? dup.day : mode === 'reversal' && originalEntry ? originalEntry.day : openingDate

  const base = useFormBase(p, sub?.name ?? template?.name ?? typeName)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sourceBlocked) return
    const f = submittedForm(event.currentTarget)
    await save(
      () =>
        recordEntry(f, {
          ledger: p.ledger,
          req,
          balanceAccount: balance.balanceAccount,
          purchaseLink: sources.purchaseLink,
          settlement: defaults.settlement,
          base: { ...base, day: formDate },
          options: {
            ...defaults,
            mode,
            automaticLabel,
            correct: req.action === 'correct',
            obligation: req.obligation,
            purchase: req.purchase,
            accounts: data.accounts,
            statements: data.statements,
            claim,
            refundReady,
            manualRefund,
            useReward,
            discount,
            rewardCard,
            rewardPoints,
          },
        }),
      () => after(mode === 'amend' ? 'Entry details saved' : 'Entry recorded'),
    )
  }

  const adjusting = mode === 'adjustment' ? balance.balanceAccount : undefined
  const showsSaveAmount =
    fundedAmount !== undefined &&
    (mode === 'valuation' ||
      (mode === 'adjustment' ? fundedAmount !== 0 : fundedAmount > 0) ||
      (useReward && fundedAmount === 0 && !!visibleAmount))
  return {
    ...sources,
    ...editor,
    ...balance,
    sourceBlocked,
    defaults,
    automaticLabel,
    mode,
    busy,
    problem,
    title,
    formDate,
    entryDay,
    setEntryDay,
    submit,
    selectedCard,
    setCard,
    paymentBill,
    setPaymentBill,
    receiptName,
    setReceiptName,
    entryDefault,
    rewardCard,
    setRewardCard,
    rewardPoints,
    setRewardPoints,
    cashbackAccount,
    setCashbackAccount,
    checkoutProgram,
    discount,
    useReward,
    visibleAmount,
    fundedAmount,
    adjusted,
    adjusting,
    saveAmount: showsSaveAmount ? fundedAmount : undefined,
  }
}
