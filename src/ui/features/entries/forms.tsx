import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode, MutableRefObject, Ref } from 'react'
import { Check, ChevronDown, Delete, Keyboard, Link2, Paperclip, Plus, ShieldCheck, Trash2, Users, Wallet } from 'lucide-react'
import type { Account, Attachment, Command, Entry, Funding, Kind, Claim, CashbackExpectation, ReceiptLink, Correction, Amendment, SimpleCommand, Plan, Project, Statement, Subscription } from '../../../domain/model'
import { holdingKinds, liquidKinds } from '../../../domain/model'
import { dateName, estimatedSchedule, fmt, localTime, installmentDue, must, newId, parseMoney, rupees, sum } from '../../../domain/math'
import { estimateCardEmi, taxOn } from '../../../domain/card-emi'
import { CardFields, CardPosting, postingTitles, readActual, readTerms } from './card-fields'
import { nextLoanDue } from '../../../domain/loans'
import { LoanPaymentDates } from './loan-fields'
import { OwedAfter, OwedCheck, owes, signHint, typedMoney } from './owed-check'
import PowerForms from './power-forms'
import RewardForm,{CreditApplication,readStatementCredit,safeValue} from './reward-fields'
import {queryEvents} from '../../../data/queries'
import { nearClose } from '../../../data/card-activity'
import { occurrencePaid, renewalDue, undoable } from '../../../domain/ledger'
import { entryReceipts } from '../../../domain/journal-operations'
import { MAX_RECEIPT, receiptTypes } from '../../../data/repository'
import { ownAccounts } from '../../shared/arrange'
import { accountLabels, Badge, download, entryNames, errorText, Field, Modal, Money, ReadNotice, useRead, voidedAs } from '../../shared/components/common'
import { BillPosition, ClosingDateEffect, Confirm, DeleteEntry, ReleasedFromBill, VoidedNote } from './entry-parts'
import type { BeginEditorSave, FormRequest, ScreenProps } from '../../shared/types'
import { EntryTypeMenu, EntryWhen, IconPicker, TintPicker } from './editor-controls'

interface Props { p:ScreenProps; req:FormRequest; close:()=>void; after:(name:string)=>void; beginSave:BeginEditorSave; saving:boolean; discardGuard?:MutableRefObject<(()=>boolean)|undefined> }
const types:Record<string,string>={
  purchase:'Expense',income:'Income',transfer:'Transfer',refund:'Refund',cashback:'Cashback','card-payment':'Card payment',
  adjustment:'Balance adjustment','lend':'Lend money','borrow':'Borrow money','settle-in':'Receive reimbursement','settle-out':'Repay someone',
  'loan-draw':'Loan draw',valuation:'Valuation change',reversal:'Reverse posting',amend:'Edit entry details',
}
const forms:Record<FormRequest['kind'],string>={entry:'New entry',account:'Account',project:'Trip or project',plan:'Repayment plan',installment:'Record installment payment',statement:'Card statement',rewards:'Reward points',subscription:'Subscription',holding:'Holding schedule',budget:'Monthly budget',reserve:'Money reserve',catalog:'Categories, merchants & tags',template:'Quick template','card-emi-post':'Issuer-confirmed posting',reconcile:'Reconcile account',batch:'Batch entries','receipt-add':'Attach receipt',requote:'Update forecast','reward-program':'Reward program','reward-credit':'Reward credit','cashback-expectation':'Expected cashback','link-cashback':'Link existing cashback','loan-revise':'Update loan forecast','loan-contribution':'Receive loan contribution','loan-payment':'Record actual loan payment'}
const value=(f:FormData,k:string)=>String(f.get(k)??'').trim()
const optional=(f:FormData,k:string)=>value(f,k)||undefined
const amount=(f:FormData,k:string)=>parseMoney(value(f,k))
const number=(f:FormData,k:string)=>Number(value(f,k))
const opc=(n:number|undefined)=>n!==undefined?rupees(n):''
const select=(f:FormData,k:string)=>value(f,k)
const tags=(f:FormData)=>value(f,'tags').split(',').map(s=>s.trim()).filter(Boolean)
const moneyProps={inputMode:'decimal' as const,placeholder:'0.00',pattern:'-?[0-9,]+([.][0-9]{1,2})?'}
const accOpts=(a:Account[])=>a.filter(a=>!a.archived).map(a=><option value={a.id} key={a.id}>{a.name} · {accountLabels[a.kind]}</option>)
const peopleOpts=(a:Account[])=>a.filter(a=>!a.archived&&a.kind==='person').map(a=><option value={a.id} key={a.id}>{a.name}</option>)
const optionBlank=<option value="">Choose…</option>

function Picker({items,name,initial='',selected,required=true,onPick,...access}:{items:ReactNode;name:string;initial?:string;selected?:string;required?:boolean;onPick?:(value:string)=>void;id?:string;'aria-labelledby'?:string;'aria-describedby'?:string;'aria-label'?:string}){
  return <select {...access} name={name} {...(selected===undefined?{defaultValue:initial}:{value:selected,'data-live':''})} required={required} onChange={onPick&&(e=>onPick(e.target.value))}>{required?optionBlank:<option value="">None</option>}{items}</select>
}
function amountSum(raw:string[]):number|undefined {
  try { const parsed=raw.map(typedMoney);return parsed.some(n=>n===undefined||n<=0)?undefined:sum(parsed as number[]) } catch { return undefined }
}
function Amount({label,name,initial,required=true,suffix,prominent=false,onValue,inputRef,error}:{label:string;name:string;initial?:number;required?:boolean;suffix?:string;prominent?:boolean;onValue?:(raw:string)=>void;inputRef?:Ref<HTMLInputElement>;error?:string}) {
  const id=useId()
  const input=<input ref={inputRef} name={name} {...moneyProps} placeholder={prominent?'—':moneyProps.placeholder} defaultValue={opc(initial)} required={required}
    aria-invalid={error?true:undefined} aria-describedby={error?id:undefined} onInput={e=>onValue?.(e.currentTarget.value)}/>
  const field=<Field label={label} hint={suffix}>{input}</Field>
  return prominent?<div className="fast-amount wide">{field}{error&&<p className="field-error" id={id} role="alert">{error}</p>}</div>:field
}
function entryAmountError(raw:string,mode:string){
  if(!raw.trim())return 'Enter an amount.'
  const n=typedMoney(raw)
  if(n===undefined)return 'Enter an amount with no more than two decimal places.'
  if(mode==='valuation')return n<0?'Enter zero or a positive value.':''
  if(mode==='adjustment')return n===0?'Enter a non-zero change.':''
  return n<=0?'Enter an amount greater than zero.':''
}
/** One row as typed, so an unfinished amount survives as it stands. */
interface RowDraft { account:string; amount:string }
const asDraft=(rows?:Funding[]):RowDraft[]|undefined=>rows?.map(r=>({account:r.account,amount:opc(r.amount)}))
function FundingRows({p,mode,initial,permitted,firstAmount,prefill,gross,day,nextBill=[],onTotal}:{p:ScreenProps;mode:'purchase'|'payment';initial?:string;permitted:Kind[];firstAmount?:number;prefill?:RowDraft[];gross?:number;day?:string;nextBill?:readonly string[];onTotal?:(n:number|undefined)=>void}) {
  const start=prefill?.length?prefill.map((_,i)=>i):[0]
  const [rows,setRows]=useState(start);const next=useRef(start.length)
  const [amounts,setAmounts]=useState<Record<number,string>>(()=>Object.fromEntries(start.map(id=>[id,prefill?.[id]?.amount??(id===0?opc(firstAmount):'')])))
  const [sources,setSources]=useState<Record<number,string>>(()=>Object.fromEntries(start.map(id=>[id,prefill?.[id]?.account??(id===0?initial??'':'')])))
  const cards=mode==='purchase'?p.data.accounts.filter(a=>a.kind==='card'&&rows.some(id=>sources[id]===a.id)&&(nextBill.includes(a.id)||day&&nearClose(a,p.data.statements,day))):[]
  const showAmounts=mode==='payment'||rows.length>1
  const total=showAmounts?amountSum(rows.map(id=>amounts[id]??'')):gross
  useEffect(()=>{onTotal?.(total)},[onTotal,total])
  const remainder=mode==='purchase'&&gross!==undefined&&total!==undefined?gross-total:undefined
  return <div className={'form-set wide '+(mode==='purchase'?'fast-funding':'')}><div className="form-set-head"><span><Wallet size={17}/> {mode==='purchase'?'Paid with':'Payment sources'}</span>
    {rows.length<12&&<button type="button" className="text-button" onClick={()=>setRows([...rows,next.current++])}><Plus size={15}/> Split funding</button>}</div>
    {rows.map((id,i)=><div className={'repeat-row '+(!showAmounts?'single-fund':'')} key={id}>
      <Picker name="fund-account" aria-label={'Funding account '+(i+1)} initial={prefill?.[id]?.account??(i===0?initial:'')} items={accOpts(ownAccounts(p.data).filter(a=>permitted.includes(a.kind)))} onPick={account=>setSources(s=>({...s,[id]:account}))}/>
      {showAmounts?<input aria-label={'Funding amount '+(i+1)} name="fund-value" {...moneyProps} value={amounts[id]??''} onChange={e=>setAmounts(a=>({...a,[id]:e.target.value}))} required/>:<input type="hidden" name="fund-value" value=""/>}
      {i>0&&<button type="button" aria-label={'Remove funding source '+(i+1)} className="icon-button" onClick={()=>setRows(rows.filter(x=>x!==id))}><Trash2 size={16}/></button>}
    </div>)}
    {mode==='purchase'&&(rows.length===1?<small>One account covers the full amount.</small>:<p className={'allocation-hint '+(remainder!==undefined&&remainder!==0?'allocation-warn':'')} role="status">{remainder===undefined?'Enter the exact amount from each account; all sources must add up to the expense.':remainder===0?'Fully allocated · '+fmt(total!):remainder>0?fmt(remainder)+' remaining to allocate':fmt(-remainder)+' over the expense amount'}</p>)}
    {mode==='payment'&&total!==undefined&&<p className="allocation-hint" role="status">Total payment · {fmt(total)}</p>}
    {cards.map(a=><label className="check" key={a.id}><input type="checkbox" name="next-cycle" value={a.id} defaultChecked={nextBill.includes(a.id)}/> My bank put this on the next {a.name} bill</label>)}
  </div>
}
function ShareRows({p,person,prefill,gross}:{p:ScreenProps;person?:string;prefill?:RowDraft[];gross?:number}) {
  const start=prefill?.length?prefill.map((_,i)=>i):person?[0]:[]
  const [rows,setRows]=useState(start);const next=useRef(start.length||1)
  const [amounts,setAmounts]=useState<Record<number,string>>(()=>Object.fromEntries(start.map(id=>[id,prefill?.[id]?.amount??''])))
  const total=amountSum(rows.map(id=>amounts[id]??''))
  const own=gross!==undefined&&total!==undefined?gross-total:undefined
  if(!p.data.accounts.some(a=>a.kind==='person'&&!a.archived))return <div className="form-set wide"><div className="form-set-head"><span><Users size={17}/> Shared cost</span></div><small>Add someone under Shared money before assigning a share.</small></div>
  return <div className="form-set wide"><div className="form-set-head"><span><Users size={17}/> Who will repay you?</span>
    {rows.length<20&&<button type="button" className="text-button" onClick={()=>setRows([...rows,next.current++])}><Plus size={15}/> Add a friend</button>}</div>
    {rows.map((id,i)=><div className="repeat-row" key={id}><Picker name="share-person" aria-label={'Friend '+(i+1)} initial={prefill?.[id]?.account??(i===0?person:'')} items={peopleOpts(p.data.accounts)}/>
      <input aria-label={'Friend share '+(i+1)} name="share-value" value={amounts[id]??''} onChange={e=>setAmounts(a=>({...a,[id]:e.target.value}))} required {...moneyProps}/><button aria-label={'Remove friend '+(i+1)} type="button" className="icon-button" onClick={()=>setRows(rows.filter(x=>x!==id))}><Trash2 size={16}/></button></div>)}
    {rows.length>0&&own!==undefined?<p className={'allocation-hint '+(own<0?'allocation-warn':'')} role="status">{own<0?fmt(-own)+' over the expense amount':<>Your share <strong>{fmt(own)}</strong> · Requested repayment {fmt(total!)}</>}</p>:<small>Enter the amount each friend will actually repay (any amount or ratio). Any unrequested amount stays part of your personal expense.</small>}
  </div>
}
function readFunding(f:FormData,fallback?:number):Funding[]{
  const values=f.getAll('fund-value').map(o=>String(o).trim())
  return f.getAll('fund-account').map((a,i)=>({account:String(a),amount:values[i]?parseMoney(values[i]):(fallback??0)}))
}
function Rows({day,card=false}:{day:string;card?:boolean}) {
  const [rows,setRows]=useState([0]);const next=useRef(1)
  return <div className="wide manual-rows"><div className="form-set-head"><span>Exact lender rows</span><button className="text-button" type="button" onClick={()=>rows.length<360&&setRows([...rows,next.current++])}><Plus size={16}/> Add installment</button></div>
    {rows.map((id,i)=><div className="manual-row" key={id}>
      <Field label="Due"><input name="inst-due" type="date" required defaultValue={i===0?day:''}/></Field>
      <Amount label="Principal ₹" name="inst-principal" initial={0}/><Amount label="Interest ₹" name="inst-interest" initial={0}/><Amount label="Fees ₹" name="inst-fee" initial={0}/>{card&&<><Amount label="GST on interest ₹" name="inst-gst" required={false}/><Amount label="GST on fee ₹" name="inst-fee-gst" required={false}/></>}
      {rows.length>1&&<button className="icon-button" type="button" aria-label={'Remove installment '+(i+1)} onClick={()=>setRows(rows.filter(k=>k!==id))}><Trash2 size={16}/></button>}
    </div>)}
  </div>
}
function Categories({p}:{p:ScreenProps}){
  const [rows,setRows]=useState(p.data.catalog.categories)
  return <div className="wide edit-categories"><div className="form-set-head"><span>Category names, colors and icons</span><button className="text-button" type="button" onClick={()=>setRows([...rows,{id:newId(),name:'',icon:'dot',tint:'#dbc9e8'}])}><Plus size={17}/> Add category</button></div>
    {rows.map((row,i)=><fieldset className="category-edit" key={row.id}><legend>{row.name||'New category '+(i+1)}</legend>
      <input type="hidden" name="cat-id" value={row.id}/>
      <Field label="Category name"><input name="cat-name" required maxLength={80} defaultValue={row.name}/></Field>
      <label className="check"><input type="checkbox" name={'archive-'+row.id} defaultChecked={row.archived}/> Archive</label>
      <TintPicker name="cat-color" label={(row.name||'New category '+(i+1))+' color'} initial={row.tint} compact/>
      <IconPicker name="cat-icon" label={(row.name||'New category '+(i+1))+' icon'} initial={row.icon}/>
    </fieldset>)}
  </div>
}

/** Compare the live form to its initial values, including controlled fields and dynamic rows. */
function formSnapshot(root:HTMLElement|null):string {
  if(!root)return ''
  return JSON.stringify(Array.from(root.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|HTMLButtonElement>('form input, form select, form textarea, form button[aria-pressed]')).filter(el=>!el.closest('[data-draft-ui]')).map(el=>{
    if(el instanceof HTMLInputElement){
      if(el.type==='file')return [el.name,Array.from(el.files??[]).map(f=>[f.name,f.size,f.lastModified])]
      if(el.type==='checkbox'||el.type==='radio')return [el.name,el.value,el.checked]
    }
    if(el instanceof HTMLButtonElement)return [el.textContent,el.getAttribute('aria-pressed')]
    return [el.name,el.getAttribute('aria-label'),el.value]
  }))
}
export default function Forms(props:Props){
  const host=useRef<HTMLDivElement>(null),initial=useRef(''),interacted=useRef(false)
  const dirty=()=>interacted.current&&formSnapshot(host.current)!==initial.current
  useLayoutEffect(()=>{
    initial.current=formSnapshot(host.current)
    if(props.discardGuard)props.discardGuard.current=dirty
    const unload=(e:BeforeUnloadEvent)=>{if(dirty()){e.preventDefault();e.returnValue=''}}
    window.addEventListener('beforeunload',unload)
    return()=>{window.removeEventListener('beforeunload',unload);if(props.discardGuard)props.discardGuard.current=undefined}
  },[props.discardGuard])
  const beforeInteraction=()=>{if(!interacted.current)initial.current=formSnapshot(host.current)}
  const mark=()=>{interacted.current=true}
  const child=['reward-program','reward-credit','cashback-expectation','link-cashback'].includes(props.req.kind)?<RewardForm {...props}/>:['reconcile','batch','receipt-add','requote'].includes(props.req.kind)?<PowerForms {...props}/>:<StandardForms {...props}/>
  return <div ref={host} style={{display:'contents'}} onPointerDownCapture={beforeInteraction} onKeyDownCapture={beforeInteraction} onBeforeInputCapture={beforeInteraction} onInputCapture={mark} onChangeCapture={mark} onClickCapture={mark}>{child}</div>
}
/** What was typed so far, by field name. Rows and live choices keep their own. */
type Draft=Map<string,(string|boolean)[]>
const draftFields=(form:HTMLFormElement)=>Array.from(form.elements).filter((el):el is HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement=>
  (el instanceof HTMLInputElement||el instanceof HTMLSelectElement||el instanceof HTMLTextAreaElement)&&Boolean(el.name)&&el.type!=='file'&&!('live' in el.dataset)&&!/^(fund|share)-/.test(el.name))
const checkable=(el:Element):el is HTMLInputElement=>el instanceof HTMLInputElement&&(el.type==='checkbox'||el.type==='radio')
/** A signed change or a full valuation is never the amount of another entry. */
const inPrintedBill='in-printed-bill'
const amountSlot=(mode:string)=>['valuation','adjustment'].includes(mode)?'amount of '+mode:'amount'
const slot=(name:string,mode:string)=>name==='amount'?amountSlot(mode):name
function keepDraft(form:HTMLFormElement,draft:Draft,mode:string){
  const found:Draft=new Map()
  for(const el of draftFields(form)){const name=slot(el.name,mode);found.set(name,[...found.get(name)??[],checkable(el)?el.checked:el.value])}
  for(const [name,values] of found)draft.set(name,values)
}
function fillDraft(form:HTMLFormElement,draft:Draft,mode:string){
  const seen=new Map<string,number>()
  for(const el of draftFields(form)){
    const i=seen.get(el.name)??0,value=draft.get(slot(el.name,mode))?.[i];seen.set(el.name,i+1)
    if(value===undefined)continue
    if(checkable(el))el.checked=Boolean(value)
    else if(el.value!==value&&(!(el instanceof HTMLSelectElement)||Array.from(el.options).some(o=>o.value===value)))el.value=String(value)
  }
}
const rowDraft=(form:HTMLFormElement,account:string,amount:string):RowDraft[]=>{
  const f=new FormData(form),amounts=f.getAll(amount).map(String);return f.getAll(account).map((a,i)=>({account:String(a),amount:amounts[i]??''}))
}
function WithdrawStatement({p,statement,after,beginSave}:{p:ScreenProps;statement:Statement;after:Props['after'];beginSave:BeginEditorSave}){
  const [asking,setAsking]=useState(false),[id]=useState(newId)
  return <div className="wide withdraw-statement"><button type="button" className="text-button" onClick={()=>setAsking(true)}><Trash2 size={15}/> Withdraw this statement</button>
    {asking&&<Confirm title="Withdraw this statement?" action="Withdraw statement" danger beginSave={beginSave} close={()=>setAsking(false)} run={async()=>{await p.ledger.command({id,type:'statement-withdraw',statement:statement.id,day:p.day,label:'Withdraw statement'});after('Statement withdrawn')}}>
      <p>{statement.name} leaves every total and its dates become free for the right statement. Your purchases and payments stay as they are, and any rounding it posted is taken back.{statement.creditApplied||statement.sameDayPayment?' Credits and closing-day payments that you counted towards it come off, so count them again from their own pages once the right statement is in.':''}</p></Confirm>}</div>
}
function RemoveBudget({p,budget,after,beginSave}:{p:ScreenProps;budget:{id:string};after:Props['after'];beginSave:BeginEditorSave}){
  const [asking,setAsking]=useState(false),[id]=useState(newId)
  return <div className="wide withdraw-statement"><button type="button" className="text-button" onClick={()=>setAsking(true)}><Trash2 size={15}/> Remove this budget</button>
    {asking&&<Confirm title="Remove this budget?" action="Remove budget" danger beginSave={beginSave} close={()=>setAsking(false)} run={async()=>{await p.ledger.command({id,type:'remove-budget',budget:budget.id,day:p.day,label:'Remove budget'});after('Budget removed')}}><p>Only the target goes. The spending it tracked stays in your book.</p></Confirm>}</div>
}
function StandardForms({p,req,close,after,beginSave,saving}:Props) {
  const {data}=p;const [operation]=useState(newId),[recordId]=useState(()=>req.id??newId())
  const [mode,setMode]=useState(req.entryKind??'purchase')
  const needsOriginal=req.kind==='entry'&&(mode==='amend'||mode==='reversal')
  const original=req.source??(needsOriginal?data.recent.find(entry=>entry.id===req.purchase):undefined)
  const originalRead=useRead(needsOriginal&&!original?req.purchase:undefined,p.rev,async()=>{
    const entry=await p.ledger.entry(req.purchase!)
    must(entry,'The original entry could not be found.')
    return entry
  })
  const originalEntry=original??originalRead.value
  const [linkedPurchase,setLinkedPurchase]=useState<Entry>(),[linkedReference,setLinkedReference]=useState('')
  const refundPurchase=req.kind==='entry'&&mode==='refund'?(req.purchase??(linkedReference.trim()||linkedPurchase?.id)):undefined
  const refundRead=useRead(refundPurchase,p.rev,async()=>{
    const claim=await p.ledger.document<Claim>(refundPurchase!)
    must(claim?.type==='claim'&&!claim.reversed,'A refund must link to an active original purchase.')
    return claim
  })
  const claim=refundRead.value
  const displayedClaim=claim??(refundRead.lastValue?.id===refundPurchase?refundRead.lastValue:undefined)
  const [refundOwner,setRefundOwner]=useState<{purchase:string;manual:boolean}>()
  const manualRefund=refundOwner?.purchase===refundPurchase&&Boolean(refundOwner?.manual)
  const refundReady=Boolean(claim&&!refundRead.error&&!refundRead.loading&&!refundRead.updating)
  const sourceBlocked=(needsOriginal&&!originalEntry)||(req.kind==='entry'&&mode==='refund'&&!refundReady)
  const [accountKind,setAccountKind]=useState<Kind>((data.accounts.find(a=>a.id===req.id)?.kind??req.entryKind??'bank') as Kind)
  const [cardMode,setCardMode]=useState(false)
  const [certainty,setCertainty]=useState<'estimated'|'exact'>('exact')
  const [selectedCard,setCard]=useState(req.account??'')
  const [problem,setProblem]=useState(''),[busy,setBusy]=useState(false)
  const [receiptName,setReceiptName]=useState('')
  const categories=data.catalog.categories.filter(c=>!c.archived).map(c=><option key={c.id} value={c.id}>{c.name}</option>)
  const a=data.accounts.find(a=>a.id===req.id),proj=data.projects.find(a=>a.id===req.id), renewed=req.action==='correct'?req.source?.linked:undefined,sub=data.subscriptions.find(x=>x.id===req.id||x.id===req.subscription||x.id===renewed)
  const plan=data.plans.find(x=>x.id===req.id), installment=plan?.installments.find(i=>i.id===req.schedule)
  const statement=data.statements.find(x=>x.id===req.id), hold=data.holdings.find(x=>x.id===req.id), budget=data.budgets.find(x=>x.id===req.id)
  const reserve=data.reserves.find(x=>x.id===req.id), template=data.templates.find(x=>x.id===req.id||x.id===req.template)
  const liquid=data.accounts.filter(a=>liquidKinds.includes(a.kind))
  const cards=data.accounts.filter(a=>a.kind==='card')
  const own=ownAccounts(data)
  const holders=data.accounts.filter(a=>holdingKinds.includes(a.kind))
  const insurance=data.holdings.find(x=>x.id===req.holding||x.id===renewed)
  const dup=req.action?req.source:undefined
  const sourceFunds=dup?.split??(dup?.kind==='purchase'?dup.legs.filter(l=>!l.account.startsWith('@')&&l.delta<0).map(l=>({account:l.account,amount:-l.delta})):undefined)
  const paidBy=req.account??sourceFunds?.[0]?.account??sub?.account??template?.account
  // A correction starts from the points it used. A copy has not used any, so it
  // starts from the full price.
  const spent=dup?.rewardUse,program=data.rewardPrograms.find(x=>x.card===spent?.card&&x.checkout&&data.accounts.some(a=>a.id===x.card&&!a.archived))
  const samePoints=req.action==='correct'&&spent&&safeValue(program?.checkout,spent.points)===spent.value?spent:undefined
  const discounted=samePoints??(req.action==='duplicate'?spent:undefined)
  const settlement=req.settlement
  const amountDefault=dup?dup.amount+(discounted?.value??0):settlement?Math.abs(settlement.remaining):sub?.amount??insurance?.expected??template?.amount
  const entryDefault=mode==='valuation'?(dup?undefined:data.accounts.find(a=>a.id===req.account)?.balance):mode==='adjustment'&&dup?dup.legs.find(l=>!l.account.startsWith('@'))?.delta:amountDefault
  const [typedAmount,setTypedAmount]=useState<string>(),[amountProblem,setAmountProblem]=useState('')
  const [keypadOpen,setKeypadOpen]=useState(false),keypadId=useId()
  const amountInput=useRef<HTMLInputElement>(null)
  function changeAmount(raw:string){
    setTypedAmount(raw)
    const message=entryAmountError(raw,mode)
    amountInput.current?.setCustomValidity(message)
    if(amountProblem)setAmountProblem(message)
  }
  const amountKey=(key:string)=>{
    const target=amountInput.current
    if(!target||target.disabled)return
    const current=target.value.replaceAll(',','')
    const next=key==='backspace'?current.slice(0,-1):key==='sign'?(current.startsWith('-')?current.slice(1):'-'+current):
      key==='.'&&(current===''||current==='-')?current+'0.':current==='0'&&key!=='.'?(key==='00'?'0':key):current+key
    if(!/^-?\d{0,13}(\.\d{0,2})?$/.test(next))return
    target.value=next
    changeAmount(next)
  }
  const [rewardCard,setRewardCard]=useState(samePoints?.card??''),[rewardPoints,setRewardPoints]=useState(samePoints?String(samePoints.points):''),[cashbackAccount,setCashbackAccount]=useState(req.account??'')
  const checkoutProgram=data.rewardPrograms.find(x=>x.card===rewardCard),discount=safeValue(checkoutProgram?.checkout,rewardPoints)
  const useReward=mode==='purchase'&&!!rewardCard
  const [paymentTotal,setPaymentTotal]=useState<number>(),[openingText,setOpeningText]=useState('')
  const adjusted=dup?.legs.find(l=>!l.account.startsWith('@')),[adjustedAccount,setAdjustedAccount]=useState(req.account??adjusted?.account??'')
  const [closing,setClosing]=useState<string>()
  const [loanAmounts,setLoanAmounts]=useState({principal:'',interest:''})
  const visibleAmount=mode==='card-payment'?paymentTotal:typedAmount===undefined?entryDefault:typedMoney(typedAmount)
  const fundedAmount=useReward&&visibleAmount!==undefined&&discount!==undefined?visibleAmount-discount:visibleAmount
  const formRef=useRef<HTMLFormElement>(null),draft=useRef<Draft>(new Map()),rows=useRef<Record<string,RowDraft[]|undefined>>({})
  /** Changing the type keeps everything typed, also for when it is changed back. */
  const selectMode=(k:string)=>{
    const form=formRef.current
    if(form&&k!==mode){
      keepDraft(form,draft.current,mode)
      if(mode==='purchase'){rows.current.purchase=rowDraft(form,'fund-account','fund-value');rows.current.shares=rowDraft(form,'share-person','share-value')}
      if(mode==='card-payment'){
        rows.current.payment=rowDraft(form,'fund-account','fund-value')
        if(paymentTotal!==undefined)draft.current.set('amount',[rupees(paymentTotal)])
      }
      setTypedAmount(String(draft.current.get(amountSlot(k))?.[0]??'')||undefined)
    }
    setMode(k);setPaymentTotal(undefined);setAmountProblem('');setKeypadOpen(false)
  }
  useLayoutEffect(()=>{
    if(formRef.current&&draft.current.size)fillDraft(formRef.current,draft.current,mode)
    const input=amountInput.current
    if(req.kind==='entry'&&input)input.setCustomValidity(entryAmountError(input.value,mode))
  },[mode,req.kind])
  // Recent entries follow the header's month, which can turn while the form is open. The purchase already chosen stays.
  const recentPurchases=data.recent.filter(e=>e.kind==='purchase')
  const linkable=(linkedPurchase&&!recentPurchases.some(e=>e.id===linkedPurchase.id)?[linkedPurchase,...recentPurchases]:recentPurchases).filter(e=>!voidedAs(e,data.voided))
  const refOptions=linkable.map(e=><option value={e.id} key={e.id}>{dateName(e.day)} · {e.label} · {fmt(e.amount)}</option>)
  const projectOpts=data.projects.map(s=><option value={s.id} key={s.id}>{s.name}</option>)
  const settingForm=req.kind!=='entry'&&req.kind!=='installment'
  const [entryDay,setEntryDay]=useState<string>()
  const title=req.action==='correct'?'Correct posting':req.action==='duplicate'?'Duplicate posting':req.holding?'Record insurance premium':req.kind==='card-emi-post'?(postingTitles[req.entryKind??'']??forms[req.kind]):req.kind==='entry'?(req.subscription?'Record renewal':req.entryKind&&(mode==='amend'||mode==='reversal')?types[mode]:'New entry'):req.id&&settingForm?'Edit '+forms[req.kind].toLowerCase():forms[req.kind]
  // The date fields keep the day the form opened on, so everything worked out from it must too.
  const [openingDate]=useState(settlement||p.demo||p.month>=p.day.slice(0,7)?p.day:p.month+'-01')
  const formDate=req.action==='correct'&&dup?dup.day:mode==='reversal'&&originalEntry?originalEntry.day:openingDate

  /** Only its owner knows which side of the close a closing-day payment fell on. */
  const billChoice=(f:FormData,card:string,day:string)=>{
    const choice=optional(f,'statement'),closed=data.statements.find(s=>s.card===card&&s.close===day)
    if(choice===inPrintedBill)return closed?{beforeClose:true as const}:{}
    if(closed&&!choice)throw new Error(closed.name+' closed on this date. Under Link statement, choose that bill if you paid after it closed, or “Already in the bill that closed that day”.')
    return {statement:choice}
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();if(sourceBlocked)return
    const release=beginSave()
    if(!release)return
    setBusy(true);setProblem('')
    try{
      const f=new FormData(e.currentTarget)
      const day=value(f,'day')||formDate
      const entryLabel=value(f,'title')||sub?.name||template?.name||(req.kind==='entry'?types[mode]:forms[req.kind])
      const time=optional(f,'time')
      const meta={id:operation,day,label:entryLabel,time,manual:(req.kind==='entry'&&mode!=='amend')||(req.kind==='account'&&!a)||req.kind==='installment'||req.kind==='card-emi-post'||req.kind==='loan-payment'||req.kind==='loan-contribution',note:optional(f,'note'),merchant:optional(f,'merchant'),tags:tags(f)}
      let command:Command,attachment:Attachment|undefined
      switch(req.kind){
        case 'entry': {
          const file=f.get('receipt')
          if(file instanceof File && file.size) {
            must(receiptTypes.includes(file.type)&&file.size<=MAX_RECEIPT,'Choose a JPEG, PNG, WebP or PDF receipt under 5 MiB.')
            attachment={id:'receipt:'+operation,name:file.name,mime:file.type,bytes:new Uint8Array(await file.arrayBuffer())}
          }
          const m={...meta,receipt:attachment?.id}
          switch(mode){
            case 'purchase': {
              const gross=amount(f,'amount'), net=useReward?gross-(discount??NaN):gross
              must(Number.isSafeInteger(net)&&net>=0,'Enter valid points and checkout amount; discount cannot exceed checkout.')
              const funding=net===0?[]:readFunding(f,net)
              must(sum(funding.map(x=>x.amount))===net,useReward?'Split funding amounts must add up to the net expense.':'Split funding amounts must add up to the full expense.')
              const portions=f.getAll('share-value')
              // A corrected renewal pays the date it paid before, unless a later one was recorded since.
              const schedule=sub??insurance,before=renewed&&dup&&!dup.occurrence?await p.ledger.recorded(dup.id):undefined
              const again=renewed&&dup&&schedule&&!(sub&&sub.status!=='active')?renewalDue(dup,schedule,before):undefined,due=renewed?again??(dup&&occurrencePaid(dup,before)?.due):schedule?.next
              const nextCycle=f.getAll('next-cycle').map(String).filter(card=>funding.some(x=>x.account===card))
              command={...m,type:'purchase',funding,...(useReward?{checkout:gross,redemption:{card:rewardCard,points:Number(rewardPoints)}}:{}),category:select(f,'category'),project:optional(f,'project'),shares:f.getAll('share-person').map((x,i)=>({person:String(x),amount:parseMoney(String(portions[i]))})),
                ...(sub?{subscription:sub.id,subscriptionDue:due}:insurance?{holding:insurance.id,holdingDue:due}:{}),...(renewed&&schedule&&!again?{pastRenewal:true as const}:{}),...(nextCycle.length?{nextCycle}:{})};break
            }
            case 'income': case 'refund':case 'cashback': {
              const purchase=req.purchase??optional(f,'purchase-id')??optional(f,'purchase')
              if(mode==='refund')must(claim&&refundReady&&claim.id===purchase,'Read the original purchase before recording this refund.')
              command={...m,type:mode,account:select(f,'account'),amount:amount(f,'amount'),purchase,
                statementCredit:mode==='cashback'?readStatementCredit(f):undefined,category:optional(f,'refund-category'),allocation:mode==='refund'&&manualRefund?{own:amount(f,'own-refund'),shares:(claim?.shares??[]).map(share=>({person:share.person,amount:amount(f,'refund-'+share.person)}))}:undefined};break
            }
            case 'transfer':
              command={...m,type:'transfer',from:select(f,'from'),to:select(f,'to'),amount:amount(f,'amount')};break
            case 'valuation':case 'adjustment':
              command={...m,type:mode,account:select(f,'account'),amount:amount(f,'amount'),absolute:mode==='valuation'};break
            case 'card-payment':
              command={...m,type:mode,card:select(f,'card'),funding:readFunding(f),...billChoice(f,select(f,'card'),day),purchase:req.purchase??optional(f,'purchase-id')??optional(f,'purchase')};break
            case 'lend':case 'borrow':case 'settle-in':case 'settle-out':
              command={...m,type:mode,account:select(f,'account'),person:select(f,'person'),amount:amount(f,'amount'),obligation:req.obligation,purchase:mode.startsWith('settle')?(req.purchase??optional(f,'purchase-id')??optional(f,'purchase')):undefined};break
            case 'loan-draw':
              command={...m,type:mode,loan:select(f,'loan'),account:select(f,'account'),amount:amount(f,'amount')};break
            case 'amend':case 'reversal':
              must(req.purchase,'Choose an entry first.');command={...m,type:mode,entry:req.purchase};break
            default: throw new Error('Choose an entry type.')
          } break
        }
        case 'account': {
          const account:Account={type:'account',id:recordId,name:value(f,'title'),kind:accountKind,balance:0,institution:optional(f,'institution'),lastFour:optional(f,'lastfour'),
            limit:accountKind==='card'?amount(f,'limit'):undefined,cycleDay:optional(f,'cycle')?number(f,'cycle'):undefined,dueDay:optional(f,'due')?number(f,'due'):undefined,archived:f.has('archived'),
            ...(a?.closingDayNextBill===undefined?{}:{closingDayNextBill:a.closingDayNextBill})}
          command={...meta,type:'account',account,opening:optional(f,'opening')?amount(f,'opening'):0};break
        }
        case 'project': {
          const record:Project={type:'project',id:recordId,name:value(f,'title'),kind:select(f,'project-kind') as Project['kind'],start:value(f,'start'),end:optional(f,'end'),
            goal:optional(f,'goal')?amount(f,'goal'):undefined,color:value(f,'color'),notes:optional(f,'note'),people:f.getAll('people').map(String),status:select(f,'status') as Project['status']}
          command={...meta,type:'save',record};break
        }
        case 'statement':
          command={...meta,type:'statement',statement:{id:recordId,name:value(f,'title'),card:selectedCard,start:value(f,'start'),close:value(f,'close'),due:value(f,'due'),total:amount(f,'amount'),minimum:amount(f,'minimum'),rounding:f.has('rounding')}};break
        case 'rewards':
          command={...meta,type:'reward',card:select(f,'card'),points:select(f,'reward-kind')==='expire'?-Math.abs(number(f,'points')):number(f,'points'),kind:select(f,'reward-kind') as 'earn'|'adjust'|'expire'};break
        case 'plan': {
          const count=number(f,'count')
          const cols=['inst-principal','inst-interest','inst-fee','inst-gst','inst-fee-gst'].map(k=>f.getAll(k))
          let terms=cardMode?readTerms(f):undefined
          let installments:Plan['installments']
          if(certainty==='estimated'){
            if(terms){const result=estimateCardEmi(terms,count,value(f,'first'));terms=result.terms;installments=result.installments}
            else installments=estimatedSchedule(count,value(f,'first'),amount(f,'principal'),amount(f,'interest'),amount(f,'fee'))
          }else{
            installments=f.getAll('inst-due').map((due,i)=>{
              const principal=parseMoney(String(cols[0][i])),interest=parseMoney(String(cols[1][i])),fee=parseMoney(String(cols[2][i]))
              const interestGst=terms?(cols[3][i]?parseMoney(String(cols[3][i])):taxOn(interest,terms.gstBps)):undefined
              const feeGst=terms?(cols[4][i]?parseMoney(String(cols[4][i])):taxOn(fee,terms.gstBps)):undefined
              return {id:'row',due:String(due),principal,interest,fee,interestGst,feeGst,paidPrincipal:0,paidInterest:0,paidFee:0}
            })
            if(terms&&!terms.booked)terms={...terms,booked:sum(installments.map(i=>i.principal))}
          }
          installments.forEach((row,i)=>{row.id=operation+':'+i})
          const record:Plan={type:'plan',id:recordId,name:value(f,'title'),debt:select(f,'debt'),purchase:req.purchase??optional(f,'purchase-id')??optional(f,'purchase'),project:optional(f,'project'),
            person:optional(f,'person'),certainty,noCost:terms?terms.offer==='upfront'||terms.offer==='cashback':f.has('no-cost'),subsidy:terms?.offset??(optional(f,'subsidy')?amount(f,'subsidy'):0),installments,cardTerms:terms}
          command={...meta,type:'plan',plan:record};break
        }
        case 'card-emi-post': {
          must(plan?.cardTerms,'Choose an Indian credit card EMI plan.')
          const actual=readActual(f,day)
          if(req.entryKind==='convert')command={...meta,type:'emi-convert',plan:plan.id}
          else if(req.entryKind==='offset')command={...meta,type:'emi-offset',plan:plan.id,account:select(f,'offset-account'),amount:amount(f,'offset-amount'),clawback:f.has('clawback')}
          else if(req.entryKind==='close')command={...meta,type:'emi-close',plan:plan.id,actual}
          else{must(installment,'Choose an installment.');command={...meta,type:'emi-bill',plan:plan.id,installment:installment.id,actual}}
          break
        }
        case 'loan-revise': {
          must(plan,'Choose a loan plan.')
          const apr=Number(value(f,'apr'))*100
          must(Number.isFinite(apr)&&Math.abs(apr-Math.round(apr))<0.000001,'Enter an APR with up to two decimal places.')
          command={...meta,type:'loan-revise',plan:plan.id,terms:{aprBps:Math.round(apr),emi:amount(f,'emi'),months:number(f,'months'),first:value(f,'first'),mode:select(f,'loan-mode') as 'tenure'|'emi',effective:day}};break
        }
        case 'loan-contribution': {
          must(plan,'Choose a loan plan.')
          command={...meta,type:'loan-contribution',plan:plan.id,account:select(f,'account'),amount:amount(f,'amount')};break
        }
        case 'loan-payment': {
          must(plan,'Choose a loan plan.')
          const principal=amount(f,'principal'),interest=amount(f,'interest'),fee=amount(f,'fee'),reserve=amount(f,'reserve')
          command={...meta,type:'emi-payment',plan:plan.id,installment:operation+':actual',funding:[{account:select(f,'account'),amount:sum([principal,interest,fee])}],loanActual:{principal,interest,fee,reserve,next:value(f,'first')}};break
        }
        case 'installment':
          must(plan&&installment,'Choose an installment first.')
          command={...meta,type:'emi-payment',plan:plan.id,installment:installment.id,funding:readFunding(f),...billChoice(f,plan.debt,day)};break
        case 'subscription':
          command={...meta,type:'save',record:{type:'subscription',id:recordId,name:value(f,'title'),amount:amount(f,'amount'),category:select(f,'category'),account:select(f,'account'),next:value(f,'next'),cadence:select(f,'cadence') as Subscription['cadence'],status:select(f,'status') as Subscription['status'],reminder:f.has('reminder')}};break
        case 'holding':
          command={...meta,type:'save',record:{type:'holding',id:recordId,name:value(f,'title'),account:select(f,'account'),invested:amount(f,'invested'),next:optional(f,'next'),expected:optional(f,'expected')?amount(f,'expected'):undefined,cadence:select(f,'cadence') as 'once'|'monthly'|'yearly',note:optional(f,'note'),entry:optional(f,'purchase-id')}};break
        case 'budget': {
          const id='budget:'+value(f,'month')+':'+select(f,'category')
          command={...meta,type:'save',record:{type:'budget',id,month:value(f,'month'),category:select(f,'category'),amount:amount(f,'amount')},...(budget&&budget.id!==id?{replaces:budget.id}:{})};break
        }
        case 'reserve':
          command={...meta,type:'save',record:{type:'reserve',id:recordId,name:value(f,'title'),account:select(f,'account'),amount:amount(f,'amount'),goal:optional(f,'goal')?amount(f,'goal'):undefined}};break
        case 'catalog': {
          const icons=f.getAll('cat-icon'),names=f.getAll('cat-name'),colors=f.getAll('cat-color')
          command={...meta,type:'catalog',categories:f.getAll('cat-id').map((id,i)=>({id:String(id),name:String(names[i]),icon:String(icons[i]),tint:String(colors[i]),archived:f.has('archive-'+id)})),merchant:optional(f,'merchant'),tag:optional(f,'tag')};break
        }
        case 'template':
          command={...meta,type:'save',record:{type:'template',id:recordId,name:value(f,'title'),account:select(f,'account'),category:select(f,'category'),amount:amount(f,'amount'),merchant:optional(f,'merchant'),note:optional(f,'note'),tags:meta.tags}};break
        default: throw new Error('No posting was selected.')
      }
      if(req.action==='correct'){
        must(dup,'Choose the original posting.');must(!attachment,'Original receipts remain in history; attach new evidence after correction.')
        const replacement={...command,id:operation+':corrected',receipt:undefined} as SimpleCommand
        command={...meta,type:'correct',entry:dup.id,replacement,reason:'User corrected posting'}
      }
      await p.ledger.command(command,attachment)
    }catch(err){setProblem(errorText(err));setBusy(false);return}
    finally{release()}
    after(req.kind==='entry'&&mode==='amend'?'Entry details saved':req.kind==='entry'?'Entry recorded':'Saved to your money book')
  }
  function name(initial?:string,caption='Name') { return <Field label={caption} wide><input name="title" autoComplete="off" list={req.kind==='entry'&&mode==='purchase'?'entry-description-suggestions':undefined} placeholder={req.kind==='entry'?'Merchant or description':'Give it a name'} maxLength={100} defaultValue={initial} required/></Field> }
  const showReference=(mandatory=false)=><>
    {!req.purchase?<><Field label={mandatory?'Original purchase':'Linked purchase (optional)'} wide><Picker name="purchase" items={refOptions} required={false} selected={linkedPurchase?.id??''} onPick={id=>setLinkedPurchase(linkable.find(e=>e.id===id))}/></Field>
      <details className="wide form-details"><summary>Use an older entry’s reference <ChevronDown size={15}/></summary><Field label="Entry reference" hint="Copy it from the original entry’s detail view."><input name="purchase-id" data-live="" placeholder="Paste entry reference" value={linkedReference} onChange={event=>setLinkedReference(event.target.value)}/></Field></details></>:
      <p className="notice wide"><Link2 size={16}/> Linked to the selected purchase.</p>}
  </>
  const note=(initial?:string)=><Field label="Note (optional)" wide><textarea name="note" rows={2} placeholder="Anything worth remembering" maxLength={2000} defaultValue={initial}/></Field>
  const category=(initial?:string)=><Field label="Category"><Picker name="category" initial={initial} items={categories}/></Field>
  const cashAccount=(initial?:string)=><Field label="Money account"><Picker name="account" initial={initial} items={accOpts(liquid)}/></Field>
  const project=(initial?:string)=><Field label="Trip or project"><Picker name="project" initial={initial} items={projectOpts} required={false}/></Field>
  const paymentStatement=(card:string,initial?:string)=><Field label="Link statement (optional)" hint="On the day a bill closes, choose that bill if you paid after it closed." wide><Picker key={card} name="statement" initial={initial} items={<>{data.statements.filter(s=>s.card===card).map(s=><option key={s.id} value={s.id}>{s.name} · {dateName(s.close)}</option>)}{data.statements.some(s=>s.card===card)&&<option value={inPrintedBill}>Already in the bill that closed that day</option>}</>} required={false}/></Field>
  const fast=req.kind==='entry'
  const quickType=fast&&['purchase','income','transfer'].includes(mode)
  const useTemplates=quickType&&!req.action&&!req.holding&&!req.subscription&&mode==='purchase'
  let body:ReactNode=null
  switch(req.kind){
    case 'entry': {
      const adjusting=mode==='adjustment'?data.accounts.find(a=>a.id===adjustedAccount):undefined
      const simple=['purchase','income','transfer','refund','cashback','adjustment','lend','borrow','settle-in','settle-out','loan-draw','valuation'].includes(mode)
      const amt=<Amount key={amountSlot(mode)} label={mode==='purchase'?'Full amount (₹)':mode==='valuation'?'Absolute holding value (₹)':mode==='adjustment'?'Signed change (₹)':'Amount (₹)'} name="amount" initial={entryDefault} prominent onValue={changeAmount} inputRef={amountInput} error={amountProblem} suffix={mode==='valuation'?'Enter the confirmed value; only its difference is posted.':mode==='adjustment'?owes(adjusting?.kind)?'Use a minus sign to add to what you owe.':'Use a minus sign to reduce this balance.':undefined}/>
      body=<>
        {!req.subscription&&!req.holding&&!req.action&&!settlement&&!['amend','reversal'].includes(mode)&&<div className="entry-type wide">
          <div className="segmented" role="group" aria-label="Common entry types">{['purchase','income','transfer'].map(k=><button type="button" key={k} aria-pressed={mode===k} onClick={()=>selectMode(k)}>{types[k]}</button>)}</div>
          <EntryTypeMenu types={types} selected={mode} pick={selectMode}/>
        </div>}
        {mode==='reversal'?<p className="notice wide">This adds a separate reversing entry for <strong>{originalEntry?.label??'the selected posting'}</strong>. The original stays visible, marked as reversed. Keep its own date if it never happened. Use the day the money came back if it did.</p>:null}
        <div className="form-grid wide" key={['amend','reversal'].includes(mode)?mode+originalEntry?.id:'entry'}>
          {settlement&&<div className="settlement-preview wide" role="group" aria-label="Linked settlement">
            <div><span className="eyebrow">{settlement.remaining>0?'REIMBURSEMENT':'REPAYMENT'}</span><strong>{settlement.label}</strong><small>{data.accounts.find(a=>a.id===settlement.person)?.name} · {dateName(settlement.day,true)}</small></div>
            <div className="settlement-remaining"><small>Outstanding</small><Money value={Math.abs(settlement.remaining)}/></div>
            <p>The outstanding amount is filled in. Change it for a partial settlement.</p>
          </div>}
          {simple&&amt}
          {useTemplates&&<div className="entry-switches wide"><button type="button" className="button secondary small" onClick={()=>p.open({kind:'batch'})}>Several at once</button>
            {data.templates.length>0&&<div className="pick-template" role="group" aria-label="Quick templates">{data.templates.map(t=><button type="button" key={t.id} className="badge soft" onClick={()=>p.open({...req,template:t.id})}>{t.name}</button>)}</div>}
          </div>}
          {name(mode==='reversal'?'Reversal · '+(originalEntry?.label??'entry'):mode==='amend'?originalEntry?.label:dup?.label??sub?.name??insurance?.name??template?.name??(settlement?((settlement.remaining>0?'Reimbursement · ':'Repayment · ')+settlement.label).slice(0,100):undefined),'Description')}
          {mode==='purchase'&&<datalist id="entry-description-suggestions">{data.catalog.merchants.map(m=><option key={m} value={m}/>)}</datalist>}
          {quickType&&<Field label="Note (optional)" wide><textarea name="note" rows={1} maxLength={2000} placeholder="Anything worth remembering" defaultValue={dup?.note??template?.note}/></Field>}
          {mode!=='amend'&&<EntryWhen label="Date" type="date" name="day" max={p.day} required initial={formDate} onToday={p.todayForAction} onValue={setEntryDay}/>}
          <EntryWhen label="Time" type="time" name="time" required={mode!=='amend'} hint={mode==='amend'?'Leave blank if historical time is unknown.':req.action==='correct'&&!dup?.time?'Original time is unknown; enter the corrected posting’s actual time.':undefined}
            initial={mode==='amend'||mode==='reversal'?originalEntry?.time??(mode==='amend'?'':localTime()):req.action==='correct'?dup?.time??'':localTime()}/>
          {mode==='purchase'&&<>{category(dup?.category??sub?.category??template?.category??(insurance?'other':undefined))}{data.rewardPrograms.some(x=>x.checkout)&&<details className="wide form-details" open={Boolean(samePoints)||undefined}><summary>Points used at checkout <ChevronDown size={15}/></summary><Field label="Redeem from"><select value={rewardCard} onChange={e=>{setRewardCard(e.target.value);setRewardPoints('')}}><option value="">No points redeemed</option>{data.rewardPrograms.filter(x=>x.checkout&&data.accounts.some(a=>a.id===x.card&&!a.archived)).map(x=><option key={x.id} value={x.card}>{x.name} · {data.accounts.find(a=>a.id===x.card)?.name}</option>)}</select></Field>{useReward&&<><p className="caption">{sum(data.rewards.filter(r=>r.card===rewardCard).map(r=>r.points)).toLocaleString('en-IN')} points recorded · {checkoutProgram?.checkout?.points} points = {fmt(checkoutProgram?.checkout?.value??0)}</p><Field label="Points used"><input type="number" min={1} step={1} required value={rewardPoints} onChange={e=>setRewardPoints(e.target.value)}/></Field><div className="notice checkout-breakdown"><div><small>Gross checkout</small><strong>{fmt(visibleAmount??0)}</strong></div><div><small>Points discount</small><strong>{discount===undefined?'—':fmt(discount)}</strong></div><div><small>Net to pay</small><strong>{discount===undefined||fundedAmount===undefined||fundedAmount<0?'Check amounts':fmt(fundedAmount)}</strong></div><small className="checkout-explainer">Split funding and friend shares apply only to this net actual expense.</small></div></>}</details>}{fundedAmount===0&&useReward?<p className="notice wide">Fully covered by points; no payment-account movement.</p>:<FundingRows p={p} mode="purchase" initial={paidBy} prefill={rows.current.purchase??asDraft(sourceFunds)} permitted={[...liquidKinds,'card','loan']} gross={fundedAmount} day={entryDay??formDate} nextBill={req.action==='correct'?dup?.nextCycle:undefined}/>}<details className="wide form-details fast-details" open={req.project||dup?.project||req.person||dup?.shares?.length||rows.current.shares?.length||draft.current.get('project')?.[0]?true:undefined}><summary>Share with friends or link a trip / project <ChevronDown size={15}/></summary><div className="form-grid">{project(req.project??dup?.project)}<ShareRows p={p} person={req.person} prefill={rows.current.shares??asDraft(dup?.shares?.map(s=>({account:s.person,amount:s.amount})))} gross={fundedAmount}/></div></details></>}
          {mode==='transfer'&&<><Field label="From"><Picker name="from" initial={req.account??dup?.legs.find(l=>l.delta<0)?.account} items={accOpts([...liquid,...holders])}/></Field><Field label="To"><Picker name="to" initial={dup?.legs.find(l=>l.delta>0)?.account} items={accOpts([...liquid,...holders])}/></Field></>}
          {mode==='income'&&cashAccount(req.account??dup?.legs.find(l=>!l.account.startsWith('@')&&l.delta>0)?.account)}
          {(mode==='refund'||mode==='cashback')&&<><Field label="Credited to"><select name="account" data-live="" value={cashbackAccount} required onChange={e=>setCashbackAccount(e.target.value)}>{optionBlank}{accOpts([...liquid,...cards])}</select></Field>{showReference(mode==='refund')}{mode==='cashback'&&cards.some(c=>c.id===cashbackAccount)&&<CreditApplication key={cashbackAccount} p={p} card={cashbackAccount}/>}{mode==='refund'&&<>
            {refundPurchase?<div className="wide"><ReadNotice read={refundRead} loading="Reading original purchase shares…" updating="Updating original purchase shares…"/></div>:<p className="caption wide">Choose an original purchase or enter its reference.</p>}
            {displayedClaim&&<><p className="notice wide">The default refund is allocated across remaining original shares. Choose specific owners to change that.</p>
              <label className="check wide"><input type="checkbox" checked={manualRefund} onChange={event=>setRefundOwner({purchase:displayedClaim.id,manual:event.target.checked})}/> Allocate the credit to specific owners</label>
              {manualRefund&&<div className="form-set wide" key={displayedClaim.id}><Amount label={'Your refund'+(claim?' (remaining '+fmt(claim.own-claim.ownRefunded)+')':' (₹)')} name="own-refund" initial={0}/>
                {displayedClaim.shares.map(share=><Amount key={share.person} label={(data.accounts.find(account=>account.id===share.person)?.name??'Friend')+' refundable (₹)'+(claim?' · '+fmt(share.amount-share.refunded):'')} name={'refund-'+share.person} initial={0}/>)}</div>}
              <Field label="Refund category" hint="Blank uses the original category." wide><Picker name="refund-category" required={false} items={categories}/></Field>
            </>}
          </>}</>}
          {mode==='card-payment'&&<><Field label="Credit card"><select name="card" data-live="" value={selectedCard} required onChange={e=>setCard(e.target.value)}>{optionBlank}{accOpts(cards)}</select></Field>{paymentStatement(selectedCard,req.statement)}<FundingRows p={p} mode="payment" permitted={[...liquidKinds,'person']} firstAmount={typedAmount===undefined?undefined:typedMoney(typedAmount)} prefill={rows.current.payment} onTotal={setPaymentTotal}/><details className="wide form-details"><summary>Paid directly by a friend? <ChevronDown size={15}/></summary>{showReference(true)}</details><p className="notice wide">A card payment moves money. It is not another expense.</p></>}
          {(mode==='lend'||mode==='borrow'||mode==='settle-in'||mode==='settle-out')&&<>{settlement?<input type="hidden" name="person" value={settlement.person}/>:<Field label="Person"><Picker name="person" initial={req.person} items={peopleOpts(data.accounts)}/></Field>}{cashAccount(req.account)}{mode.startsWith('settle')&&!settlement&&showReference()}</>}
          {mode==='loan-draw'&&<><Field label="Loan"><Picker name="loan" initial={req.account} items={accOpts(own.filter(a=>a.kind==='loan'))}/></Field>{cashAccount()}</>}
          {(mode==='valuation'||mode==='adjustment')&&<Field label="Account"><Picker name="account" initial={req.account??adjusted?.account} items={accOpts(mode==='valuation'?holders:own)} onPick={setAdjustedAccount}/></Field>}
          {adjusting&&<OwedAfter kind={adjusting.kind} before={adjusting.balance-(req.action==='correct'&&adjusted?.account===adjusting.id?adjusted.delta:0)} change={typedAmount===undefined?entryDefault:typedMoney(typedAmount)}/>}
          {req.action==='correct'&&<><p className="notice wide">The original remains in history. A compensating entry and the corrected posting save atomically.{samePoints?' The points it used are filled in again. Clear them if none were used.':spent?' Its original redeemed points are returned to the recorded reward balance; choose checkout redemption explicitly again if the corrected purchase used points.':''} Linked receipts remain with the original evidence.</p></>}{mode!=='reversal'&&<details className="wide form-details" open={mode==='amend'||undefined}><summary>{quickType?'Merchant, tags & receipt':'Merchant, tags, note & receipt'} <ChevronDown size={15}/></summary><div className="form-grid">
            <Field label="Merchant"><input list="known-merchants" name="merchant" maxLength={100} autoComplete="off" defaultValue={originalEntry?.merchant??dup?.merchant??template?.merchant}/></Field><datalist id="known-merchants">{data.catalog.merchants.map(m=><option key={m} value={m}/>)}</datalist>
            <Field label="Tags, separated by commas"><input name="tags" list="known-tags" maxLength={600} defaultValue={originalEntry?.tags?.join(', ')??dup?.tags?.join(', ')??template?.tags?.join(', ')}/></Field><datalist id="known-tags">{data.catalog.tags.map(t=><option key={t} value={t}/>)}</datalist>
            {!quickType&&note(originalEntry?.note??dup?.note??template?.note)}
            {mode!=='amend'&&req.action!=='correct'&&<label className="receipt-file wide"><Paperclip size={17}/><span>{receiptName||'Attach a local receipt'}<small>JPEG, PNG, WebP, PDF · up to 5 MiB</small></span><input type="file" name="receipt" accept={receiptTypes.join(',')} onChange={e=>setReceiptName(e.target.files?.[0]?.name??'')}/></label>}
          </div></details>}
        </div>
        {needsOriginal&&!original&&<div className="wide"><ReadNotice read={originalRead} loading="Reading original entry…"/></div>}
      </>;break
    }
    case 'account':
      body=<>{name(a?.name)}<Field label="Account type">{a?<input value={accountLabels[a.kind]} disabled/>:<select className="account-kind-select" value={accountKind} onChange={e=>setAccountKind(e.target.value as Kind)}>
        {([['Day-to-day',['bank','wallet','cash']],['Credit & people',['card','loan','person']],['Holdings',['investment','fd','insurance']]] as [string,Kind[]][]).map(([label,kinds])=><optgroup key={label} label={label}>{kinds.map(kind=><option key={kind} value={kind}>{accountLabels[kind]}</option>)}</optgroup>)}
      </select>}</Field>
        {!a?<><Amount label="Opening balance (₹)" name="opening" initial={0} suffix={owes(accountKind)?signHint:accountKind==='person'?'What they owe you. Use a minus sign for what you owe them.':'Use a minus sign if it is overdrawn.'} onValue={setOpeningText} inputRef={amountInput}/>
          <OwedCheck kind={accountKind} value={typedMoney(openingText)} flip={text=>{if(amountInput.current)amountInput.current.value=text;setOpeningText(text)}}/></>:<Field label="Current balance"><input value={fmt(a.balance)} disabled/></Field>}
        <Field label="Institution (optional)"><input name="institution" defaultValue={a?.institution} maxLength={100}/></Field>
        <Field label="Last four digits (optional)"><input name="lastfour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} defaultValue={a?.lastFour}/></Field>
        {accountKind==='card'&&<><Amount label="Credit limit (₹)" name="limit" initial={a?.limit}/><Field label="Typical cycle day"><input name="cycle" type="number" min={1} max={31} defaultValue={a?.cycleDay}/></Field><Field label="Typical due day"><input name="due" type="number" min={1} max={31} defaultValue={a?.dueDay}/></Field></>}
        {a&&<label className="check wide"><input type="checkbox" name="archived" defaultChecked={a.archived}/> Archive account (only when all balances and obligations are resolved)</label>}{!a&&<><Field label="Opening balance date" hint={accountKind==='card'?'To import statements for this card, use the day before the first one starts, with the balance on that day.':undefined}><input type="date" name="day" max={p.day} required defaultValue={formDate}/></Field><Field label="Time"><input type="time" name="time" required defaultValue={localTime()}/></Field></>}
      </>;break
    case 'project':
      body=<>{name(proj?.name)}<Field label="Type"><select name="project-kind" defaultValue={proj?.kind??'trip'}><option value="trip">Trip</option><option value="project">Project</option></select></Field>
        <Field label="Status"><select name="status" defaultValue={proj?.status??'open'}><option value="open">In progress</option><option value="complete">Complete</option></select></Field>
        <Field label="Start date"><input type="date" name="start" defaultValue={proj?.start??formDate} required/></Field><Field label="End date"><input type="date" name="end" defaultValue={proj?.end}/></Field>
        <Amount label="Planned budget (₹)" name="goal" initial={proj?.goal} required={false}/><TintPicker label="Accent color" name="color" initial={proj?.color??'#766589'}/>
        <fieldset className="wide check-grid"><legend>People involved</legend>{data.accounts.filter(a=>a.kind==='person').length?data.accounts.filter(a=>a.kind==='person').map(a=><label className="check" key={a.id}><input type="checkbox" name="people" value={a.id} defaultChecked={proj?.people.includes(a.id)}/>{a.name}</label>):<small>Add people on the Shared money page.</small>}</fieldset>{note(proj?.notes)}</>;break
    case 'statement':
      body=<>{name(statement?.name??'Monthly statement')}<Field label="Card" hint={statement?'To move it to another card, withdraw it and add it there.':undefined}><select value={selectedCard} required disabled={Boolean(statement)} onChange={e=>setCard(e.target.value)}>{optionBlank}{accOpts(cards)}</select></Field>
        <Field label="Period start"><input type="date" name="start" required defaultValue={statement?.start??p.month+'-01'}/></Field>
        <Field label="Closing date"><input type="date" name="close" required defaultValue={statement?.close??formDate} onChange={e=>setClosing(e.target.value)}/></Field>
        <Field label="Due date"><input type="date" name="due" required defaultValue={statement?.due}/></Field>
        <Amount label="Total due (₹)" name="amount" initial={statement?.total}/><Amount label="Minimum due (₹)" name="minimum" initial={statement?.minimum??0}/>
        <label className="check wide"><input type="checkbox" name="rounding" defaultChecked={statement?.rounding}/> Post issuer-confirmed rounding</label>
        <p className="notice wide">Explicit confirmation posts a separate signed paise adjustment up to ₹1 at the closing date. Larger differences remain unreconciled.</p>
        {statement&&<><p className="caption wide">You can correct the dates too. Payments and credits are counted again from the corrected closing date.</p>{closing&&<ClosingDateEffect p={p} bill={statement} closing={closing}/>}<ReleasedFromBill p={p} bill={statement}/><WithdrawStatement p={p} statement={statement} after={after} beginSave={beginSave}/></>}</>;break
    case 'rewards':
      body=<>{name('Points earned','Description')}<Field label="Card"><Picker name="card" initial={req.account} items={accOpts(cards)}/></Field>
        <Field label="Reward event"><select name="reward-kind"><option value="earn">Earned</option><option value="adjust">Manual adjustment</option><option value="expire">Expired</option></select></Field><Field label="Points change" hint="Earned/expired: positive quantity. Adjustment: signed change."><input type="number" name="points" step={1} required/></Field><Field label="Date"><input name="day" type="date" defaultValue={formDate} required/></Field></>;break
    case 'plan':
      body=<>{name()}<Field label="Card or loan"><Picker name="debt" initial={req.account} items={accOpts(own.filter(a=>a.kind==='card'||a.kind==='loan'))}/></Field>
        <Field label="Schedule source"><select value={certainty} onChange={e=>setCertainty(e.target.value as typeof certainty)}><option value="exact">Exact lender schedule</option><option value="estimated">Estimate from totals</option></select></Field>
        {project(req.project)}<Field label="Friend attribution (optional)"><Picker name="person" initial={req.person} required={false} items={peopleOpts(data.accounts)}/></Field>
        <label className="check wide"><input type="checkbox" checked={cardMode} onChange={e=>setCardMode(e.target.checked)}/> Indian credit-card EMI with issuer statement postings</label>
        {showReference(cardMode)}
        {cardMode?<CardFields day={formDate}/>:<><label className="check wide"><input type="checkbox" name="no-cost"/> No-cost label for an existing schedule</label><Amount label="Interest offset / subsidy (₹)" name="subsidy" initial={0} required={false}/></>}
        {certainty==='exact'?<Rows day={formDate} card={cardMode}/>:<>
          <Field label="Installments"><input type="number" name="count" min={1} max={360} defaultValue={6} required/></Field>
          <Field label="First due"><input type="date" name="first" defaultValue={formDate} required/></Field>
          {!cardMode&&<><Amount label="Principal total (₹)" name="principal"/><Amount label="Known interest total (₹)" name="interest" initial={0}/><Amount label="Known fees total (₹)" name="fee" initial={0}/></>}
          <p className="notice wide">This is a forecast, not a payment. Actual lender rows take priority when they post.</p></>}
      </>;break
    case 'card-emi-post':
      body=plan?.cardTerms?<CardPosting plan={plan} row={installment} mode={req.entryKind??'bill'} day={formDate} accounts={data.accounts} statements={data.statements}/>:<p className="notice wide">Choose a card plan first.</p>;break

    case 'loan-revise':
      body=<><p className="notice wide">Monthly reducing-balance estimate only; previously recorded lender payments stay unchanged.</p>
        <Field label="Effective date"><input name="day" type="date" defaultValue={formDate} required/></Field>
        <Field label="Annual interest rate (%)"><input name="apr" type="number" min={0} max={100} step="0.01" defaultValue={plan?.loanTerms?plan.loanTerms.aprBps/100:undefined} required/></Field>
        <Amount label="Current EMI (₹)" name="emi" initial={plan?.loanTerms?.emi??(plan?.installments.find(i=>installmentDue(i))?installmentDue(plan.installments.find(i=>installmentDue(i))!):0)}/>
        <Field label="Remaining months"><input name="months" type="number" min={1} max={360} defaultValue={plan?.loanTerms?.months??Math.max(1,plan?.installments.filter(i=>installmentDue(i)).length??1)} required/></Field>
        <Field label="Next forecast due date"><input name="first" type="date" defaultValue={plan&&nextLoanDue(plan,formDate)} required/></Field>
        <Field label="Recalculate"><select name="loan-mode" defaultValue={plan?.loanTerms?.mode??'tenure'}><option value="tenure">Keep EMI; change tenure</option><option value="emi">Keep term; recalculate EMI</option></select></Field></>;break
    case 'loan-contribution':
      body=<>{name('Family loan contribution','Contributor / description')}{cashAccount()}
        <Amount label="Contribution received (₹)" name="amount"/><Field label="Date"><input name="day" type="date" defaultValue={formDate} required/></Field><Field label="Time"><input name="time" type="time" defaultValue={localTime()} required/></Field>
        {note()}<p className="notice wide">Money actually received is reserved for this loan; it is not personal income and cannot be counted as a repayment until paid to the lender.</p></>;break
    case 'loan-payment':
      body=<>{name('Loan repayment','Description')}{cashAccount()}
        <Amount label="Principal actually paid (₹)" name="principal" initial={0} onValue={principal=>setLoanAmounts(x=>({...x,principal}))}/><Amount label="Interest actually paid (₹)" name="interest" initial={0} onValue={interest=>setLoanAmounts(x=>({...x,interest}))}/><Amount label="Fees actually paid (₹)" name="fee" initial={0}/>
        <Amount label="Of principal, from earmarked contributions (₹)" name="reserve" initial={0}/>
        {plan&&<LoanPaymentDates plan={plan} opened={formDate} instalment={req.schedule} amounts={loanAmounts} time={<Field label="Time"><input name="time" type="time" defaultValue={localTime()} required/></Field>}/>}
        {note()}<p className="notice wide">Enter the lender's confirmed principal, interest and fees. Only principal reduces debt. The remaining forecast is recalculated.</p></>;break
    case 'installment':
      body=<><p className="notice wide"><strong>{plan?.name}</strong>{installment?' · '+dateName(installment.due,true)+' · '+fmt(installmentDue(installment))+' outstanding':''}</p>
        {name(plan?.name?plan.name+' installment':undefined,'Description')}
        <Field label="Date"><input type="date" name="day" defaultValue={formDate} required/></Field><Field label="Time"><input type="time" name="time" defaultValue={localTime()} required/></Field>
        <FundingRows p={p} mode="payment" permitted={[...liquidKinds,'person']} firstAmount={installment?installmentDue(installment):undefined}/>
        {plan&&paymentStatement(plan.debt)}
        <p className="notice wide">Partial payments cover fees, then interest, then principal. Include only the part not already recorded as a separate card payment.</p></>;break
    case 'subscription':
      body=<>{name(sub?.name)}<Amount label="Renewal amount (₹)" name="amount" initial={sub?.amount}/>{category(sub?.category??'tools')}
        <Field label="Payment account"><Picker name="account" initial={sub?.account} items={accOpts([...liquid,...cards])}/></Field>
        <Field label="Next renewal"><input type="date" name="next" required defaultValue={sub?.next??formDate}/></Field>
        <Field label="Cycle"><select name="cadence" defaultValue={sub?.cadence??'monthly'}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></select></Field>
        <Field label="Status"><select name="status" defaultValue={sub?.status??'active'}><option value="active">Active</option><option value="paused">Paused</option><option value="cancelled">Cancelled</option></select></Field>
        <label className="check wide"><input type="checkbox" name="reminder" defaultChecked={sub?.reminder}/> Opt into reminders for this subscription while the app is open</label>
      </>;break
    case 'holding':
      body=<>{name(hold?.name)}<Field label="Holding account"><Picker name="account" initial={hold?.account} items={accOpts(holders)}/></Field>
        <Amount label="Contributed or insured value (₹)" name="invested" initial={hold?.invested??0}/><Field label="Next schedule date"><input type="date" name="next" defaultValue={hold?.next}/></Field>
        <Amount label="Maturity or premium amount (₹)" name="expected" initial={hold?.expected} required={false}/><Field label="Schedule"><select name="cadence" defaultValue={hold?.cadence??'once'}><option value="once">One-time</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></Field>
        <Field label="Linked entry reference (optional)"><input name="purchase-id" defaultValue={hold?.entry}/></Field>{note(hold?.note)}</>;break
    case 'budget':
      body=<><Field label="Budget scope"><Picker name="category" initial={budget?.category} items={<><option value="all">Overall spending</option>{categories}</>}/></Field><Field label="Month"><input name="month" type="month" required defaultValue={budget?.month??p.month}/></Field><Amount label="Spending target (₹)" name="amount" initial={budget?.amount}/>{budget&&<RemoveBudget p={p} budget={budget} after={after} beginSave={beginSave}/>}</>;break
    case 'reserve':
      body=<>{name(reserve?.name)}<Field label="Bank, wallet or cash account"><Picker name="account" initial={reserve?.account} items={accOpts(liquid)}/></Field>
        <Amount label="Amount to set aside (₹)" name="amount" initial={reserve?.amount}/><Amount label="Optional target (₹)" name="goal" initial={reserve?.goal} required={false}/></>;break
    case 'catalog':
      body=<><Categories p={p}/><Field label="Add merchant suggestion"><input name="merchant" maxLength={100}/></Field><Field label="Add tag suggestion"><input name="tag" maxLength={60}/></Field></>;break
    case 'template':
      body=<>{name(template?.name)}{category(template?.category)}<Field label="Payment account"><Picker name="account" initial={template?.account} items={accOpts([...liquid,...cards])}/></Field><Amount label="Typical amount (₹)" name="amount" initial={template?.amount}/>
        <Field label="Merchant"><input name="merchant" defaultValue={template?.merchant}/></Field><Field label="Tags"><input name="tags" defaultValue={template?.tags?.join(', ')}/></Field>{note(template?.note)}</>;break
  }
  const showsSaveAmount=fundedAmount!==undefined&&(mode==='valuation'||(mode==='adjustment'?fundedAmount!==0:fundedAmount>0)||useReward&&fundedAmount===0&&!!visibleAmount)
  const hasKeypad=fast&&['purchase','income','transfer','refund','cashback','adjustment','lend','borrow','settle-in','settle-out','loan-draw','valuation'].includes(mode)
  return <Modal title={title} className={fast?'fast-entry-modal':''} close={close} saving={saving}>
    <form autoComplete="off" ref={formRef} onSubmit={submit} onFocusCapture={e=>{
      const target=e.target as HTMLElement
      if(keypadOpen&&target!==amountInput.current&&(target instanceof HTMLInputElement||target instanceof HTMLSelectElement||target instanceof HTMLTextAreaElement))setKeypadOpen(false)
    }} onInvalidCapture={e=>{
      const input=amountInput.current
      if(fast&&input&&!input.validity.valid){
        e.preventDefault()
        if((e.target as EventTarget)===input){setAmountProblem(input.validationMessage);requestAnimationFrame(()=>{if(input.isConnected)input.focus()})}
        return
      }
      let parent=(e.target as HTMLElement).parentElement
      while(parent){if(parent instanceof HTMLDetailsElement)parent.open=true;parent=parent.parentElement}
    }} className={'entry-form '+(fast?'fast-entry':'')}>
      <div className={fast?'entry-tape':''}>
        <fieldset className="form-grid editor-fields" disabled={saving}>{body}</fieldset>
      </div>
      {fast&&problem&&<p className="notice error" role="alert">{problem}</p>}
      <div className={'modal-foot '+(hasKeypad?'calculator-deck'+(keypadOpen?' keypad-open':' keypad-closed'):fast?'':'form-feedback')}>
        {!fast&&problem&&<div className="notice error" role="alert">{problem}</div>}
        {hasKeypad&&<button type="button" className="button secondary keypad-toggle" disabled={saving} aria-expanded={keypadOpen} aria-controls={keypadId} onClick={()=>setKeypadOpen(!keypadOpen)}><Keyboard size={17} aria-hidden="true"/>{keypadOpen?'Hide keypad':'Show keypad'}</button>}
        {hasKeypad&&<div className="calculator-keys" id={keypadId} role="group" aria-label="Amount keypad">{['1','2','3','4','5','6','7','8','9','.', '0',mode==='adjustment'?'sign':'00','backspace'].map(key=><button key={key} className={'button secondary key-'+(key==='backspace'?'backspace':'digit')} aria-label={key==='backspace'?'Erase last digit':key==='sign'?'Toggle minus sign':key==='.'?'Decimal point':'Digit '+key} type="button" disabled={saving||busy} onClick={()=>amountKey(key)}>{key==='backspace'?<Delete size={19}/>:key==='sign'?'±':key}</button>)}</div>}
        <div className="save-actions"><p><ShieldCheck size={15}/> Stays on this device</p><button type="button" className="button secondary" disabled={saving||busy} onClick={close}>Cancel</button>
        <button type="submit" className="button primary" disabled={saving||busy||sourceBlocked||(useReward&&(discount===undefined||visibleAmount===undefined||discount>visibleAmount))}>{busy?'Saving…':<><Check size={17}/> {req.action==='correct'?'Save correction':fast&&mode!=='amend'&&mode!=='reversal'?showsSaveAmount?'Save '+fmt(fundedAmount):'Record entry':mode==='reversal'?'Record reversal':'Save'}</>}</button></div>
      </div>
    </form>
  </Modal>
}

export function Detail({p,entry,close,beginSave,saving}:{p:ScreenProps;entry:Entry;close:()=>void;beginSave:BeginEditorSave;saving:boolean}) {
  const [problem,setProblem]=useState(''),[copied,setCopied]=useState(false),[busy,setBusy]=useState(false)
  const [removedReceipts,setRemovedReceipts]=useState<string[]>([])
  const cashbackRead=useRead(entry.kind==='purchase'?entry.id:undefined,p.rev,async()=>{
    const [expectation,credits]=await Promise.all([p.ledger.document<CashbackExpectation>('cashback-expectation:'+entry.id),queryEvents(p.ledger,{kind:'cashback',linked:entry.id})])
    return {expectation,actualCredits:credits.items}
  })
  const {expectation,actualCredits=[]}=cashbackRead.value??{}
  const detailRead=useRead(entry.id,p.rev,async()=>{
    const [current,links,amendments,originals,replacements,reversals]=await Promise.all([
      p.ledger.entry(entry.id),p.ledger.related<ReceiptLink>('receipt-link','entry',entry.id),p.ledger.related<Amendment>('amendment','entry',entry.id),
      p.ledger.related<Correction>('correction','original',entry.id),p.ledger.related<Correction>('correction','replacement',entry.id),p.ledger.related<Correction>('correction','reversal',entry.id),
    ])
    must(current,'The entry could not be found.')
    return {current,links,amendments,corrections:[...originals,...replacements,...reversals]}
  })
  // Keep the already open entry on a failed refresh, but never show a receipt
  // whose removal this dialog knows committed.
  const detail=detailRead.value??detailRead.lastValue
  const loadedEntry=detail?.current??entry
  const activeReceipts=entryReceipts(loadedEntry).filter(id=>!removedReceipts.includes(id))
  const current={...loadedEntry,receipt:activeReceipts[0],receipts:activeReceipts}
  const {links=[],amendments=[],corrections=[]}=detail??{}
  const unrefreshedRemoval=removedReceipts.some(id=>!links.some(link=>link.receipt===id&&link.removed))
  const [preview,setPreview]=useState<{id:string;url:string}>(),[remove,setRemove]=useState<string>()
  const removalOperation=useRef<{id:string;attachment:string;day:string}|undefined>(undefined)
  const [linkedEntry,setLinkedEntry]=useState<{id:string;error?:string}>()
  const linkRequest=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>linkRequest.current?.abort(),[])
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url)},[preview])
  const receipt=async(id:string,wantPreview:boolean)=>{
    setProblem('')
    try{
      const attachment=await p.ledger.receipt(id);must(attachment,'No attached receipt could be found.')
      if(wantPreview&&attachment.mime.startsWith('image/'))setPreview({id,url:URL.createObjectURL(new Blob([attachment.bytes],{type:attachment.mime}))})
      else download(new Blob([attachment.bytes],{type:attachment.mime}),attachment.name)
    }catch(error){setProblem(errorText(error))}
  }
  async function removeAttachment(){
    if(!remove)return
    const release=beginSave()
    if(!release)return
    const attachment=remove
    setBusy(true);setProblem('')
    if(removalOperation.current?.attachment!==attachment)removalOperation.current={id:newId(),attachment,day:p.day}
    const operation=removalOperation.current
    try{
      await p.ledger.command({id:operation.id,type:'receipt-remove',entry:current.id,attachment,day:operation.day,label:'Remove receipt'})
    }catch(error){
      setProblem(errorText(error));return
    }finally{release();setBusy(false)}
    removalOperation.current=undefined
    setRemovedReceipts(ids=>[...ids,attachment]);setPreview(undefined);setRemove(undefined)
    // A local read failure cannot undo the successful removal or reuse its id.
    detailRead.again()
  }
  const openEntry=async(id:string)=>{
    linkRequest.current?.abort()
    const request=new AbortController()
    linkRequest.current=request;setLinkedEntry({id})
    try{
      const found=await p.ledger.entry(id);must(found,'The linked entry could not be found.')
      if(!request.signal.aborted){setLinkedEntry(undefined);p.inspect(found)}
    }catch(error){
      if(!request.signal.aborted)setLinkedEntry({id,error:error instanceof Error?error.message:'Could not read the linked entry.'})
    }
  }
  const copy=async()=>{try{await navigator.clipboard.writeText(current.id);setCopied(true)}catch{setProblem('Copy the reference shown below.')}}
  const simple=['purchase','transfer','income','adjustment','valuation'].includes(current.kind)
  const how=voidedAs(current,p.data.voided),active=!how&&current.kind!=='reversal',[deleting,setDeleting]=useState(false)
  return <Modal title={current.label} close={close} className="detail-modal" saving={saving}>
    <fieldset className="entry-detail editor-detail-fields" disabled={saving}><div className="entry-amount"><div><Badge>{entryNames[current.kind]}</Badge><p>{dateName(current.day,true)} · {current.time??'Time not recorded'}</p></div><Money value={current.amount}/></div>
    {how&&<VoidedNote p={p} entry={current} how={how} openEntry={openEntry} beginSave={beginSave}/>}
    {current.note&&<p>{current.note}</p>}
    {current.rewardUse&&<div className="notice">{current.kind==='purchase'?<><strong>Gross checkout {fmt(current.amount+current.rewardUse.value)}</strong><p>Points discount {fmt(current.rewardUse.value)} · {current.rewardUse.points} points</p><p>Net actual checkout {fmt(current.amount)}</p></>:<p>{current.rewardUse.points} points · {fmt(current.rewardUse.value)} converted value</p>}</div>}
    {current.kind==='loan-contribution'&&<p className="notice">Contribution received for {p.data.plans.find(x=>x.id===current.linked)?.name??'the linked loan'}: {fmt(current.amount)} reserved for principal, not personal income.</p>}
    {current.kind==='emi-payment'&&p.data.plans.some(x=>x.id===current.linked&&x.loanTerms)&&(()=>{const plan=p.data.plans.find(x=>x.id===current.linked);const row=current.installment===current.id+':actual'?plan?.installments.find(x=>x.id===current.installment):undefined;return <div className="notice"><strong>Actual loan repayment · {plan?.name}</strong><p>Principal {fmt(current.amount-current.spend)} · Interest and fees {fmt(current.spend)}{row?' ('+fmt(row.paidInterest)+' interest / '+fmt(row.paidFee)+' fees)':''}</p>{current.loanReserve&&<p>Principal funded from earmarked contributions: {fmt(current.loanReserve.amount)}</p>}</div>})()}
    {current.statementCredit&&<p className="notice">Issuer-confirmed application {fmt(current.statementCredit.amount)} to {p.data.statements.find(s=>s.id===current.statementCredit?.id)?.name??'linked statement'}; separate from payment.</p>}
    {current.kind==='cashback'&&current.linked&&<button className="text-button" onClick={()=>openEntry(current.linked!)}>View original purchase</button>}
    {linkedEntry&&<ReadNotice read={{loading:!linkedEntry.error,updating:false,error:linkedEntry.error,again:()=>{if(linkedEntry)openEntry(linkedEntry.id).catch(error=>setProblem(errorText(error)))}}} loading="Reading linked entry…"/>}
    {current.kind==='purchase'&&<section className="receipt-section"><h3>Cashback tracking</h3><ReadNotice read={cashbackRead} loading="Reading cashback tracking…" updating="Updating cashback tracking…"/>{cashbackRead.value&&<><p className="caption">{expectation?.rateBps!==undefined||expectation?.amount!==undefined?('Expected (not posted): '+(expectation.rateBps!==undefined?expectation.rateBps/100+'% ':'')+(expectation.amount!==undefined?fmt(expectation.amount):expectation.rateBps!==undefined?' (approximately '+fmt(Number((BigInt(current.amount)*BigInt(expectation.rateBps)+5000n)/10000n))+')':'')):'No expectation recorded'}</p><h4 className="reward-history-heading">Actual posted cashback</h4>{actualCredits.length===0&&<p className="muted">No actual cashback linked.</p>}{actualCredits.length>0&&<ul className="simple-list">{actualCredits.map(credit=><li key={credit.id}><button className="text-button" onClick={()=>openEntry(credit.id)}>{credit.label} · {dateName(credit.day,true)} · {fmt(credit.amount)}</button></li>)}</ul>}</>}<div className="toolbar inline"><button className="button secondary" onClick={()=>p.open({kind:'cashback-expectation',purchase:current.id})}>Expected cashback</button><button className="button secondary" onClick={()=>p.open({kind:'link-cashback',purchase:current.id})}>Link existing cashback</button></div>{actualCredits.length>=50&&<button className="text-button" onClick={()=>p.navigate('activity',{kind:'cashback',linked:current.id})}>All linked credits</button>}</section>}
    {(current.merchant||current.tags?.length)?<div className="inline-actions">{current.merchant&&<Badge>{current.merchant}</Badge>}{current.tags?.map(t=><Badge key={t}>#{t}</Badge>)}</div>:null}
    <ul className="simple-list"><li><strong>Account movements</strong></li>{current.legs.filter(l=>!l.account.startsWith('@')).map(l=><li key={l.account}><span>{p.data.accounts.find(a=>a.id===l.account)?.name??l.account}</span><Money value={l.delta}/></li>)}
      {current.kind==='purchase'&&<li><strong>Your expense</strong><Money value={current.own}/></li>}</ul>
    {active&&<BillPosition p={p} entry={current} beginSave={beginSave}/>}
    <section className="receipt-section"><div className="form-set-head"><strong>Encrypted receipts</strong><button className="text-button" onClick={()=>p.open({kind:'receipt-add',source:current})}><Plus size={16}/> Add receipt</button></div>
      <ReadNotice read={{...detailRead,error:detailRead.error&&unrefreshedRemoval?'The receipt was removed, but this page could not refresh.':detailRead.error}} loading="Reading entry details…" updating="Updating entry details…"/>
      {activeReceipts.map((id,i)=>{
        const l=links.find(x=>x.receipt===id)
        return <div className="receipt-row" key={id}><Paperclip size={16}/><span>{l?.name??'Receipt '+(i+1)}<small>{l?.size?Math.ceil(l.size/1024)+' KiB · ':''}Encrypted local file</small></span>
          <button className="button small secondary" disabled={busy} onClick={()=>receipt(id,true)}>{l?.mime==='application/pdf'?'Download':'View'}</button>
          <button className="text-button" disabled={busy} onClick={()=>receipt(id,false)}>Save file</button>
          <button className="icon-button" disabled={busy} aria-label={'Remove receipt '+(i+1)} onClick={()=>setRemove(id)}><Trash2 size={16}/></button>
        </div>
      })}
      {!activeReceipts.length&&<p className="muted">No active attachments.</p>}
      {links.filter(l=>l.removed).map(l=><p className="caption" key={l.id}>Removed {l.name??'attachment'} on {dateName(l.removed!,true)}. Encrypted bytes were deleted; the audit record remains.</p>)}
      {remove&&<div className="notice"><div>Remove this attachment from the vault? Its bytes are deleted, and its history stays. <div className="toolbar inline">
        <button className="button small secondary" disabled={busy} onClick={()=>setRemove(undefined)}>Cancel</button><button className="button small primary" disabled={busy} onClick={removeAttachment}>Remove attachment permanently</button>
      </div></div></div>}
      {preview&&activeReceipts.includes(preview.id)&&<div className="receipt-preview"><button type="button" className="text-button" onClick={()=>setPreview(undefined)}>Close preview</button><img src={preview.url} alt="Locally decrypted receipt preview"/></div>}
    </section>
    <div className="toolbar detail-actions">
      {how!=='deleted'&&<button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'amend',purchase:current.id,source:current})}>Edit details</button>}
      {simple&&active&&<><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:current.kind,source:current,action:'correct'})}>Correct posting</button><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:current.kind,source:current,action:'duplicate'})}>Duplicate</button></>}
      {current.kind==='purchase'&&active&&<><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'refund',purchase:current.id})}>Refund</button>
        <button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'cashback',purchase:current.id,account:current.split?.find(x=>p.data.accounts.some(a=>a.id===x.account&&a.kind==='card'))?.account})}>Cashback</button>
        {current.shares?.length?<button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'settle-in',purchase:current.id})}>Settle a share</button>:null}
        {current.split?.some(x=>p.data.accounts.some(a=>a.id===x.account&&['card','loan'].includes(a.kind)))&&<button className="button secondary" onClick={()=>p.open({kind:'plan',purchase:current.id,project:current.project})}>Link EMI</button>}</>}
      {simple&&active&&<button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'reversal',purchase:current.id,source:current})}>Reverse</button>}
      {active&&undoable.has(current.kind)&&<button className="button secondary" onClick={()=>setDeleting(true)}><Trash2 size={16}/> Delete</button>}
      <button className="text-button" onClick={copy}>{copied?'Reference copied':'Copy reference'}</button>
    </div>
    {(corrections.length>0||amendments.length>0)&&<div className="receipt-section"><h3>Audit history</h3>
      {corrections.map(c=><div key={c.id} className="audit-item"><strong>{dateName(c.day,true)}</strong><small>{c.reason}</small><div className="toolbar inline">
        <button className="text-button" onClick={()=>openEntry(c.original)}>Original</button><button className="text-button" onClick={()=>openEntry(c.reversal)}>Compensating entry</button>{c.replacement&&<button className="text-button" onClick={()=>openEntry(c.replacement!)}>Corrected entry</button>}</div></div>)}
      {amendments.map(a=><p key={a.id} className="caption">{dateName(a.day,true)} · Previous description: {a.previous.label}</p>)}
    </div>}
    <small className="entry-reference">Ref. <code>{current.id}</code></small>
    {problem&&<p className="notice error" role="alert">{problem}</p>}</fieldset>
    {deleting&&<DeleteEntry p={p} entry={current} close={()=>setDeleting(false)} beginSave={beginSave}/>}
  </Modal>
}
