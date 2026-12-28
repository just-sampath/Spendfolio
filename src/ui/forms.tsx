import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Check, ChevronDown, Link2, Paperclip, Plus, ShieldCheck, Trash2, Users, Wallet } from 'lucide-react'
import type { Account, Attachment, Command, Entry, Funding, Kind, Plan, Project, Subscription } from '../domain/model'
import { holdingKinds, liquidKinds } from '../domain/model'
import { dateName, estimatedSchedule, fmt, installmentDue, must, newId, parseMoney, rupees, sum } from '../domain/math'
import { estimateCardEmi, taxOn } from '../domain/card-emi'
import { CardFields, CardPosting, postingTitles, readActual, readTerms } from './card-fields'
import { MAX_RECEIPT, receiptTypes } from '../data/repository'
import { accountLabels, Badge, download, entryNames, errorText, Field, Modal, Money } from './common'
import type { FormRequest, ScreenProps } from './types'

interface Props { p:ScreenProps; req:FormRequest; close:()=>void; after:(name:string)=>void }
const types:Record<string,string>={
  purchase:'Expense',income:'Income',transfer:'Transfer',refund:'Refund',cashback:'Cashback','card-payment':'Card payment',
  adjustment:'Balance adjustment','lend':'Lend money','borrow':'Borrow money','settle-in':'Receive reimbursement','settle-out':'Repay someone',
  'loan-draw':'Loan draw',valuation:'Valuation change',reversal:'Reverse posting',amend:'Edit entry details',
}
const forms:Record<FormRequest['kind'],string>={entry:'New entry',account:'Account',project:'Trip or project',plan:'Repayment plan',installment:'Record installment payment',statement:'Card statement',rewards:'Reward points',subscription:'Subscription',holding:'Holding schedule',budget:'Monthly budget',reserve:'Money reserve',catalog:'Categories, merchants & tags',template:'Quick template','card-emi-post':'Issuer-confirmed posting'}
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

function Picker({items,name,initial='',required=true,...access}:{items:ReactNode;name:string;initial?:string;required?:boolean;id?:string;'aria-labelledby'?:string;'aria-describedby'?:string}){
  return <select {...access} aria-label={name==='fund-account'?'Funding account':name==='share-person'?'Friend':undefined} name={name} defaultValue={initial} required={required}>{required?optionBlank:<option value="">None</option>}{items}</select>
}
function Amount({label,name,initial,required=true,suffix}:{label:string;name:string;initial?:number;required?:boolean;suffix?:string}) {
  return <Field label={label} hint={suffix}><input name={name} {...moneyProps} defaultValue={opc(initial)} required={required}/></Field>
}
function FundingRows({p,mode,initial,permitted,firstAmount}:{p:ScreenProps;mode:'purchase'|'payment';initial?:string;permitted:Kind[];firstAmount?:number}) {
  const [rows,setRows]=useState([0]);const next=useRef(1)
  return <div className="form-set wide"><div className="form-set-head"><span><Wallet size={17}/> {mode==='purchase'?'Paid with':'Payment sources'}</span>
    {rows.length<12&&<button type="button" className="text-button" onClick={()=>setRows([...rows,next.current++])}><Plus size={15}/> Split funding</button>}</div>
    {rows.map((id,i)=><div className="repeat-row" key={id}>
      <Picker name="fund-account" initial={i===0?initial:''} items={accOpts(p.data.accounts.filter(a=>permitted.includes(a.kind)))}/>
      <input aria-label={'Funding amount '+(i+1)} name="fund-value" {...moneyProps} defaultValue={i===0?opc(firstAmount):''} required={mode==='payment'||rows.length>1}/>
      {i>0&&<button type="button" aria-label={'Remove funding source '+(i+1)} className="icon-button" onClick={()=>setRows(rows.filter(x=>x!==id))}><Trash2 size={16}/></button>}
    </div>)}
    {mode==='purchase'&&rows.length===1&&<small>Leave the funding amount blank to use the full entry amount.</small>}
  </div>
}
function ShareRows({p,person}:{p:ScreenProps;person?:string}) {
  const [rows,setRows]=useState(person?[0]:[]);const next=useRef(1)
  if(!p.data.accounts.some(a=>a.kind==='person'&&!a.archived))return <div className="form-set wide"><div className="form-set-head"><span><Users size={17}/> Shared cost</span></div><small>Add someone under Shared money before assigning a share.</small></div>
  return <div className="form-set wide"><div className="form-set-head"><span><Users size={17}/> Who shares this?</span>
    {rows.length<20&&<button type="button" className="text-button" onClick={()=>setRows([...rows,next.current++])}><Plus size={15}/> Add a friend</button>}</div>
    {rows.map((id,i)=><div className="repeat-row" key={id}><Picker name="share-person" initial={i===0?person:''} items={peopleOpts(p.data.accounts)}/>
      <input aria-label={'Friend share '+(i+1)} name="share-value" required {...moneyProps}/><button aria-label={'Remove friend '+(i+1)} type="button" className="icon-button" onClick={()=>setRows(rows.filter(x=>x!==id))}><Trash2 size={16}/></button></div>)}
    <small>Your share is the total less all amounts assigned to friends.</small>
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
  return <div className="wide edit-categories"><div className="form-set-head"><span>Category names and colors</span><button className="text-button" type="button" onClick={()=>setRows([...rows,{id:newId(),name:'',icon:'dot',tint:'#dbc9e8'}])}><Plus size={17}/> Add category</button></div>
    {rows.map(row=><div className="category-edit" key={row.id}><input type="hidden" name="cat-id" value={row.id}/><input type="hidden" name="cat-icon" value={row.icon}/>
      <input type="color" name="cat-color" aria-label={row.name+' color'} defaultValue={row.tint}/><input name="cat-name" required maxLength={80} aria-label="Category name" defaultValue={row.name}/>
      <label className="check"><input type="checkbox" name={'archive-'+row.id} defaultChecked={row.archived}/> Archive</label>
    </div>)}
  </div>
}

export default function Forms({p,req,close,after}:Props) {
  const {data}=p;const [operation]=useState(newId),[recordId]=useState(()=>req.id??newId())
  const original=data.recent.find(e=>e.id===(req.entryKind==='amend'||req.entryKind==='reversal'?req.purchase:undefined))
  const [originalEntry,setOriginalEntry]=useState<Entry|undefined>(original)
  useEffect(()=>{
    if(original||!req.purchase||!['amend','reversal'].includes(req.entryKind??'')) return
    let alive=true
    p.ledger.entry(req.purchase).then(e=>{if(alive)setOriginalEntry(e)}).catch(()=>{})
    return()=>{alive=false}
  },[original,p.ledger,req.purchase,req.entryKind])
  const [mode,setMode]=useState(req.entryKind??'purchase')
  const [accountKind,setAccountKind]=useState<Kind>((data.accounts.find(a=>a.id===req.id)?.kind??req.entryKind??'bank') as Kind)
  const [cardMode,setCardMode]=useState(false)
  const [certainty,setCertainty]=useState<'estimated'|'exact'>('exact')
  const [selectedCard,setCard]=useState(req.account??'')
  const [problem,setProblem]=useState(''),[busy,setBusy]=useState(false)
  const sending=useRef(false), [receiptName,setReceiptName]=useState('')
  const categories=data.catalog.categories.filter(c=>!c.archived).map(c=><option key={c.id} value={c.id}>{c.name}</option>)
  const a=data.accounts.find(a=>a.id===req.id),proj=data.projects.find(a=>a.id===req.id), sub=data.subscriptions.find(x=>x.id===req.id||x.id===req.subscription)
  const plan=data.plans.find(x=>x.id===req.id), installment=plan?.installments.find(i=>i.id===req.schedule)
  const statement=data.statements.find(x=>x.id===req.id), hold=data.holdings.find(x=>x.id===req.id), budget=data.budgets.find(x=>x.id===req.id)
  const reserve=data.reserves.find(x=>x.id===req.id), template=data.templates.find(x=>x.id===req.id||x.id===req.template)
  const liquid=data.accounts.filter(a=>liquidKinds.includes(a.kind))
  const cards=data.accounts.filter(a=>a.kind==='card')
  const holders=data.accounts.filter(a=>holdingKinds.includes(a.kind))
  const paidBy=req.account??sub?.account??template?.account
  const amountDefault=sub?.amount??template?.amount
  const refOptions=data.recent.filter(e=>e.kind==='purchase').map(e=><option value={e.id} key={e.id}>{dateName(e.day)} · {e.label} · {fmt(e.amount)}</option>)
  const projectOpts=data.projects.map(s=><option value={s.id} key={s.id}>{s.name}</option>)
  const settingForm=req.kind!=='entry'&&req.kind!=='installment'
  const title=req.kind==='card-emi-post'?(postingTitles[req.entryKind??'']??forms[req.kind]):req.kind==='entry'?(req.subscription?'Record renewal':req.entryKind&&(mode==='amend'||mode==='reversal')?types[mode]:'New entry'):req.id&&settingForm?'Edit '+forms[req.kind].toLowerCase():forms[req.kind]
  const formDate=p.demo?p.day:(p.month===p.day.slice(0,7)?p.day:p.month+'-01')

  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();if(sending.current)return
    sending.current=true;setBusy(true);setProblem('')
    try{
      const f=new FormData(e.currentTarget)
      const day=value(f,'day')||formDate
      const entryLabel=value(f,'title')||sub?.name||template?.name||(req.kind==='entry'?types[mode]:forms[req.kind])
      const meta={id:operation,day,label:entryLabel,note:optional(f,'note'),merchant:optional(f,'merchant'),tags:tags(f)}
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
              const gross=amount(f,'amount'), funding=readFunding(f,gross)
              must(sum(funding.map(x=>x.amount))===gross,'Split funding amounts must add up to the full expense.')
              const portions=f.getAll('share-value')
              command={...m,type:'purchase',funding,category:select(f,'category'),project:optional(f,'project'),shares:f.getAll('share-person').map((x,i)=>({person:String(x),amount:parseMoney(String(portions[i]))})),subscription:sub?.id,subscriptionDue:sub?.next};break
            }
            case 'income': case 'refund':case 'cashback':
              command={...m,type:mode,account:select(f,'account'),amount:amount(f,'amount'),purchase:req.purchase??optional(f,'purchase-id')??optional(f,'purchase')};break
            case 'transfer':
              command={...m,type:'transfer',from:select(f,'from'),to:select(f,'to'),amount:amount(f,'amount')};break
            case 'valuation':case 'adjustment':
              command={...m,type:mode,account:select(f,'account'),amount:amount(f,'amount')};break
            case 'card-payment':
              command={...m,type:mode,card:select(f,'card'),funding:readFunding(f),statement:optional(f,'statement'),purchase:req.purchase??optional(f,'purchase-id')??optional(f,'purchase')};break
            case 'lend':case 'borrow':case 'settle-in':case 'settle-out':
              command={...m,type:mode,account:select(f,'account'),person:select(f,'person'),amount:amount(f,'amount'),purchase:mode.startsWith('settle')?(req.purchase??optional(f,'purchase-id')??optional(f,'purchase')):undefined};break
            case 'loan-draw':
              command={...m,type:mode,loan:select(f,'loan'),account:select(f,'account'),amount:amount(f,'amount')};break
            case 'amend':case 'reversal':
              must(req.purchase,'Choose an entry first.');command={...m,type:mode,entry:req.purchase};break
            default: throw new Error('Choose an entry type.')
          } break
        }
        case 'account': {
          const account:Account={type:'account',id:recordId,name:value(f,'title'),kind:accountKind,balance:0,institution:optional(f,'institution'),lastFour:optional(f,'lastfour'),
            limit:accountKind==='card'?amount(f,'limit'):undefined,cycleDay:optional(f,'cycle')?number(f,'cycle'):undefined,dueDay:optional(f,'due')?number(f,'due'):undefined}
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
          command={...meta,type:'reward',card:select(f,'card'),points:number(f,'points')};break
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
        case 'installment':
          must(plan&&installment,'Choose an installment first.')
          command={...meta,type:'emi-payment',plan:plan.id,installment:installment.id,funding:readFunding(f),statement:optional(f,'statement')};break
        case 'subscription':
          command={...meta,type:'save',record:{type:'subscription',id:recordId,name:value(f,'title'),amount:amount(f,'amount'),category:select(f,'category'),account:select(f,'account'),next:value(f,'next'),cadence:select(f,'cadence') as Subscription['cadence'],status:select(f,'status') as Subscription['status'],reminder:f.has('reminder')}};break
        case 'holding':
          command={...meta,type:'save',record:{type:'holding',id:recordId,name:value(f,'title'),account:select(f,'account'),invested:amount(f,'invested'),next:optional(f,'next'),expected:optional(f,'expected')?amount(f,'expected'):undefined,cadence:select(f,'cadence') as 'once'|'monthly'|'yearly',note:optional(f,'note'),entry:optional(f,'purchase-id')}};break
        case 'budget':
          command={...meta,type:'save',record:{type:'budget',id:'budget:'+value(f,'month')+':'+select(f,'category'),month:value(f,'month'),category:select(f,'category'),amount:amount(f,'amount')}};break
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
      await p.ledger.command(command,attachment)
      after(req.kind==='entry'&&mode==='amend'?'Entry details saved':req.kind==='entry'?'Entry recorded':'Saved to your money book')
    }catch(err){setProblem(errorText(err));sending.current=false;setBusy(false)}
  }
  function name(initial?:string,caption='Name') { return <Field label={caption} wide><input name="title" autoComplete="off" placeholder={req.kind==='entry'?'What was it for?':'Give it a name'} maxLength={100} defaultValue={initial} required/></Field> }
  const showReference=(mandatory=false)=><>
    {!req.purchase?<><Field label={mandatory?'Original purchase':'Linked purchase (optional)'} wide><Picker name="purchase" items={refOptions} required={false}/></Field>
      <details className="wide form-details"><summary>Use an older entry’s reference <ChevronDown size={15}/></summary><Field label="Entry reference" hint="Copy it from the original entry’s detail view."><input name="purchase-id" placeholder="Paste entry reference"/></Field></details></>:
      <p className="notice wide"><Link2 size={16}/> Linked to the selected purchase.</p>}
  </>
  const note=(initial?:string)=><Field label="Note (optional)" wide><textarea name="note" rows={2} placeholder="Anything worth remembering" maxLength={2000} defaultValue={initial}/></Field>
  const category=(initial?:string)=><Field label="Category"><Picker name="category" initial={initial} items={categories}/></Field>
  const cashAccount=(initial?:string)=><Field label="Money account"><Picker name="account" initial={initial} items={accOpts(liquid)}/></Field>
  const project=(initial?:string)=><Field label="Trip or project"><Picker name="project" initial={initial} items={projectOpts} required={false}/></Field>
  const paymentStatement=(card:string,initial?:string)=><Field label="Link statement (optional)" wide><Picker key={card} name="statement" initial={initial} items={data.statements.filter(s=>s.card===card).map(s=><option key={s.id} value={s.id}>{s.name} · {dateName(s.close)}</option>)} required={false}/></Field>
  let body:ReactNode
  switch(req.kind){
    case 'entry': {
      const simple=['purchase','income','transfer','refund','cashback','adjustment','lend','borrow','settle-in','settle-out','loan-draw','valuation'].includes(mode)
      const amt=<Amount label={mode==='purchase'?'Full amount (₹)':mode==='adjustment'||mode==='valuation'?'Signed change (₹)':'Amount (₹)'} name="amount" initial={amountDefault} suffix={mode==='valuation'||mode==='adjustment'?'Use a minus sign to reduce this balance.':undefined}/>
      body=<>
        {!req.subscription&&!['amend','reversal'].includes(mode)&&<div className="entry-type wide">
          <div className="segmented" aria-label="Common entry types">{['purchase','income','transfer','card-payment'].map(k=><button type="button" key={k} aria-pressed={mode===k} onClick={()=>setMode(k)}>{types[k]}</button>)}</div>
          <select aria-label="Other entry types" value={['purchase','income','transfer','card-payment'].includes(mode)?'':mode} onChange={e=>{if(e.target.value)setMode(e.target.value)}}>
            <option value="">Other types…</option>{Object.entries(types).filter(([id])=>!['purchase','income','transfer','card-payment','amend','reversal'].includes(id)).map(([id,n])=><option key={id} value={id}>{n}</option>)}
          </select>
        </div>}
        {mode==='reversal'?<p className="notice wide">This adds a separate reversing entry for <strong>{originalEntry?.label??'the selected posting'}</strong>. The original stays visible.</p>:null}
        <div className="form-grid wide" key={mode+(mode==='amend'&&originalEntry?originalEntry.id:'')}>
          {name(mode==='reversal'?'Reversal · '+(originalEntry?.label??'entry'):mode==='amend'?originalEntry?.label:sub?.name??template?.name,'Description')}
          {simple&&amt}
          {mode!=='amend'&&<Field label="Date"><input type="date" name="day" required defaultValue={formDate}/></Field>}
          {mode==='purchase'&&<>{category(sub?.category??template?.category)}{project(req.project)}<FundingRows p={p} mode="purchase" initial={paidBy} permitted={[...liquidKinds,'card','loan']}/><ShareRows p={p} person={req.person}/></>}
          {mode==='transfer'&&<><Field label="From"><Picker name="from" initial={req.account} items={accOpts([...liquid,...holders])}/></Field><Field label="To"><Picker name="to" items={accOpts([...liquid,...holders])}/></Field></>}
          {mode==='income'&&cashAccount(req.account)}
          {(mode==='refund'||mode==='cashback')&&<><Field label="Credited to"><Picker name="account" initial={req.account} items={accOpts([...liquid,...cards])}/></Field>{showReference(mode==='refund')}{mode==='refund'&&<p className="notice wide">The refund is allocated across the remaining original shares, to the paise.</p>}</>}
          {mode==='card-payment'&&<><Field label="Credit card"><select name="card" value={selectedCard} required onChange={e=>setCard(e.target.value)}>{optionBlank}{accOpts(cards)}</select></Field>{paymentStatement(selectedCard,req.statement)}<FundingRows p={p} mode="payment" permitted={[...liquidKinds,'person']}/><details className="wide form-details"><summary>Paid directly by a friend? <ChevronDown size={15}/></summary>{showReference(true)}</details><p className="notice wide">A card payment moves money. It is not another expense.</p></>}
          {(mode==='lend'||mode==='borrow'||mode==='settle-in'||mode==='settle-out')&&<><Field label="Person"><Picker name="person" initial={req.person} items={peopleOpts(data.accounts)}/></Field>{cashAccount(req.account)}{mode.startsWith('settle')&&showReference()}</>}
          {mode==='loan-draw'&&<><Field label="Loan"><Picker name="loan" initial={req.account} items={accOpts(data.accounts.filter(a=>a.kind==='loan'))}/></Field>{cashAccount()}</>}
          {(mode==='valuation'||mode==='adjustment')&&<Field label="Account"><Picker name="account" initial={req.account} items={accOpts(mode==='valuation'?holders:data.accounts)}/></Field>}
          {mode!=='reversal'&&<details className="wide form-details" open={mode==='amend'||undefined}><summary>Merchant, tags, note &amp; receipt <ChevronDown size={15}/></summary><div className="form-grid">
            <Field label="Merchant"><input list="known-merchants" name="merchant" maxLength={100} autoComplete="off" defaultValue={originalEntry?.merchant??template?.merchant}/><datalist id="known-merchants">{data.catalog.merchants.map(m=><option key={m} value={m}/>)}</datalist></Field>
            <Field label="Tags, separated by commas"><input name="tags" list="known-tags" maxLength={600} defaultValue={originalEntry?.tags?.join(', ')??template?.tags?.join(', ')}/><datalist id="known-tags">{data.catalog.tags.map(t=><option key={t} value={t}/>)}</datalist></Field>
            {note(originalEntry?.note??template?.note)}
            {mode!=='amend'&&<label className="receipt-file wide"><Paperclip size={17}/><span>{receiptName||'Attach a local receipt'}<small>JPEG, PNG, WebP, PDF · up to 5 MiB</small></span><input type="file" name="receipt" accept={receiptTypes.join(',')} onChange={e=>setReceiptName(e.target.files?.[0]?.name??'')}/></label>}
          </div></details>}
        </div>
        {mode==='amend'&&!originalEntry&&<p role="status">Reading original entry…</p>}
      </>;break
    }
    case 'account':
      body=<>{name(a?.name)}<Field label="Account type">{a?<input value={accountLabels[a.kind]} disabled/>:<select value={accountKind} onChange={e=>setAccountKind(e.target.value as Kind)}>{Object.entries(accountLabels).map(([id,n])=><option key={id} value={id}>{n}</option>)}</select>}</Field>
        {!a?<Amount label="Opening balance (₹)" name="opening" initial={0} suffix="Enter money owed as a negative balance."/>:<Field label="Current balance"><input value={fmt(a.balance,true)} disabled/></Field>}
        <Field label="Institution (optional)"><input name="institution" defaultValue={a?.institution} maxLength={100}/></Field>
        <Field label="Last four digits (optional)"><input name="lastfour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} defaultValue={a?.lastFour}/></Field>
        {accountKind==='card'&&<><Amount label="Credit limit (₹)" name="limit" initial={a?.limit}/><Field label="Typical cycle day"><input name="cycle" type="number" min={1} max={31} defaultValue={a?.cycleDay}/></Field><Field label="Typical due day"><input name="due" type="number" min={1} max={31} defaultValue={a?.dueDay}/></Field></>}
        {!a&&<Field label="Opening balance date"><input type="date" name="day" required defaultValue={formDate}/></Field>}
      </>;break
    case 'project':
      body=<>{name(proj?.name)}<Field label="Type"><select name="project-kind" defaultValue={proj?.kind??'trip'}><option value="trip">Trip</option><option value="project">Project</option></select></Field>
        <Field label="Status"><select name="status" defaultValue={proj?.status??'open'}><option value="open">In progress</option><option value="complete">Complete</option></select></Field>
        <Field label="Start date"><input type="date" name="start" defaultValue={proj?.start??formDate} required/></Field><Field label="End date"><input type="date" name="end" defaultValue={proj?.end}/></Field>
        <Amount label="Planned budget (₹)" name="goal" initial={proj?.goal} required={false}/><Field label="Accent color"><input type="color" name="color" defaultValue={proj?.color??'#766589'}/></Field>
        <fieldset className="wide check-grid"><legend>People involved</legend>{data.accounts.filter(a=>a.kind==='person').length?data.accounts.filter(a=>a.kind==='person').map(a=><label className="check" key={a.id}><input type="checkbox" name="people" value={a.id} defaultChecked={proj?.people.includes(a.id)}/>{a.name}</label>):<small>Add people on the Shared money page.</small>}</fieldset>{note(proj?.notes)}</>;break
    case 'statement':
      body=<>{name(statement?.name??'Monthly statement')}<Field label="Card"><select value={selectedCard} required onChange={e=>setCard(e.target.value)}>{optionBlank}{accOpts(cards)}</select></Field>
        <Field label="Period start"><input type="date" name="start" required defaultValue={statement?.start??p.month+'-01'}/></Field>
        <Field label="Closing date"><input type="date" name="close" required defaultValue={statement?.close??formDate}/></Field>
        <Field label="Due date"><input type="date" name="due" required defaultValue={statement?.due}/></Field>
        <Amount label="Total due (₹)" name="amount" initial={statement?.total}/><Amount label="Minimum due (₹)" name="minimum" initial={statement?.minimum??0}/>
        <label className="check wide"><input type="checkbox" name="rounding" defaultChecked={statement?.rounding}/> Issuer confirmed paise rounding</label>
        <p className="notice wide">Confirmation only reconciles a difference up to ₹1. The issuer total is still kept exactly as entered.</p></>;break
    case 'rewards':
      body=<>{name('Points earned','Description')}<Field label="Card"><Picker name="card" initial={req.account} items={accOpts(cards)}/></Field>
        <Field label="Points change" hint="Use a minus sign for redeemed or expired points."><input type="number" name="points" step={1} required/></Field><Field label="Date"><input name="day" type="date" defaultValue={formDate} required/></Field></>;break
    case 'plan':
      body=<>{name()}<Field label="Card or loan"><Picker name="debt" initial={req.account} items={accOpts(data.accounts.filter(a=>a.kind==='card'||a.kind==='loan'))}/></Field>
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

    case 'installment':
      body=<><p className="notice wide"><strong>{plan?.name}</strong>{installment?' · '+dateName(installment.due,true)+' · '+fmt(installmentDue(installment),true)+' outstanding':''}</p>
        {name(plan?.name?plan.name+' installment':undefined,'Description')}
        <Field label="Date"><input type="date" name="day" defaultValue={formDate} required/></Field>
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
      body=<>{category(budget?.category)}<Field label="Month"><input name="month" type="month" required defaultValue={budget?.month??p.month}/></Field><Amount label="Spending target (₹)" name="amount" initial={budget?.amount}/></>;break
    case 'reserve':
      body=<>{name(reserve?.name)}<Field label="Bank, wallet or cash account"><Picker name="account" initial={reserve?.account} items={accOpts(liquid)}/></Field>
        <Amount label="Amount to set aside (₹)" name="amount" initial={reserve?.amount}/><Amount label="Optional target (₹)" name="goal" initial={reserve?.goal} required={false}/></>;break
    case 'catalog':
      body=<><Categories p={p}/><Field label="Add merchant suggestion"><input name="merchant" maxLength={100}/></Field><Field label="Add tag suggestion"><input name="tag" maxLength={60}/></Field></>;break
    case 'template':
      body=<>{name(template?.name)}{category(template?.category)}<Field label="Payment account"><Picker name="account" initial={template?.account} items={accOpts([...liquid,...cards])}/></Field><Amount label="Typical amount (₹)" name="amount" initial={template?.amount}/>
        <Field label="Merchant"><input name="merchant" defaultValue={template?.merchant}/></Field><Field label="Tags"><input name="tags" defaultValue={template?.tags?.join(', ')}/></Field>{note(template?.note)}</>;break
  }
  return <Modal title={title} close={()=>{if(!sending.current)close()}}>
    <form onSubmit={submit} className="entry-form">
      {req.kind==='entry'&&!['amend','reversal'].includes(mode)&&data.templates.length>0&&!req.template&&mode==='purchase'&&!req.subscription&&
        <div className="pick-template"><span>Quick templates</span>{data.templates.map(t=><button type="button" key={t.id} className="badge soft" onClick={()=>p.open({...req,template:t.id})}>{t.name}</button>)}</div>}
      <div className="form-grid">{body}</div>
      {problem&&<p className="notice error" role="alert">{problem}</p>}
      <div className="modal-foot"><p><ShieldCheck size={15}/> Stays on this device</p><button type="button" className="button secondary" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy||(mode==='amend'&&!originalEntry)}>{busy?'Saving…':<><Check size={17}/> {req.kind==='entry'&&mode!=='amend'&&mode!=='reversal'?'Record entry':mode==='reversal'?'Record reversal':'Save'}</>}</button></div>
    </form>
  </Modal>
}

export function Detail({p,entry,close}:{p:ScreenProps;entry:Entry;close:()=>void}) {
  const [problem,setProblem]=useState(''),[copied,setCopied]=useState(false)
  const attach=async()=>{
    setProblem('')
    try{const r=entry.receipt?await p.ledger.receipt(entry.receipt):undefined;must(r,'No attached receipt could be found.');download(new Blob([r.bytes],{type:r.mime}),r.name)}
    catch(e){setProblem(errorText(e))}
  }
  const copy=async()=>{try{await navigator.clipboard.writeText(entry.id);setCopied(true)}catch{setProblem('Copy the reference shown below.')}}
  return <Modal title={entry.label} close={close} className="detail-modal">
    <div className="entry-detail"><div className="entry-amount"><div><Badge>{entryNames[entry.kind]}</Badge><p>{dateName(entry.day,true)}</p></div><Money value={entry.amount} precise/></div>
    {entry.note&&<p>{entry.note}</p>}
    {(entry.merchant||entry.tags?.length)?<div className="inline-actions">{entry.merchant&&<Badge>{entry.merchant}</Badge>}{entry.tags?.map(t=><Badge key={t}>#{t}</Badge>)}</div>:null}
    <ul className="simple-list"><li><strong>Account movements</strong></li>{entry.legs.filter(l=>!l.account.startsWith('@')).map(l=><li key={l.account}><span>{p.data.accounts.find(a=>a.id===l.account)?.name??l.account}</span><Money value={l.delta} precise/></li>)}
      {entry.kind==='purchase'&&<li><strong>Your expense</strong><Money value={entry.own} precise/></li>}</ul>
    {entry.receipt&&<button className="button secondary" onClick={attach}><Paperclip size={16}/> Download local receipt</button>}
    <div className="toolbar detail-actions">
      <button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'amend',purchase:entry.id})}>Edit details</button>
      {entry.kind==='purchase'&&<><button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'refund',purchase:entry.id})}>Refund</button>
        <button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'cashback',purchase:entry.id})}>Cashback</button>
        {entry.shares?.length?<button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'settle-in',purchase:entry.id})}>Settle a share</button>:null}
        {entry.split?.some(x=>p.data.accounts.some(a=>a.id===x.account&&['card','loan'].includes(a.kind)))&&<button className="button secondary" onClick={()=>p.open({kind:'plan',purchase:entry.id,project:entry.project})}>Link EMI</button>}</>}
      {['transfer','income','adjustment','valuation'].includes(entry.kind)&&<button className="button secondary" onClick={()=>p.open({kind:'entry',entryKind:'reversal',purchase:entry.id})}>Reverse</button>}
      <button className="text-button" onClick={copy}>{copied?'Reference copied':'Copy reference'}</button>
    </div>
    <small className="entry-reference">Ref. <code>{entry.id}</code></small>
    {problem&&<p className="notice error" role="alert">{problem}</p>}</div>
  </Modal>
}
