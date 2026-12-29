import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight, Check, ChevronDown, CircleAlert, FileText, Link2, ListChecks, RefreshCw } from 'lucide-react'
import { openingMove } from '../domain/statement-reconciliation-work'
import type { LaterOpening, ReviewCandidates, ReviewFlag, ReviewRowProjection, ReviewView } from '../domain/statement-reconciliation-work'
import type { Account, CardComponents, Claim, Command, Entry } from '../domain/model'
import { liquidKinds } from '../domain/model'
import { addMonths, dateName, fmt, newId, parseMoney, sum, today } from '../domain/math'
import {
  cycleKeys, dayDistance, emiParts, inlineKinds, isReviewLink, possibleEmiRow, rowBindings, sourceRow,
} from '../domain/statement-reconciliation'
import type { EmiPart, ReviewAction, ReviewPosting, ReviewRowRef, StatementReviewCommand } from '../domain/statement-reconciliation'
import { issuerNames, unsupportedStatementType } from '../domain/statement-import'
import type { StatementImport, StatementImportRow } from '../domain/statement-import'
import { staleReview } from '../data/repository'
import { Badge, entryNames, errorText, Field, Modal } from './common'
import { StatementEvidence } from './statement-evidence'
import type { ScreenProps } from './types'

const statusNames={staged:'Staged only','in-review':'In review','needs-attention':'Needs attention',reconciled:'Reconciled'}
const rowNames={open:'Unreviewed',deferred:'Deferred',skipped:'Skipped',linked:'Linked',posted:'Posted','movement-changed':'Link needs review'}
const flags:Record<ReviewFlag,string>={
  'source-gaps':'The PDF still has extraction gaps or source warnings.',
  'source-unverified':'The printed figures cannot be independently checked for this layout.',
  'source-difference':'The extracted statement totals disagree with the printed figures.',
  'source-summary-only':'The summary has extra charges without independently mapped transaction lines.',
  'cycle-overlap':'The confirmed dates overlap another bill.',
  'row-date-outside-cycle':'One or more source rows are dated outside the confirmed cycle.',
  'unresolved-rows':'Some source rows are not linked to active movements.',
  'unmatched-ledger':'Some card movements in this cycle are not in the reviewed source.',
  'later-opening':'This card’s opening balance is dated after this cycle began, so it may already include these rows.',
  'prior-balance-difference':'The opening ledger balance differs from the previous balance printed by the issuer.',
  'closing-difference':'The live closing balance differs from the printed total due.',
  'bill-unlinked':'No bill is attached to this review.',
  'bill-changed':'The attached bill was withdrawn or its printed amounts or dates have changed.',
  'bill-rounding-unconfirmed':'The saved bill has an issuer adjustment that has not been confirmed in this review.',
  'bill-conflict':'A bill exists for these dates but its printed amount, minimum or due date differs.',
}
const entryType={purchase:'Purchase',fees:'Standalone fee or interest',payment:'Card payment',refund:'Purchase refund',cashback:'Separate cashback','reward-credit':'Reward points redeemed to card',emi:'Billed EMI'}
const names:Record<EmiPart,string>={principal:'Principal',interest:'Interest',interestGst:'GST on interest',fee:'Fees',feeGst:'GST on fees',adjustment:'Issuer rounding'}
const format=(n?:number)=>n===undefined?'Not available':fmt(n)
const signed=(n:number)=>n>0?'+'+fmt(n):fmt(n)
const day=(x?:string)=>x?dateName(x,true):'Not read'
const number=(id:string)=>id.slice(4)
const charge=(row:StatementImportRow)=>row.direction==='charge'
const blocked=(error:unknown)=>errorText(error)===staleReview
const perPage=12

export function StatementReviewDialog({p,item,cardName,close}:{p:ScreenProps;item:StatementImport;cardName:string;close:()=>void}){
  const [view,setView]=useState<ReviewView>(),[pending,setPending]=useState(false),[stale,setStale]=useState(false),[problem,setProblem]=useState('')
  const [showSource,sourceOpen]=useState(false),[editCycle,setEditCycle]=useState(false),[selected,setSelected]=useState<string>()
  const [filter,setFilter]=useState<'all'|'open'>('all'),[page,setPage]=useState(0)
  const [rowFocus,setRowFocus]=useState<string>()
  const actionId=useRef<StatementReviewCommand|undefined>(undefined),busy=useRef(false)
  const alive=useRef(true),scroller=useRef<HTMLDivElement>(null),formAnchor=useRef<HTMLDivElement>(null)
  const load=async(refresh=false)=>{
    setProblem('');setPending(true)
    try{
      const next=await p.ledger.statementReview(item.id)
      if(alive.current){setView(next);setStale(false);actionId.current=undefined;if(refresh){setSelected(undefined);setRowFocus(undefined);setEditCycle(false)}}
    }catch(err){if(alive.current)setProblem(errorText(err))}
    finally{if(alive.current)setPending(false)}
  }
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false}},[p.ledger,item.id])
  useEffect(()=>{
    let current=true
    if(view&&!busy.current)p.ledger.adapter.revision().then(r=>{if(current&&r!==view.revision)setStale(true)}).catch(()=>{})
    return()=>{current=false}
  },[p.rev,p.ledger,view?.revision])
  useEffect(()=>{
    if(selected&&formAnchor.current)formAnchor.current.querySelector<HTMLElement>('.review-edit-title')?.focus({preventScroll:true})
  },[selected])
  useEffect(()=>{
    if(!selected&&rowFocus){scroller.current?.querySelector<HTMLElement>('[data-review-row="'+rowFocus+'"] button')?.focus({preventScroll:true});setRowFocus(undefined)}
  },[selected,rowFocus,view?.revision])
  async function confirm(action:ReviewAction,notice:string){
    if(!view||busy.current||stale||showSource)return false
    const label='Credit card statement review'
    const earlier=actionId.current
    const next=earlier&&JSON.stringify(earlier.action)===JSON.stringify(action)?earlier:
      {type:'statement-review' as const,id:newId(),day:today(),label,importId:item.id,expectedRevision:view.revision,action}
    actionId.current=next;busy.current=true;setPending(true);setProblem('')
    try{
      await p.ledger.confirmStatement(next)
    }catch(err){
      if(alive.current){setProblem(errorText(err));if(blocked(err))setStale(true);setPending(false)}
      busy.current=false;return false
    }
    if(alive.current){
      setRowFocus(selected);setSelected(undefined);setEditCycle(false);p.saved(notice)
      // The save already committed; report any refresh failure separately.
      try{const fresh=await p.ledger.statementReview(item.id)
        if(alive.current){setView(fresh);setStale(false);actionId.current=undefined}
      }catch{if(alive.current){setStale(true);setProblem('Saved. Refresh this view before confirming another action.')}}
      finally{if(alive.current)setPending(false)}
    }
    busy.current=false
    return true
  }
  // A retry of the same preview reuses its identifier, so it cannot save twice.
  const openingMoveId=useRef<{revision:number;id:string}|undefined>(undefined)
  async function moveOpening(opening:LaterOpening){
    if(!view||busy.current||stale)return
    busy.current=true;setPending(true);setProblem('')
    if(openingMoveId.current?.revision!==view.revision)openingMoveId.current={revision:view.revision,id:openingMove+newId()}
    const {id}=openingMoveId.current!,changes=[...opening.days.map(x=>({day:x.day,amount:-x.amount})),...(opening.before?.amount?[opening.before]:[])]
    try{
      await p.ledger.command({type:'batch',id,expectedRevision:view.revision,day:today(),label:'Move card opening balance',
        postings:changes.map((x,i)=>({type:'adjustment' as const,id:id+':'+i,day:x.day,label:'Opening balance moved before the '+dateName(view.review!.cycle.close,true)+' statement',account:item.card,amount:x.amount}))} satisfies Command)
      p.saved('Opening balance moved before this cycle')
    }catch(err){if(alive.current){setProblem(errorText(err));if(blocked(err))setStale(true);setPending(false)}busy.current=false;return}
    if(alive.current)await load(true)
    busy.current=false
  }
  const closeIfIdle=()=>{if(!busy.current)close()}
  const r=view?.report,cycle=view?.review?.cycle,selectedState=r?.rows.find(row=>row.row===selected)
  const rows=(r?.rows??[]).filter(x=>filter==='all'||['open','movement-changed','deferred','skipped'].includes(x.status))
  const pageAt=Math.max(0,Math.min(page,Math.ceil(rows.length/perPage)-1)),offset=pageAt*perPage
  const movePage=(offset:number)=>{setPage(pageAt+offset);setSelected(undefined);scroller.current?.querySelector<HTMLElement>('#review-transactions')?.focus({preventScroll:true})}
  return <Modal title="Saved statement import" close={closeIfIdle} className="statement-import-dialog statement-review-dialog">
    <div className="entry-form statement-review" ref={scroller}>
      <header className="review-deck">
        <div className="review-deck-context"><span className="eyebrow"><ListChecks size={15}/> STATEMENT REVIEW</span><Badge tone={r?.status==='reconciled'?'green':'amber'}>{r?statusNames[r.status]:'Staged only'}</Badge></div>
        <h3>{issuerNames[item.data.issuer]}</h3>
        <p>{cardName} <span aria-hidden="true">·</span> {cycle?dateName(cycle.start)+' – '+dateName(cycle.close,true):item.data.rows.length+' source rows'}</p>
        <dl className="review-meters">
          <div><dt>Printed total due</dt><dd>{format(item.data.printed.totalDue)}</dd></div>
          <div><dt>Ledger due at close</dt><dd>{r?.ledger?fmt(Math.max(0,-r.ledger.closingSigned)):'Not checked'}</dd></div>
          <div><dt>Left to pay</dt><dd>{r?.bill?.remaining!==undefined?fmt(r.bill.remaining):'Bill not attached'}</dd></div>
        </dl>
      </header>
      <div className="review-data-nav" aria-label="Statement review view">
        <button className={'button small '+(!showSource?'primary':'secondary')} aria-pressed={!showSource} onClick={()=>sourceOpen(false)}>Review ledger</button>
        <button className={'button small '+(showSource?'primary':'secondary')} aria-pressed={showSource} onClick={()=>sourceOpen(true)}><FileText size={15}/> Source PDF evidence</button>
      </div>
      {problem&&<p className="notice error" role="alert">{problem}</p>}
      {stale&&<div className="review-alert" role="status"><p>Another change affected this preview. No new confirmation can use it.</p><button className="button small secondary" disabled={pending} onClick={()=>void load(true)}><RefreshCw size={15}/> Refresh review</button></div>}
      {!view&&!problem&&<p className="caption" role="status">Reading the statement and local ledger…</p>}
      {!view&&problem&&<button className="button secondary" disabled={pending} onClick={()=>void load(true)}>Retry review</button>}
      {showSource?<div className="review-section"><StatementEvidence data={item.data}/>
        <p className="caption">{item.reviewed.issuerRounding===undefined?'No issuer rounding was noted when staging.':'Rounding noted when staging: '+signed(item.reviewed.issuerRounding)+'. A source note does not post an adjustment.'}</p>
      </div>:view&&<>
        {!cycle||editCycle?<CycleForm key={view.revision} view={view} disabled={pending||stale} confirm={confirm} cancel={editCycle?()=>setEditCycle(false):undefined}/>:
          <section className="review-cycle" aria-label="Confirmed cycle">
            <span className="review-step">01</span><div><strong>Billing cycle confirmed</strong><p>{day(cycle.start)} to {day(cycle.close)} · Due {day(cycle.due)}</p></div>
            {view.review&&!view.review.bill&&!view.review.decisions.length&&cycleKeys.some(k=>!item.data.period[k])&&
              <button className="button small secondary" onClick={()=>setEditCycle(true)} disabled={pending||stale}>Edit dates</button>}
          </section>}
        {cycle&&!editCycle&&<>
          {r!.opening&&<OpeningBox key={'opening:'+view.revision} opening={r!.opening} disabled={pending||stale} move={moveOpening}/>}
          <section className="review-section" aria-labelledby="review-transactions">
            <header className="review-section-head"><span className="review-step">02</span><div><h3 tabIndex={-1} id="review-transactions">Review transactions</h3>
              <p aria-live="polite">{r!.matched.rows} of {item.data.rows.length} source rows linked to {r!.matched.movements} active movements</p></div></header>
            <div className="review-progress" role="progressbar" aria-label="Rows linked to the ledger" aria-valuemin={0} aria-valuemax={item.data.rows.length} aria-valuenow={r!.matched.rows}><span style={{width:r!.matched.rows/item.data.rows.length*100+'%'}}/></div>
            <div className="review-data-nav">
              <button className={'button small '+(filter==='all'?'primary':'secondary')} aria-pressed={filter==='all'} onClick={()=>{setFilter('all');setPage(0);setSelected(undefined)}}>All rows</button>
              <button className={'button small '+(filter==='open'?'primary':'secondary')} aria-pressed={filter==='open'} onClick={()=>{setFilter('open');setPage(0);setSelected(undefined)}}>Needs review ({item.data.rows.length-r!.matched.rows})</button>
            </div>
            {!rows.length&&<p className="caption">No rows in this view.</p>}
            <ul className="review-rows">{rows.slice(offset,offset+perPage).map(state=>{
              const source=sourceRow(item,state.row)
              const expanded=selected===state.row
              return <li key={state.row} data-review-row={state.row} className={expanded?'review-row expanded':'review-row'}>
                <button type="button" className="review-row-button" aria-label={'Review row '+number(state.row)+': '+source.description+', '+(charge(source)?'charge ':'credit ')+fmt(source.amount)+', '+rowNames[state.status]} aria-expanded={expanded} onClick={()=>setSelected(expanded?undefined:state.row)}>
                  <span className={'review-direction '+(charge(source)?'charge':'credit')} aria-hidden="true">{charge(source)?<ArrowUpRight size={16}/>:<ArrowDownLeft size={16}/>}</span>
                  <span className="review-row-copy"><strong>{source.description}</strong><small>#{number(state.row)} · {dateName(source.day)} · {rowNames[state.status]}</small></span>
                  <span className="review-row-amount">{charge(source)?'Charge':'Credit'} <strong>{fmt(source.amount)}</strong></span><ChevronDown size={17} className="review-chevron"/>
                </button>
                {expanded&&<div ref={formAnchor} className="review-editor">
                  <RowEditor key={state.row+':'+view.revision} p={p} view={view} row={source} state={selectedState!} disabled={pending||stale} save={confirm}
                    stale={()=>setStale(true)} manual={kind=>{closeIfIdle()
                      if(kind==='emi')p.navigate('plans')
                      else if(kind==='reward-credit')p.open({kind:'reward-credit',account:item.card})
                      else if([ 'purchase','card-payment','refund','cashback'].includes(kind))p.open({kind:'entry',entryKind:kind,account:item.card})
                      else p.navigate('activity')
                    }}/>
                </div>}
              </li>
            })}</ul>
            {rows.length>perPage&&<div className="review-pagination"><button className="button small secondary" onClick={()=>movePage(-1)} disabled={!pageAt}>Previous rows</button><span>{offset+1}–{Math.min(offset+perPage,rows.length)} of {rows.length}</span><button className="button small secondary" onClick={()=>movePage(1)} disabled={offset+perPage>=rows.length}>Next rows</button></div>}
          </section>
          <BillBox key={view.revision} view={view} disabled={pending||stale} save={confirm}/>
        </>}
      </>}
      <div className="form-actions"><button type="button" className="button secondary" disabled={pending} onClick={closeIfIdle}>Done</button></div>
    </div>
  </Modal>
}
type Save=(a:ReviewAction,notice:string)=>Promise<boolean>
function OpeningBox({opening,disabled,move}:{opening:LaterOpening;disabled:boolean;move:(opening:LaterOpening)=>Promise<void>}){
  const [checked,setChecked]=useState(false),{before}=opening
  return <section className="review-section review-opening" aria-labelledby="review-opening-title">
    <header className="review-section-head"><CircleAlert size={18} aria-hidden="true"/><div><h3 id="review-opening-title">Move the opening balance first</h3>
      <p>{opening.days.map(x=>fmt(x.amount)+' on '+day(x.day)).join(', ')}</p></div></header>
    <p>This card was added with its balance on that day, which may already include what this statement printed. Recording these rows as well would count them twice.</p>
    {before?<>
      <p>The card will start at {fmt(before.balance)} on {day(before.day)} instead, the balance before this statement.{before.derived&&' The statement does not print that balance. It is the total due less every row on it.'} Then record every row here, and add anything newer than the statement yourself.</p>
      {!!opening.corrections.length&&<p className="caption">You also corrected this card’s balance on {opening.corrections.map(x=>day(x.day)+' ('+signed(x.delta)+')').join(', ')}. Delete that correction in Activity, because it was measured against the old opening balance.</p>}
      <label className="check"><input type="checkbox" checked={checked} disabled={disabled} onChange={e=>setChecked(e.target.checked)}/> {before.derived?'I checked that this was the balance before the statement.':'I checked the previous balance on the statement.'}</label>
      <button type="button" className="button primary small" disabled={disabled||!checked} onClick={()=>void move(opening)}>Move opening balance</button>
    </>:<p className="caption">The balance before this statement could not be read, or its figures do not add up. In Activity, add two balance corrections: one that cancels the opening balance on its own date, and one dated the day before this cycle with the balance the bank shows.</p>}
  </section>
}
function CycleForm({view,disabled,confirm,cancel}:{view:ReviewView;disabled:boolean;confirm:Save;cancel?:()=>void}){
  const [checked,setChecked]=useState(false)
  const m=view.source.data.period
  const action=(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();if(disabled||!checked)return
    const data=new FormData(e.currentTarget)
    void confirm({type:'cycle',cycle:{start:String(data.get('start')),close:String(data.get('close')),due:String(data.get('due'))}},'Billing cycle confirmed. No money moved.')
  }
  return <section className="review-section"><header className="review-section-head"><span className="review-step">01</span><div><h3>Confirm billing dates</h3>
    <p>Confirm the dates from the original. A generation date is not a closing date.</p></div></header>
    {!!view.review?.origins.length&&<p className="caption">If the dates were wrong, take back any still-active posting created from this source before changing the cycle.</p>}
    {m.statementDate&&<p className="caption">Source generation date: {day(m.statementDate)}. This is kept separately.</p>}
    <form onSubmit={action} className="review-cycle-form">
      <div className="review-date-grid">{cycleKeys.map((k,i)=><Field key={k} label={['Cycle starts','Cycle closes','Payment due date'][i]} hint={m[k]?m.yearDerived?.includes(k)?'Read from source; year derived':'Read from source':'Not read. Enter the issuer’s date.'}>
        <input type="date" name={k} defaultValue={m[k]??view.review?.cycle[k]??''} readOnly={Boolean(m[k])} min="1900-01-01" max={k==='due'?'2199-12-31':today()} required disabled={disabled} onChange={()=>setChecked(false)}/>
      </Field>)}</div>
      <label className="check"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)} disabled={disabled}/> I checked the card and these billing dates against the issuer’s statement.</label>
      <div className="form-actions">{cancel&&<button type="button" className="button secondary" onClick={cancel}>Cancel</button>}<button className="button primary" disabled={!checked||disabled}>Confirm cycle</button></div>
    </form>
  </section>
}
function RowEditor({p,view,row,state,disabled,save,stale,manual}:{p:ScreenProps;view:ReviewView;row:StatementImportRow;state:ReviewRowProjection;disabled:boolean;save:Save;stale:()=>void;manual:(kind:string)=>void}){
  const unsupported=unsupportedStatementType(row)
  const [mode,setMode]=useState<'link'|'post'|'dismiss'>(unsupported?'dismiss':'link'),[candidates,setCandidates]=useState<ReviewCandidates>(),[problem,setProblem]=useState(''),[pick,setPick]=useState('')
  const [accept,setAccept]=useState(false),[loading,setLoading]=useState(true),[group,setGroup]=useState(false)
  const [parts,setParts]=useState<Record<string,EmiPart>>({})
  const [later,setLater]=useState<'defer'|'skip'>('defer'),[reason,setReason]=useState('')
  const r=view.review!,linked=state.decision&&isReviewLink(state.decision)?state.decision:undefined
  const refs:ReviewRowRef[]=group?Object.entries(parts).map(([row,component])=>({row,component})):[{row:row.id}]
  const validGroup=!group||Boolean(parts[row.id]&&refs.length>0&&refs.length<=24)
  const allowed=inlineKinds(row)
  const groupable=possibleEmiRow(row)&&view.source.data.rows.some(x=>x.id!==row.id&&possibleEmiRow(x)&&dayDistance(x.day,row.day)<=7)
  const eligibleParts=(groupable?view.source.data.rows.filter(x=>possibleEmiRow(x)&&dayDistance(x.day,row.day)<=7&&
    !r.decisions.some(d=>isReviewLink(d)&&d.rows.some(ref=>ref.row===x.id))).slice(0,70):[])
  const key=JSON.stringify(refs)
  useEffect(()=>{
    if(linked||disabled||mode!=='link'||!validGroup)return
    let current=true;setCandidates(undefined);setLoading(true);setProblem('')
    p.ledger.statementCandidates(view.source.id,view.revision,refs,group?'emi':undefined).then(value=>{if(current)setCandidates(value)})
      .catch(err=>{if(current){setProblem(errorText(err));if(blocked(err))stale()}})
      .finally(()=>{if(current)setLoading(false)})
    return()=>{current=false}
  },[p.ledger,view.source.id,view.revision,key,group,mode,validGroup,linked?.movement.entry,disabled])
  const active=candidates?.items.find(c=>c.entry.id===pick&&!c.ownedBy&&!c.unavailable)
  const groupAmount=group&&validGroup?sum(refs.map(x=>sourceRow(view.source,x.row).amount)):row.amount
  const reset=(next:'link'|'post'|'dismiss')=>{setMode(next);setAccept(false);setPick('');setProblem('')}
  const manualEntry=(kind:string)=>{manual(kind)}
  return <>
    <h4 className="review-edit-title" tabIndex={-1}>Source row {number(row.id)}</h4>
    <p className="review-source-meta">{day(row.day)}{row.time?' at '+row.time:' · time not printed'}{row.postedDay&&' · Posted '+day(row.postedDay)} · Page {row.page}</p>
    {unsupported&&<div className="notice"><strong>{unsupported==='payment-return'?'Possible reversed card payment':unsupported==='return-fee-credit'?'Possible return fee credit':'Possible cashback or rewards reversal'}</strong>
      <p>{unsupported==='payment-return'?'Check the original card payment and bank account in Activity.':
        unsupported==='return-fee-credit'?'Check the original fee in Activity.':
        'Check the original benefit in Activity or in the related EMI plan.'} This line stays unresolved and will not record a purchase, installment or bank movement.</p>
      <button type="button" className="button small secondary" disabled={disabled} onClick={()=>manual('')}>Open Activity</button></div>}
    {linked?<div className="review-linked">
      {state.changed==='unsupported-type'?<p className="notice">The old posting stays in Activity until you correct it. This line no longer counts as matched.</p>:
        state.changed?<p className="notice">The original movement was {state.changed==='replaced'?'replaced or restored':state.changed==='cancelled'?'taken back':state.changed==='cycle'?'moved to another cycle':'changed'}. Its old link remains in history but no longer counts as matched.</p>:
        <p><Check size={16}/> {linked.mode==='post'?'Posted and linked':'Linked without reposting'} · {day(linked.movement.day)} · {entryNames[linked.movement.kind]}</p>}
      {linked.rows.length>1&&<p className="caption">This is one posting using {linked.rows.length} source rows. Clearing it reopens the whole group.</p>}
      <label className="check"><input type="checkbox" checked={accept} onChange={e=>setAccept(e.target.checked)} disabled={disabled}/> Remove only this review decision. Do not take back or change the journal entry.</label>
      <button className="button small secondary" disabled={disabled||!accept} onClick={()=>void save({type:'clear',row:row.id},'Link cleared. The ledger was not changed.')}>Clear decision</button>
    </div>:<>
      {state.decision&&!isReviewLink(state.decision)&&<div className="review-linked">
        <p className="notice">{rowNames[state.status]}: {state.decision.reason}</p>
        <p className="caption">Clear this saved decision to reopen the row. Its earlier decision stays in the review history; no journal entry will change.</p>
        <button type="button" className="button small secondary" disabled={disabled} onClick={()=>void save({type:'clear',row:row.id},'Review decision cleared. No money moved.')}>Clear decision</button>
      </div>}
      {!unsupported&&<div aria-label="Row decision" className="review-data-nav">
        <button className={'button small '+(mode==='link'?'primary':'secondary')} aria-pressed={mode==='link'} onClick={()=>reset('link')}>Link existing</button>
        <button className={'button small '+(mode==='post'?'primary':'secondary')} aria-pressed={mode==='post'} onClick={()=>reset('post')}>Record new</button>
        <button className={'button small '+(mode==='dismiss'?'primary':'secondary')} aria-pressed={mode==='dismiss'} onClick={()=>reset('dismiss')}>Set aside</button>
      </div>}
      {mode!=='dismiss'&&groupable&&<div className="review-group">
        <label className="check"><input type="checkbox" checked={group} onChange={e=>{setGroup(e.target.checked);setParts({});setPick('');setAccept(false)}} disabled={disabled}/> Group lines for one billed EMI</label>
        {group&&<div className="review-emi-rows" aria-label="Choose actual EMI components">
          <p className="caption">Identify each line’s component from the issuer’s actual bill. Do not use estimates or combine different instalments. You must include this row.</p>
          {eligibleParts.map(candidate=><Field key={candidate.id} label={'#'+number(candidate.id)+' '+candidate.description+' · '+fmt(candidate.amount)}><select value={parts[candidate.id]??''} disabled={disabled} onChange={e=>{const next={...parts};if(e.target.value)next[candidate.id]=e.target.value as EmiPart;else delete next[candidate.id];setParts(next);setPick('');setAccept(false)}}>
            <option value="">Not included</option>{emiParts.map(k=><option value={k} key={k}>{names[k]}</option>)}
          </select></Field>)}
          {validGroup&&<strong>{refs.length} source {refs.length===1?'row':'rows'} · {fmt(groupAmount)} billed</strong>}
        </div>}
      </div>}
      {mode==='link'&&<>
        {problem&&<p className="notice error" role="alert">{problem}</p>}
        {!validGroup?<p className="caption">Select named components, including this row, before matching.</p>:
          loading&&!problem?<p className="caption" role="status">Comparing active card movements…</p>:
          candidates?.status==='none'?<p className="caption">No active card movement with this exact signed amount and a nearby date was found in the confirmed cycle.</p>:
          candidates&&<fieldset className="review-candidates"><legend>{candidates.status==='uncertain'?'Uncertain matches':'Possible match'}</legend>
            <p className="caption">{candidates.status==='uncertain'?'Similar rows, dates or entry types may overlap. Compare the details and choose only if you recognise the movement.':'The amount and card agree. Confirm the context before linking.'}</p>
            {candidates.items.map(c=><label className={'review-candidate '+(c.ownedBy||c.unavailable?'owned':'')} key={c.entry.id}>
              <input type="radio" name="review-candidate" checked={pick===c.entry.id} disabled={disabled||Boolean(c.ownedBy||c.unavailable)} onChange={()=>{setPick(c.entry.id);setAccept(false)}}/>
              <div><strong>{c.entry.label}</strong><small>{entryNames[c.entry.kind]} · {day(c.entry.day)}{c.entry.time?' at '+c.entry.time:' · no time recorded'}</small>
              {c.as==='payment'&&c.entry.kind==='emi-payment'&&c.entry.spend>0&&<small>Card credit only. {fmt(c.entry.spend)} in separate finance costs is not part of this match.</small>}
              <small>{c.ownedBy?'Already used by '+(c.ownedBy.source===view.source.id?'source row '+number(c.ownedBy.row):'a different source'):c.unavailable==='outside-cycle'?'Recorded outside this cycle. Check its billing date in Activity.':c.unavailable==='emi-components'?'The component amounts do not agree with this posting.':c.timeConflict?'Time differs from source':c.exactDate?'Date agrees':c.days+' days from nearest source date'}{c.textContext&&!c.ownedBy&&!c.unavailable?' · related wording':''}</small></div>
              <strong className="review-candidate-amount">{fmt(groupAmount)}</strong>
            </label>)}
            {candidates.total>candidates.items.length&&<p className="caption">Showing {candidates.items.length} of {candidates.total} possible movements. Use Activity to inspect other entries. This list does not prove uniqueness.</p>}
          </fieldset>}
        {active&&<label className="check"><input type="checkbox" checked={accept} onChange={e=>setAccept(e.target.checked)} disabled={disabled}/> I checked that this ledger movement is the one printed on the statement.</label>}
        <div className="form-actions"><button className="button primary" disabled={disabled||!active||!accept} onClick={()=>active&&void save({type:'link',rows:refs,entry:active.entry.id,as:active.as},'Statement row linked. No money moved.')}><Link2 size={16}/> Link selected movement</button></div>
      </>}
      {mode==='post'&&<>{!validGroup?<p className="caption">Select named components, including this row, before posting.</p>:
        <PostForm key={key} p={p} view={view} row={row} refs={refs} types={group?['emi']:allowed} grouped={group} disabled={disabled} save={save} manual={manualEntry}/>}</>}
      {mode==='dismiss'&&<form onSubmit={e=>{e.preventDefault();if(!disabled&&reason.trim())void save({type:'dismiss',row:row.id,mode:later,reason},'Review decision saved. No money moved.')}} className="review-later">
        <Field label="Review decision"><select value={later} disabled={disabled} onChange={e=>setLater(e.target.value as 'defer'|'skip')}><option value="defer">Defer until I have more details</option><option value="skip">Skip this line with a reason</option></select></Field>
        <Field label="Reason"><input maxLength={260} required value={reason} disabled={disabled} onChange={e=>setReason(e.target.value)} placeholder="For example, issuer type is unclear"/></Field>
        <p className="caption">Skipped and deferred rows remain unresolved. Neither action posts or makes a bill reconciled.</p>
        <div className="form-actions"><button className="button primary" disabled={disabled||!reason.trim()}>{later==='defer'?'Defer row':'Skip row'}</button></div>
      </form>}
    </>}
  </>
}
type PurchaseChoice={e:Entry;claim:Claim}
function PostForm({p,view,row,refs,types,grouped,disabled,save,manual}:{p:ScreenProps;view:ReviewView;row:StatementImportRow;refs:ReviewRowRef[];types:ReviewPosting['kind'][];grouped:boolean;disabled:boolean;save:Save;manual:(kind:string)=>void}){
  const [kind,setKind]=useState<ReviewPosting['kind']|''>(''),[accept,setAccept]=useState(false),[error,setError]=useState('')
  const [purchases,setPurchases]=useState<PurchaseChoice[]>([]),[purchase,setPurchase]=useState(''),[plan,setPlan]=useState('')
  const [paidSources,setPaidSources]=useState(1)
  const cycle=view.review!.cycle
  const sourceRows=refs.map(x=>sourceRow(view.source,x.row))
  const shownDates=[...new Set([sourceRows[0].day,sourceRows[0].postedDay])].filter((d):d is string=>Boolean(d&&d>=cycle.start&&d<=cycle.close&&sourceRows.every(r=>r.day===d||r.postedDay===d)))
  const [pickedDate,setDate]=useState(shownDates.length===1?shownDates[0]:'')
  const [pickedTime,setTime]=useState(shownDates.length===1&&shownDates[0]===row.day?row.time??'':'')
  const availableDate=shownDates.includes(pickedDate)?pickedDate:shownDates.length===1?shownDates[0]:''
  const amount=sum(sourceRows.map(r=>r.amount))
  const options=p.data.accounts.filter(a=>!a.archived&&([...liquidKinds,'person'].includes(a.kind)))
  const plans=p.data.plans.filter(x=>x.debt===view.source.card&&x.cardTerms&&x.emiAccount&&!x.closed&&!x.cancelled&&x.installments.some(i=>!i.actual))
  const installments=plans.find(x=>x.id===plan)?.installments.filter(x=>!x.actual)??[]
  const pickedPurchase=purchases.find(x=>x.e.id===purchase)
  const needsPurchase=kind==='refund'||kind==='cashback'||kind==='payment'
  const [addedLater,setAddedLater]=useState<{name:string;day:string}[]>([]),liquid=options.filter(x=>x.kind!=='person')
  useEffect(()=>{
    if(kind!=='payment')return
    let current=true
    Promise.all(liquid.map(async x=>(await p.ledger.movements(x.id,availableDate||row.day,today())).filter(e=>e.kind==='opening').map(e=>({name:x.name,day:e.day}))))
      .then(found=>{if(current)setAddedLater(found.flat())}).catch(()=>{})
    return()=>{current=false}
  },[p.ledger,p.data.accounts,kind,availableDate,row.day])
  useEffect(()=>{
    if(!needsPurchase)return
    let current=true
    const day=availableDate||row.day
    p.ledger.movements(view.source.card,addMonths(day,-6),day).then(async entries=>{
      const when=(e:Entry)=>e.day+(e.time??'')
      const active=entries.filter(e=>e.kind==='purchase'&&!e.hidden&&!e.voided).sort((a,b)=>when(a)<when(b)?1:-1).slice(0,200)
      const choices=(await Promise.all(active.map(async e=>{
        const claim=await p.ledger.document<Claim>(e.id)
        return claim?.type==='claim'&&!claim.reversed?{e,claim}:undefined
      }))).flatMap(x=>x?[x]:[])
      if(current)setPurchases(choices)
    }).catch(e=>{if(current)setError(errorText(e))})
    return()=>{current=false}
  },[p.ledger,needsPurchase,availableDate,view.source.card,view.revision,row.day])
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    if(disabled||!kind||!accept||!availableDate||!pickedTime||!types.includes(kind))return
    const f=new FormData(e.currentTarget),get=(k:string)=>String(f.get(k)??''),money=(k:string)=>parseMoney(get(k)||'0')
    const meta={day:availableDate,time:get('time'),label:get('label')}
    try{
      let posting:ReviewPosting
      if(kind==='purchase')posting={...meta,kind,category:get('category'),...(get('project')?{project:get('project')}:{})}
      else if(kind==='fees')posting={...meta,kind}
      else if(kind==='payment'){
        const funding=Array.from({length:paidSources},(_,i)=>({account:get('fund-account-'+i),amount:money('fund-amount-'+i)}))
        const link=get('purchase')
        posting={...meta,kind,funding,...(link?{purchase:link}:{})}
      }else if(kind==='refund'){
        const shared=pickedPurchase?.claim.shares??[]
        posting={...meta,kind,purchase:get('purchase'),...(shared.length?{allocation:{own:money('own'),shares:shared.map(s=>({person:s.person,amount:money(s.person)}))}}:{})}
      }else if(kind==='cashback')posting={...meta,kind,...(get('purchase')?{purchase:get('purchase')}:{})}
      else if(kind==='reward-credit')posting={...meta,kind,points:Number(get('points'))}
      else posting={...meta,kind,plan,installment:get('installment'),
        ...(!grouped?{components:Object.fromEntries(emiParts.map(k=>[k,money(k)])) as unknown as CardComponents}:{}),
        ...(get('remaining')?{remaining:money('remaining')}:{})}
      setError('')
      void save({type:'post',rows:refs,posting},'Movement posted once and linked to the source.')
    }catch(err){setError(errorText(err))}
  }
  if(!types.length||!shownDates.length)return <div className="notice"><strong>Record this separately if confirmed.</strong>
    <p>{!types.length?'This row’s issuer type is not clear enough to create a new movement here. A credit is not automatically a payment.':'There is no single printed date inside the cycle for these lines.'} Check the original, use the appropriate ledger flow, then link the actual posting.</p>
    <button type="button" className="button small secondary" disabled={disabled} onClick={()=>manual('')}>Open Activity</button></div>
  const accounts=new Map<string,Account>(p.data.accounts.map(a=>[a.id,a]))
  return <form className="review-post-form" onSubmit={submit} onChange={e=>{if(!(e.target instanceof HTMLInputElement&&e.target.name==='confirm-post'))setAccept(false)}}>
    <div className="review-post-summary"><span>New {charge(row)?'charge':'credit'} on this card</span><strong>{fmt(amount)}</strong></div>
    <Field label="Posting type"><select required value={kind} disabled={disabled} onChange={e=>{setKind(e.target.value as ReviewPosting['kind']|'');setPurchase('');setError('')}}><option value="">Choose the confirmed type</option>{types.map(k=><option key={k} value={k}>{entryType[k]}</option>)}</select></Field>
    {kind&&<>
      <Field label="Ledger description"><input name="label" maxLength={100} required defaultValue={row.description.slice(0,100)} disabled={disabled}/></Field>
      <div className="review-date-grid two">
        <Field label="Effective date"><select value={availableDate} required disabled={disabled} onChange={e=>{setDate(e.target.value);setTime(e.target.value===row.day?row.time??'':'')}}><option value="">Choose the printed date</option>{shownDates.map(d=><option value={d} key={d}>{day(d)}</option>)}</select></Field>
        <Field label="Local transaction time" hint={availableDate===row.day&&row.time?'Read from the source. Verify before saving.':'Not provided for this date. Enter the time from your records.'}><input name="time" type="time" required disabled={disabled} value={pickedTime} onChange={e=>setTime(e.target.value)}/></Field>
      </div>
      {kind==='purchase'&&<><Field label="Category"><select name="category" required disabled={disabled} defaultValue=""><option value="">Choose a category</option>{p.data.catalog.categories.filter(x=>!x.archived&&x.id!=='fees').map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        {!!p.data.projects.length&&<Field label="Trip or project"><select name="project" disabled={disabled}><option value="">None</option>{p.data.projects.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
        <p className="caption">This records only the printed card charge. Use manual entry first for split funding, friends’ shares or renewals, then link their card leg.</p></>}
      {kind==='fees'&&<p className="caption">Records a standalone expense in Interest &amp; fees. Do not use this for a component already included in a billed EMI.</p>}
      {kind==='payment'&&<div className="review-pay-sources">
        <p className="caption">Choose the actual sending accounts. A card payment is not another expense. This printed payment is inside this cycle, not a payment after its close.</p>
        {Array.from({length:paidSources},(_,i)=><div key={i} className="review-date-grid two">
          <Field label={'Paid from '+(i+1)}><select name={'fund-account-'+i} required defaultValue="" disabled={disabled}><option value="">Choose the source account</option>{options.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></Field>
          <Field label={'Source amount '+(i+1)+' (₹)'}><input name={'fund-amount-'+i} defaultValue={i===0?(amount/100).toFixed(2):''} inputMode="decimal" required disabled={disabled}/></Field>
        </div>)}
        {!!addedLater.length&&<p className="caption">Added after this payment: {addedLater.map(x=>x.name+' ('+day(x.day)+')').join(', ')}. The opening balance there may already include it. If so, reconcile that account after posting.</p>}
        <div className="review-data-nav">{paidSources<Math.min(options.length,30)&&<button type="button" className="button small secondary" disabled={disabled} onClick={()=>{setPaidSources(n=>n+1);setAccept(false)}}>Add another source</button>}
          {paidSources>1&&<button className="button small secondary" type="button" disabled={disabled} onClick={()=>{setPaidSources(n=>n-1);setAccept(false)}}>Remove last source</button>}</div>
      </div>}
      {needsPurchase&&<><Field label={kind==='refund'?'Original purchase':'Link original purchase (optional)'} hint={kind==='payment'?'Required if a friend paid the card directly.':'Showing recent purchases on this card. Use manual entry for older purchases.'}>
        <select name="purchase" value={purchase} onChange={e=>setPurchase(e.target.value)} required={kind==='refund'} disabled={disabled}><option value="">{kind==='refund'?'Choose the original purchase':'None'}</option>
          {purchases.map(({e})=><option value={e.id} key={e.id}>{day(e.day)} · {e.label} · {fmt(e.amount)}</option>)}
        </select></Field>
        {kind==='refund'&&!!pickedPurchase?.claim.shares.length&&<div className="review-date-grid two">
          <Field label="Your refund share (₹)"><input name="own" required inputMode="decimal" disabled={disabled}/></Field>
          {pickedPurchase.claim.shares.map(s=><Field key={s.person} label={'Refund for '+(accounts.get(s.person)?.name??'friend')+' (₹)'}><input name={s.person} required inputMode="decimal" disabled={disabled}/></Field>)}
        </div>}
      </>}
      {kind==='reward-credit'&&<>
        <Field label="Actual points redeemed"><input type="number" name="points" min="1" max="10000000" step="1" inputMode="numeric" required disabled={disabled}/></Field>
        <p className="caption">The issuer credit must match the configured redemption rate, threshold and available points. A PDF line does not earn or expire points.</p>
      </>}
      {kind==='emi'&&<>
        <Field label="Converted card EMI"><select value={plan} onChange={e=>setPlan(e.target.value)} required disabled={disabled}><option value="">Choose the converted plan</option>{plans.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Installment to post"><select key={plan} name="installment" defaultValue="" required disabled={disabled}><option value="">Choose an unposted installment</option>{installments.map(x=><option value={x.id} key={x.id}>{day(x.due)}</option>)}</select></Field>
        {!grouped?<><p className="caption">Enter the actual split from the issuer. Leave a field blank only if that component was not charged.</p>
          <div className="review-date-grid two">{emiParts.map(k=><Field key={k} label={names[k]+' (₹)'}><input name={k} inputMode="decimal" disabled={disabled} placeholder="0.00"/></Field>)}</div></>:
          <div className="review-group-totals">{refs.length<=24?(()=>{try{const {components}=rowBindings(view.source,refs,'emi');return components&&emiParts.filter(k=>components[k]!==0).map(k=><span key={k}>{names[k]} <b>{fmt(components[k])}</b></span>)}catch{return 'Check the selected components before posting.'}})():null}</div>}
        <Field label="Issuer's remaining principal (₹), if known"><input name="remaining" inputMode="decimal" disabled={disabled}/></Field>
      </>}
      <label className="check"><input type="checkbox" name="confirm-post" checked={accept} onChange={e=>setAccept(e.target.checked)} disabled={disabled}/> I checked the type, date, time and amount. This is not already in the ledger. Post and link this movement.</label>
    </>}
    {error&&<p className="notice error" role="alert">{error}</p>}
    <div className="form-actions"><button type="button" className="button secondary" disabled={disabled} onClick={()=>manual(kind==='payment'?'card-payment':kind==='fees'?'purchase':kind||'')}>{kind==='emi'?'Open EMI plans':kind?'Use manual entry instead':'Open Activity'}</button>
      <button className="button primary" disabled={disabled||!kind||!accept||!availableDate||!pickedTime}>Post {fmt(amount)}</button></div>
  </form>
}
function BillBox({view,disabled,save}:{view:ReviewView;disabled:boolean;save:Save}){
  const [checked,setChecked]=useState(false),[rounding,setRounding]=useState(false),[unlink,setUnlink]=useState(false)
  const r=view.report,bill=r.bill,option=view.billOption
  const can=option&&option.state!=='blocked'&&!view.review?.bill
  const reasons=[...new Set(r.flags.filter(x=>x!=='bill-unlinked'&&!(can&&x==='unresolved-rows'&&option.state==='attach')))]
  const attach=option?.state==='attach'
  const adjust=option?.rounding
  const action=()=>{if(disabled||!checked||!can)return
    const round=rounding&&adjust!==undefined?{rounding:adjust}:{}
    void save(attach?{type:'attach-bill',bill:option.id!,...round}:{type:'record-bill',...round},
      attach?'Existing bill attached. No journal changes.':adjust!==undefined?'Bill recorded with its separately confirmed issuer rounding.':'Bill recorded. No statement movements were reposted.')
  }
  return <section className="review-section review-bill" aria-labelledby="review-bill-title">
    <header className="review-section-head"><span className="review-step">03</span><div><h3 id="review-bill-title">Check the bill</h3><p>Printed amounts are not the balance left to pay.</p></div></header>
    <dl className="review-bill-grid">
      <div><dt>Previous balance (printed)</dt><dd>{format(r.source.printed.previousBalance)}</dd></div>
      <div><dt>Minimum due (printed)</dt><dd>{format(r.source.printed.minimumDue)}</dd></div>
      <div><dt>Payments counted on this bill</dt><dd>{format(bill?.paid)}</dd></div>
      <div><dt>Issuer credits applied</dt><dd>{format(bill?.creditsApplied)}</dd></div>
      {r.ledger?.previousDifference!==undefined&&<div><dt>Previous balance difference</dt><dd>{signed(r.ledger.previousDifference)}</dd></div>}
      {r.ledger?.closingDifference!==undefined&&<div><dt>Closing difference</dt><dd>{signed(r.ledger.closingDifference)}</dd></div>}
      {bill?.roundingApplied!==undefined&&<div><dt>Issuer adjustment posted</dt><dd>{signed(bill.roundingApplied)}</dd></div>}
    </dl>
    {!!reasons.length&&<div className="review-alert"><CircleAlert size={17}/><ul>{reasons.map(x=><li key={x}>{flags[x]}{x==='unmatched-ledger'&&' ('+r.ledger?.unmatched.length+' movements)'}</li>)}</ul></div>}
    {!!r.ledger?.unmatched.length&&<details className="review-extra"><summary>See unmatched ledger movements</summary><ul>{r.ledger.unmatched.slice(0,30).map(e=><li key={e.entry}>{day(e.day)} · {entryNames[e.kind]} · {signed(e.delta)}</li>)}</ul>
      {r.ledger.unmatched.length>30&&<p className="caption">First 30 shown. Review the full cycle in Credit cards.</p>}
    </details>}
    {view.review?.bill?<div className="review-bill-action">
      <p className="caption">{bill?.status==='attached'?'This review is attached to the saved bill. The paid amount and amount left reflect the live ledger.':'Remove this stale association before attaching a different bill.'}</p>
      <label className="check"><input type="checkbox" checked={unlink} disabled={disabled} onChange={e=>setUnlink(e.target.checked)}/> Remove only the association. Keep the bill, postings and rounding in the ledger.</label>
      <button className="button small secondary" disabled={!unlink||disabled} onClick={()=>void save({type:'detach-bill'},'Bill association removed. The saved bill was not changed.')}>Detach bill</button>
    </div>:can?<div className="review-bill-action">
      <p className="caption">{attach?'A bill already exists for this card, cycle and printed amount. Attaching it will not change it.':'Save the printed bill once. Existing rows stay as they are; any subsequent payments remain separate.'}</p>
      {adjust!==undefined&&<label className="check"><input type="checkbox" checked={rounding} disabled={disabled} onChange={e=>{setRounding(e.target.checked);setChecked(false)}}/> I verified that {signed(adjust)} is issuer rounding {attach?'already posted on this bill.':'and want one separate adjustment on the closing date.'}</label>}
      <label className="check"><input type="checkbox" checked={checked} disabled={disabled} onChange={e=>setChecked(e.target.checked)}/> {attach?'Attach this existing bill without changing its amounts or payments.':'I checked the original figures and want to record this bill.'}</label>
      <button className="button primary" disabled={disabled||!checked||!attach&&adjust!==undefined&&!rounding} onClick={action}>{attach?'Attach existing bill':'Record statement bill'}</button>
    </div>:<p className="caption">Nothing will be recorded while there are unexplained differences. Check the rows and the original PDF, or use the existing manual bill flow to record a snapshot without claiming reconciliation.</p>}
  </section>
}
