import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Account, Claim } from '../../../../domain/model'
import { must, rupees } from '../../../../domain/math'
import { safeValue } from '../../../../domain/rewards'
import { useRead } from '../../../shared/components/reading'
import { useSave } from '../../../shared/save'
import { submittedForm } from '../../../shared/form-data'
import type { EntryMode, EntryRequest, Workspace } from '../../../shared/types'
import { entryAmountError, typedMoney } from '../entry-amount'
import { entryField } from '../field-contract'
import type { EntryField } from '../field-contract'
import { keepDraft, rowDraft, amountSlot, fillDraft, savedCustomTitle } from '../form-draft'
import type { Draft } from '../form-draft'
import type { RowDraft } from '../form-fields'
import { entryCommand } from '../commands/entry'
import { entryDefaults, everydayKind, namedByNote, oneNoteEntry } from '../commands/entry-defaults'
import type { FormProps } from './form-shell'
import { useFormBase } from './use-form-base'
import { balanceAccountSelection, isBalanceMode, requireBalanceAccount } from './balance-account'
import type { BalanceMode } from './balance-account'
import type { EntryLink } from './entry-link'
import { entryLinkId, requirePurchaseSelection } from './entry-link'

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
/** Each entry type keeps its own choice, so changing the type never carries one over. */
function useChoiceByMode<T>(mode: EntryMode, initial: T) {
  const [choices, setChoices] = useState<Partial<Record<EntryMode, T>>>({})
  const choose = (choice: T) => setChoices((current) => ({ ...current, [mode]: choice }))
  return [choices[mode] ?? initial, choose] as const
}

function useEntrySources(req: EntryRequest, p: Pick<FormProps['p'], 'data' | 'rev' | 'ledger'>, mode: EntryMode) {
  const { data } = p
  const needsOriginal = req.kind === 'entry' && (mode === 'amend' || mode === 'reversal')
  const original = req.source ?? (needsOriginal ? data.recent.find((entry) => entry.id === req.purchase) : undefined)
  const originalRead = useRead(needsOriginal && !original ? req.purchase : undefined, p.rev, async () => {
    const entry = await p.ledger.entry(req.purchase!)
    must(entry, 'The original entry could not be found.')
    return entry
  })
  const originalEntry = original ?? originalRead.value
  const [purchaseLink, setEntryLink] = useChoiceByMode<EntryLink>(mode, { kind: 'none' })
  const refundPurchase = req.kind === 'entry' && mode === 'refund' ? entryLinkId(purchaseLink, req.purchase) : undefined
  const refundRead = useRead(refundPurchase, p.rev, async () => {
    const claim = await p.ledger.document<Claim>(refundPurchase!)
    must(claim?.type === 'claim' && !claim.reversed, 'A refund must link to an active original purchase.')
    return claim
  })
  const claim = refundRead.value
  const displayedClaim = claim ?? (refundRead.lastValue?.id === refundPurchase ? refundRead.lastValue : undefined)
  const [refundOwner, setRefundOwner] = useState<{ purchase: string; manual: boolean }>()
  const manualRefund = refundOwner?.purchase === refundPurchase && Boolean(refundOwner?.manual)
  const refundReady = Boolean(claim && !refundRead.error && !refundRead.loading && !refundRead.updating)
  const sourceBlocked = (needsOriginal && !originalEntry) || (req.kind === 'entry' && mode === 'refund' && !refundReady)
  return {
    needsOriginal,
    original,
    originalRead,
    originalEntry,
    claim,
    displayedClaim,
    refundPurchase,
    refundRead,
    refundReady,
    sourceBlocked,
    purchaseLink,
    setEntryLink,
    manualRefund,
    setRefundOwner,
  }
}

function useEntryDraft(kind: EntryRequest['kind'], mode: EntryMode, setMode: (mode: EntryMode) => void) {
  const [typedAmount, setTypedAmount] = useState<string>(),
    [amountProblem, setAmountProblem] = useState('')
  const [amountMethod, setAmountMethod] = useState<'keypad' | 'keyboard'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? 'keypad' : 'keyboard',
  )
  const [keypadOpen, setKeypadOpen] = useState(amountMethod === 'keypad')
  const amountInput = useRef<HTMLInputElement>(null)
  function changeAmount(raw: string) {
    setTypedAmount(raw)
    const message = entryAmountError(raw, mode)
    amountInput.current?.setCustomValidity(message)
    if (amountProblem) setAmountProblem(message)
  }
  /** Shows the form's own value again, as if nothing had been typed. */
  function resetAmount(value?: number) {
    const raw = value === undefined ? '' : rupees(value)
    const input = amountInput.current
    if (input) {
      input.value = raw
      input.setCustomValidity(entryAmountError(raw, mode))
    }
    setTypedAmount(undefined)
    setAmountProblem('')
  }
  function showKeypad() {
    setAmountMethod('keypad')
    setKeypadOpen(true)
    const input = amountInput.current
    if (input) input.inputMode = 'none'
    // This explicit action dismisses a keyboard left open by another field.
    if (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement)
      document.activeElement.blur()
  }
  function useDeviceKeyboard() {
    setAmountMethod('keyboard')
    setKeypadOpen(false)
    const input = amountInput.current
    if (input) {
      // Set synchronously within the user's tap before asking the platform to open its keyboard.
      input.inputMode = 'decimal'
      input.focus()
    }
  }
  const [paymentTotal, setPaymentTotal] = useState<number>()
  const formRef = useRef<HTMLFormElement>(null),
    draft = useRef<Draft>(new Map()),
    rows = useRef<Record<string, RowDraft[] | undefined>>({})
  /** Changing the type keeps everything typed, also for when it is changed back. */
  const selectMode = (k: EntryMode) => {
    const form = formRef.current
    if (form && k !== mode) {
      keepDraft(form, draft.current, mode)
      if (mode === 'purchase') {
        rows.current.purchase = rowDraft(form, entryField.fundAccount, entryField.fundValue)
        rows.current.shares = rowDraft(form, entryField.sharePerson, entryField.shareValue)
      }
      if (mode === 'card-payment') {
        rows.current.payment = rowDraft(form, entryField.fundAccount, entryField.fundValue)
        if (paymentTotal !== undefined) draft.current.set(entryField.amount, [rupees(paymentTotal)])
      }
      // Nobody typed a holding's own value, and a blank box that nobody touched was not cleared on purpose.
      if (typedAmount === undefined && (mode === 'valuation' || draft.current.get(amountSlot(mode))?.[0] === ''))
        draft.current.delete(amountSlot(mode))
      const kept = draft.current.get(amountSlot(k))?.[0]
      setTypedAmount(kept === undefined ? undefined : String(kept))
    }
    setMode(k)
    setPaymentTotal(undefined)
    setAmountProblem('')
    setKeypadOpen(amountMethod === 'keypad')
  }
  useLayoutEffect(() => {
    if (formRef.current && draft.current.size) fillDraft(formRef.current, draft.current, mode)
    const input = amountInput.current
    if (kind === 'entry' && input) input.setCustomValidity(entryAmountError(input.value, mode))
  }, [mode, kind])
  // The open keypad leaves little room on a phone held sideways, so keep the amount in what is left.
  useEffect(() => {
    const input = amountInput.current
    const page = formRef.current?.querySelector('.entry-tape')
    if (!keypadOpen || !input || !page) return
    const observer = new ResizeObserver(() => input.scrollIntoView({ block: 'nearest' }))
    observer.observe(page)
    return () => observer.disconnect()
  }, [mode, keypadOpen])
  return {
    amountInput,
    amountProblem,
    setAmountProblem,
    typedAmount,
    changeAmount,
    resetAmount,
    paymentTotal,
    setPaymentTotal,
    keypadOpen,
    setKeypadOpen,
    amountMethod,
    showKeypad,
    useDeviceKeyboard,
    formRef,
    rows,
    draftProject: draft.current.get(entryField.project)?.[0],
    drafted: (field: EntryField) => Boolean(String(draft.current.get(field)?.[0] ?? '').trim()),
    draftCustomTitle: savedCustomTitle(draft.current, mode),
    selectMode,
  }
}

function useBalanceTargets(
  data: Pick<Workspace, 'accounts' | 'plans'>,
  mode: EntryMode,
  initial: string,
  resetValuation: (account?: Account) => void,
) {
  const [targets, setTargets] = useState<Record<BalanceMode, string>>({ adjustment: initial, valuation: initial })
  const { accounts, account } = balanceAccountSelection(data, mode, targets)
  function setBalanceAccount(id: string) {
    if (!isBalanceMode(mode)) return
    const next = accounts.find((candidate) => candidate.id === id)
    setTargets((current) => ({ ...current, [mode]: next?.id ?? '' }))
    // An absolute value belongs to the selected holding, not the earlier holding's default.
    if (mode === 'valuation' && next?.id !== account?.id) resetValuation(next)
  }
  return { balanceAccounts: accounts, balanceAccount: account, setBalanceAccount }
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
  const [selectedCard, setCard] = useState(req.account ?? '')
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
      async () => {
        requireBalanceAccount(mode, balance.balanceAccount, f)
        if (['refund', 'cashback', 'card-payment', 'settle-in', 'settle-out'].includes(mode))
          requirePurchaseSelection(
            f,
            sources.purchaseLink,
            req.purchase,
            mode.startsWith('settle') && defaults.settlement ? false : undefined,
          )
        const { command, attachment } = await entryCommand(
          f,
          { ...base, day: formDate },
          {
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
        )
        await p.ledger.command(command, attachment)
      },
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
