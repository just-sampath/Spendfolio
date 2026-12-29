import type { ActualBill, CardComponents, Command, Day, Entry, EventKind, Funding, Id, Paise, Reader, Statement } from './model'
import { billTotal } from './card-emi'
import { integer, key, label, money, must, sum, validDay, validTime } from './math'
import { assessStatementImport, issuerNames, specialStatementRow, unsupportedStatementType } from './statement-import'
import type { StatementImport, StatementImportRow } from './statement-import'
import { cardDelta, paidCard } from './statements'

/** Separate from the immutable imported document. All edits are reconstructed
 * from the canonical operations on restore. A link alone never moves money. */
export const reviewVersion=1 as const
export const reviewId=(id:Id)=>'card-review:'+id
export interface ReviewCycle { start:Day; close:Day; due:Day }
export const cycleKeys=['start','close','due'] as const
export const emiParts=['principal','interest','interestGst','fee','feeGst','adjustment'] as const
export type EmiPart=typeof emiParts[number]
export interface ReviewRowRef { row:Id; component?:EmiPart }
export const reviewKinds=['purchase','payment','refund','cashback','fees','reward-credit','emi','emi-conversion','emi-offset'] as const
export type ReviewKind=typeof reviewKinds[number]
export interface ReviewMovement { entry:Id; day:Day; kind:EventKind; delta:Paise }
export type ReviewLink={mode:'link'|'post';rows:ReviewRowRef[];as:ReviewKind;movement:ReviewMovement;operation:Id;on:Day}
export type ReviewDismissal={mode:'defer'|'skip';rows:[ReviewRowRef];reason:string;operation:Id;on:Day}
export type ReviewDecision=ReviewLink|ReviewDismissal
export interface ReviewBill { id:Id; mode:'attach'|'record'; total:Paise; minimum:Paise; rounding?:Paise; operation:Id; on:Day }
export interface StatementReconciliation {
  type:'statement-reconciliation'; version:1; id:Id; source:Id; card:Id
  cycle:ReviewCycle
  decisions:ReviewDecision[]
  /** Even after clearing a decision, an active posting we created must not be
   * replaced with a second new movement for the same row. */
  origins:{entry:Id;rows:Id[]}[]
  bill?:ReviewBill
  operation:Id; updatedOn:Day
}
/** A cycle confirmation and an explicit clear are no-impact audit steps.
 * Decisions must all be cleared; source-created postings (even cancelled
 * ones) remain in origins, and recorded bills are checked separately. */
export function canDiscardStatementReview(review:StatementReconciliation|undefined,last?:Command){
  return !review||(!review.decisions.length&&!review.origins.length&&!review.bill&&last?.type==='statement-review'&&
    last.id===review.operation&&last.importId===review.source&&last.day===review.updatedOn&&
    (last.action.type==='cycle'||last.action.type==='clear'))
}
export async function reviewCreatedBill(r:Pick<Reader,'recorded'>,source:Id,bills:readonly Pick<Statement,'id'>[]){
  for(const bill of bills)if(bill.id.endsWith(':bill')){
    const origin=await r.recorded?.(bill.id.slice(0,-':bill'.length))
    if(origin?.type==='statement-review'&&origin.importId===source&&origin.action.type==='record-bill')return true
  }
  return false
}
/** A retired source retains its confirmation record but does not own a cycle. */
export function activeStatementReviews(reviews:readonly StatementReconciliation[],imports:readonly StatementImport[]){
  const active=new Set(imports.filter(s=>!s.discarded).map(s=>s.id))
  return reviews.filter(r=>active.has(r.source))
}
interface PostingMeta { day:Day; time:string; label:string }
export type ReviewPosting=PostingMeta&(
  | {kind:'purchase';category:Id;project?:Id;shares?:{person:Id;amount:Paise}[]}
  | {kind:'fees'}
  | {kind:'payment';funding:Funding[];purchase?:Id}
  | {kind:'refund';purchase:Id;allocation?:{own:Paise;shares:{person:Id;amount:Paise}[]}}
  | {kind:'cashback';purchase?:Id}
  | {kind:'reward-credit';points:number}
  | {kind:'emi';plan:Id;installment:Id;components?:CardComponents;remaining?:Paise}
)
export type ReviewAction=
  | {type:'cycle';cycle:ReviewCycle}
  | {type:'dismiss';row:Id;mode:'defer'|'skip';reason:string}
  | {type:'clear';row:Id}
  | {type:'link';rows:ReviewRowRef[];entry:Id;as:ReviewKind}
  | {type:'post';rows:ReviewRowRef[];posting:ReviewPosting}
  | {type:'attach-bill';bill:Id;rounding?:Paise}
  | {type:'record-bill';rounding?:Paise}
  | {type:'detach-bill'}
export interface StatementReviewCommand {
  type:'statement-review';id:Id;day:Day;label:string;importId:Id;expectedRevision:number;action:ReviewAction
}

const exact=(o:unknown,fields:readonly string[])=>must(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>fields.includes(k)),'Invalid statement review fields.')
export const signedRow=(row:StatementImportRow)=>row.direction==='credit'?row.amount:-row.amount
const rowOrder=(id:Id)=>Number(id.slice(4))
export function sourceRow(source:StatementImport,id:Id){
  const row=source.data.rows[rowOrder(id)-1]
  must(row&&row.id===id,'That row is not in this source statement.');return row
}
export const isReviewLink=(d:ReviewDecision):d is ReviewLink=>d.mode==='link'||d.mode==='post'
export const unsupportedRows=(source:StatementImport,refs:readonly ReviewRowRef[])=>
  refs.map(ref=>unsupportedStatementType(sourceRow(source,ref.row))).find(Boolean)
export function allowsReviewKind(row:StatementImportRow,as:ReviewKind){
  const special=specialStatementRow(row)
  return !special||special.type==='standalone-return-fee'&&as==='fees'
}
const unreviewableMessage={
  'payment-return':'A reversed card payment cannot be recorded or matched here. Check the original repayment in Activity.',
  'benefit-reversal':'An issuer benefit reversal cannot be recorded or matched here. Check the original cashback or rewards in Activity.',
  'return-fee-credit':'A credited return fee cannot be recorded or matched here. Check the original fee in Activity.',
}
export function requireSupportedRows(source:StatementImport,refs:readonly ReviewRowRef[],as:ReviewKind){
  const type=unsupportedRows(source,refs)
  if(type)must(false,unreviewableMessage[type])
  must(refs.every(ref=>allowsReviewKind(sourceRow(source,ref.row),as)),'A separate payment return fee must match a standalone Interest & fees expense.')
}
export function validateReviewCycle(source:StatementImport,cycle:ReviewCycle,confirmed:Day){
  exact(cycle,cycleKeys)
  must(validDay(cycle.start)<=validDay(cycle.close)&&cycle.close<=validDay(cycle.due)&&cycle.close<=confirmed,'Confirm the actual start, close and due dates. A statement must have closed.')
  must(!source.data.issues.some(i=>i.code==='period-conflict'),'The source has conflicting billing dates. Check the original and use the manual bill workflow.')
  for(const k of cycleKeys)must(!source.data.period[k]||source.data.period[k]===cycle[k],'Use the source date where it is known. Resolve conflicting evidence with the original issuer statement.')
  must(!source.data.period.statementDate||source.data.period.statementDate<=cycle.due,'The printed generation date is later than the due date. Check the source.')
}
export const sameCycle=(a:ReviewCycle,b:ReviewCycle)=>cycleKeys.every(k=>a[k]===b[k])
export const overlaps=(a:Pick<ReviewCycle,'start'|'close'>,b:Pick<ReviewCycle,'start'|'close'>)=>a.start<=b.close&&b.start<=a.close
export function reviewPrinted(source:StatementImport){
  const {totalDue:total,minimumDue:minimum}=source.data.printed
  return total!==undefined&&minimum!==undefined&&total>=0&&minimum>=0&&minimum<=total?{total,minimum}:undefined
}
const roundingValue=(value:Paise|undefined)=>{if(value!==undefined)must(integer(value,100)!==0,'Only an exact non-zero issuer rounding difference up to ₹1 may be recorded.')}
const rowInDirection=(as:ReviewKind,row:StatementImportRow)=>
  as==='emi-offset'||(['purchase','fees','emi'].includes(as)?row.direction==='charge':row.direction==='credit')
const isEmiText=(text:string)=>/\b(?:EMI|EML|INT\s+NBR|instal+l?ment|loan\s+(?:principal|interest|fee)|foreclos(?:ure|ed))\b/i.test(text)
const isSpecialCharge=(text:string)=>/\b(?:cash\s+(?:advance|withdrawal)|card\s+to\s+bank|foreclos(?:ure|ed)|emi\s+conversion)\b/i.test(text)
export const isRewardCreditText=(text:string)=>/\b(?:reward\s+(?:points|redemption)|points\s+(?:redemption|redeemed)|redeemed\s+(?:reward\s+)?points)\b/i.test(text)
// The original shape checks remain frozen for authenticated operation replay.
const recordedEmiRow=(row:StatementImportRow)=>row.direction==='charge'&&(row.kind==='emi'||row.kind==='fees'||row.kind==='other-charge'||isEmiText(row.description))
export const possibleEmiRow=(row:StatementImportRow)=>!specialStatementRow(row)&&recordedEmiRow(row)
export function inlineKinds(row:StatementImportRow):ReviewPosting['kind'][]{
  const special=specialStatementRow(row)
  return !special?recordedInlineKinds(row):special.type==='standalone-return-fee'?['fees']:[]
}
function recordedInlineKinds(row:StatementImportRow):ReviewPosting['kind'][]{
  if(row.direction==='charge'){
    if(isSpecialCharge(row.description))return []
    if(row.kind==='emi'||isEmiText(row.description))return ['emi']
    if(row.kind==='fees')return /\b(?:GST|IGST|CGST|SGST)\b/i.test(row.description)?['emi']:['fees','emi']
    return row.kind!=='purchase'?[]:/\b(?:fees?|charges?|interest)\b/i.test(row.description)?['purchase','fees']:['purchase']
  }
  if(isRewardCreditText(row.description))return ['reward-credit']
  if(/\b(?:EMI|conversion|clawback|chargeback)\b/i.test(row.description))return []
  if(row.kind==='payment'||row.kind==='refund'||row.kind==='cashback')return [row.kind]
  // The line does not say what this credit is, so the person chooses.
  return row.kind==='other-credit'?['payment','refund','cashback']:[]
}
export function movementKind(e:Entry,card:Id):ReviewKind|undefined{
  switch(e.kind){
    case 'purchase':return e.category==='fees'?'fees':'purchase'
    case 'card-payment':return 'payment'
    // Older direct EMIs combine the card credit and separate finance costs.
    // Only a positive movement to this actual repayment account is evidence.
    case 'emi-payment':return paidCard(e)===card&&cardDelta(e,card)>0?'payment':undefined
    case 'refund':return 'refund'
    case 'cashback':return 'cashback'
    case 'reward-credit':return 'reward-credit'
    case 'emi-bill':case 'emi-close':return 'emi'
    case 'emi-convert':return 'emi-conversion'
    case 'emi-offset':return 'emi-offset'
  }
}
export function rowBindings(source:StatementImport,refs:ReviewRowRef[],as:ReviewKind){
  must(reviewKinds.includes(as)&&Array.isArray(refs)&&refs.length>0&&refs.length<=24,'Choose one statement line or up to 24 explicit EMI component lines.')
  const grouped=refs.some(x=>x?.component!==undefined)
  must(refs.length===1||grouped,'Multiple lines require named EMI components. Do not group unrelated transactions.')
  must(!grouped||as==='emi','Only an actual EMI posting supports component groups.')
  must(new Set(refs.map(x=>x?.row)).size===refs.length,'Choose each source row only once.')
  const rows=refs.map(ref=>{
    exact(ref,['row','component'])
    const row=sourceRow(source,ref.row)
    must(rowInDirection(as,row),'The selected entry type and source direction do not agree.')
    if(grouped)must(ref.component&&emiParts.includes(ref.component)&&recordedEmiRow(row),'Each grouped line must identify a positive EMI component.')
    return row
  })
  const components=grouped?{principal:0,interest:0,interestGst:0,fee:0,feeGst:0,adjustment:0}:undefined
  if(components)for(const [i,ref] of refs.entries())components[ref.component!]=sum([components[ref.component!],rows[i].amount])
  if(components)integer(components.adjustment,100)
  return {rows,components,delta:sum(rows.map(signedRow))}
}
/** Match the card's leg, not the entry's overall purchase / personal share. */
export const movementEvidence=(e:Entry,card:Id):ReviewMovement=>({entry:e.id,day:e.day,kind:e.kind,delta:cardDelta(e,card)})
export const dayDistance=(a:Day,b:Day)=>Math.abs(Date.parse(a)-Date.parse(b))/86_400_000
export const matchDays=7
export function compatibleDays(rows:readonly StatementImportRow[],day:Day) {
  return rows.every(r=>Math.min(dayDistance(r.day,day),r.postedDay?dayDistance(r.postedDay,day):Infinity)<=matchDays)
}
export function validateMovement(source:StatementImport,refs:ReviewRowRef[],as:ReviewKind,e:Entry,actual?:ActualBill){
  const info=rowBindings(source,refs,as)
  must(movementKind(e,source.card)===as&&cardDelta(e,source.card)===info.delta,'The movement does not match the selected card, exact signed amount or classification.')
  must(compatibleDays(info.rows,e.day),'The dates are too far apart to link this movement to the source.')
  if(as==='emi'){
    must(actual&&actual.day===e.day&&billTotal(actual)===-info.delta,'Choose an actual billed EMI, not a forecast or conversion.')
    if(info.components)must(emiParts.every(k=>info.components![k]===actual[k]),'Each source component must equal its exact billed EMI component.')
  }
}

const allocations=(a:{person:Id;amount:Paise}[])=>{
  must(Array.isArray(a)&&a.length<=30,'Choose up to thirty person allocations.')
  for(const s of a){exact(s,['person','amount']);key(s.person);money(s.amount,true)}
}
const componentAmounts=(c:CardComponents)=>{
  exact(c,emiParts)
  for(const k of emiParts)if(k==='adjustment')integer(c[k],100);else money(c[k],true)
}
export function validateReviewCommand(cmd:StatementReviewCommand,source:StatementImport,previous?:StatementReconciliation){
  exact(cmd,['type','id','day','label','importId','expectedRevision','action'])
  must(cmd.type==='statement-review'&&cmd.importId===source.id&&cmd.day>=source.stagedOn,'The review must refer to this staged source.')
  key(cmd.id);validDay(cmd.day);label(cmd.label)
  must(Number.isSafeInteger(cmd.expectedRevision)&&cmd.expectedRevision>=0&&cmd.expectedRevision<Number.MAX_SAFE_INTEGER,'Invalid statement review revision.')
  const a=cmd.action
  must(a&&typeof a==='object','Choose a statement review action.')
  if(a.type==='cycle'){
    exact(a,['type','cycle']);validateReviewCycle(source,a.cycle,cmd.day)
    must(!previous||sameCycle(previous.cycle,a.cycle)||(!previous.decisions.length&&!previous.bill),'Remove the active decisions and bill link before changing the cycle.');return
  }
  must(previous,'Confirm the billing cycle before reviewing its rows.')
  switch(a.type){
    case 'dismiss':exact(a,['type','row','mode','reason']);sourceRow(source,a.row);must(a.mode==='defer'||a.mode==='skip','Choose how to leave this row unresolved.');label(a.reason,260);break
    case 'clear':exact(a,['type','row']);sourceRow(source,a.row);must(previous.decisions.some(d=>d.rows.some(x=>x.row===a.row)),'This row has no saved decision.');break
    case 'link':exact(a,['type','rows','as','entry']);key(a.entry);rowBindings(source,a.rows,a.as);break
    case 'post':exact(a,['type','rows','posting']);rowBindings(source,a.rows,a.posting.kind);break
    case 'attach-bill':exact(a,['type','bill','rounding']);key(a.bill);roundingValue(a.rounding);must(reviewPrinted(source),'A complete, non-negative printed total and minimum are needed to attach a bill.');break
    case 'record-bill':exact(a,['type','rounding']);roundingValue(a.rounding);if(a.rounding!==undefined)must(a.rounding===assessStatementImport(source.data).roundingCandidate,'Recheck the exact issuer rounding. The source does not support that isolated difference.');must(reviewPrinted(source),'A complete, non-negative printed total and minimum are needed to record a bill.');break
    case 'detach-bill':exact(a,['type']);must(previous.bill,'There is no bill link to remove.');break
    default:must(false,'Choose a supported statement review action.')
  }
}
export const targetEntry=(cmd:StatementReviewCommand)=>cmd.action.type==='link'?cmd.action.entry:cmd.action.type==='post'?cmd.id+':posting':undefined
export const targetBill=(cmd:StatementReviewCommand)=>cmd.action.type==='attach-bill'?cmd.action.bill:cmd.action.type==='record-bill'?cmd.id+':bill':undefined
/** A new review must not turn an issuer counter-movement into an expense. */
export function reviewChild(source:StatementImport,previous:StatementReconciliation|undefined,cmd:StatementReviewCommand):Command|undefined{
  if(cmd.action.type==='post')requireSupportedRows(source,cmd.action.rows,cmd.action.posting.kind)
  return deriveReviewChild(source,previous,cmd)
}
/** Reproduce an already recorded child exactly. This is only for authenticated
 * audit replay, not permission to create or trust a new live match. */
export function replayRecordedReviewChild(source:StatementImport,previous:StatementReconciliation|undefined,cmd:StatementReviewCommand):Command|undefined{
  return deriveReviewChild(source,previous,cmd)
}
function deriveReviewChild(source:StatementImport,previous:StatementReconciliation|undefined,cmd:StatementReviewCommand):Command|undefined{
  const a=cmd.action
  if(a.type==='record-bill'){
    const id=targetBill(cmd)!,name=issuerNames[source.data.issuer]+' · '+previous!.cycle.close
    return {type:'statement',id:cmd.id+':bill-post',day:cmd.day,label:'Record reviewed card statement',
      statement:{id,name,card:source.card,...previous!.cycle,...reviewPrinted(source)!,rounding:a.rounding!==undefined}}
  }
  if(a.type!=='post')return
  const p=a.posting,{rows,components,delta}=rowBindings(source,a.rows,p.kind),amount=Math.abs(delta),card=source.card
  const base=['kind','day','time','label']
  validDay(p.day);validTime(p.time);label(p.label)
  must(previous!.cycle.start<=p.day&&p.day<=previous!.cycle.close&&p.day<=cmd.day&&rows.every(r=>r.day===p.day||r.postedDay===p.day),'Choose a date shown on every selected row and inside the confirmed cycle. Use manual entry for dates requiring a separate issuer explanation.')
  const m={id:targetEntry(cmd)!,day:p.day,time:p.time,manual:true,label:p.label.trim()}
  if(p.kind==='emi'){
    must(rows.some(r=>recordedInlineKinds(r).includes('emi'))&&rows.every(r=>recordedEmiRow(r)&&!isSpecialCharge(r.description)),'Use an actual EMI component or enter the unsupported posting manually.')
  }else must(rows.length===1&&(recordedInlineKinds(rows[0]).includes(p.kind)||
    p.kind==='fees'&&specialStatementRow(rows[0])?.type==='standalone-return-fee'),
  'This source line does not support creating that entry here. Check the issuer context and use manual entry.')
  switch(p.kind){
    case 'purchase':
      exact(p,[...base,'category','project','shares']);key(p.category);if(p.project!==undefined)key(p.project);if(p.shares!==undefined)allocations(p.shares)
      must(p.category!=='fees','Use the fee action for standalone fees.')
      return {...m,type:'purchase',funding:[{account:card,amount}],category:p.category,shares:p.shares??[],...(p.project?{project:p.project}:{})}
    case 'fees':
      exact(p,base);return {...m,type:'purchase',funding:[{account:card,amount}],category:'fees',shares:[]}
    case 'payment':
      exact(p,[...base,'funding','purchase'])
      must(Array.isArray(p.funding)&&p.funding.length>0&&p.funding.length<=30,'Choose the accounts that paid this card.')
      for(const f of p.funding){exact(f,['account','amount']);key(f.account);money(f.amount)}
      must(sum(p.funding.map(f=>f.amount))===amount,'Payment sources must add up to the printed credit.')
      if(p.purchase!==undefined)key(p.purchase)
      return {...m,type:'card-payment',card,funding:p.funding,...(p.purchase?{purchase:p.purchase}:{}),...(p.day===previous!.cycle.close?{beforeClose:true as const}:{})}
    case 'refund':
      exact(p,[...base,'purchase','allocation']);key(p.purchase)
      if(p.allocation){exact(p.allocation,['own','shares']);money(p.allocation.own,true);allocations(p.allocation.shares)}
      return {...m,type:'refund',account:card,amount,purchase:p.purchase,...(p.allocation?{allocation:p.allocation}:{})}
    case 'cashback':
      exact(p,[...base,'purchase']);if(p.purchase!==undefined)key(p.purchase)
      return {...m,type:'cashback',account:card,amount,...(p.purchase?{purchase:p.purchase}:{})}
    case 'reward-credit':
      exact(p,[...base,'points']);must(Number.isSafeInteger(p.points)&&p.points>0,'Enter the actual points redeemed.');return {...m,type:'reward-credit',card,amount,points:p.points}
    case 'emi':{
      exact(p,[...base,'plan','installment','components','remaining']);key(p.plan);key(p.installment)
      must(components?!p.components:p.components,'Use the selected component lines or enter the confirmed component split, not both.')
      const items=components??p.components!;componentAmounts(items)
      const actual:ActualBill={...items,day:p.day,...(p.remaining!==undefined?{remaining:money(p.remaining,true)}:{})}
      must(billTotal(actual)===amount,'The actual billed EMI components must equal the source total.')
      // Reconciliation owns the source association. Do not make a V1 bill link
      // or record a second purchase for billed principal.
      return {...m,type:'emi-bill',plan:p.plan,installment:p.installment,actual}
    }
  }
}
/** Pure replay of one explicit review decision. The runtime and restore validate
 * the links before calling this; they both derive the exact same document. */
export function reduceReview(source:StatementImport,previous:StatementReconciliation|undefined,c:StatementReviewCommand,movement?:ReviewMovement):StatementReconciliation{
  const a=c.action
  const d:StatementReconciliation=previous?{...previous,operation:c.id,updatedOn:c.day}:{
    type:'statement-reconciliation',version:reviewVersion,id:reviewId(source.id),source:source.id,card:source.card,
    cycle:(a as Extract<ReviewAction,{type:'cycle'}>).cycle,decisions:[],origins:[],operation:c.id,updatedOn:c.day,
  }
  if(a.type==='cycle')return {...d,cycle:a.cycle}
  if(a.type==='detach-bill'){delete d.bill;return d}
  if(a.type==='attach-bill'||a.type==='record-bill')return {...d,bill:{id:targetBill(c)!,mode:a.type==='attach-bill'?'attach':'record',
    ...reviewPrinted(source)!,...(a.rounding!==undefined?{rounding:a.rounding}:{}),operation:c.id,on:c.day}}
  const refs=a.type==='link'||a.type==='post'?a.rows.toSorted((x,y)=>rowOrder(x.row)-rowOrder(y.row)):[{row:a.row}]
  const selected=new Set(refs.map(r=>r.row))
  // Changing any member removes the whole old decision; it can never leave a
  // partly covered aggregate linked to an entire posting.
  const kept=d.decisions.filter(x=>x.rows.every(ref=>!selected.has(ref.row)))
  if(a.type==='dismiss')kept.push({mode:a.mode,reason:a.reason.trim(),rows:[{row:a.row}],operation:c.id,on:c.day})
  else if(a.type==='link'||a.type==='post'){
    must(movement,'The reviewed movement is missing.')
    kept.push({mode:a.type,rows:refs,as:a.type==='link'?a.as:a.posting.kind,movement,operation:c.id,on:c.day})
    if(a.type==='post')d.origins=[...d.origins,{entry:movement.entry,rows:refs.map(r=>r.row)}]
  }
  d.decisions=kept.sort((x,y)=>rowOrder(x.rows[0].row)-rowOrder(y.rows[0].row))
  return d
}
export function billAgrees(bill:Statement,source:StatementImport,cycle:ReviewCycle){
  const values=reviewPrinted(source)
  return Boolean(values&&bill.card===source.card&&sameCycle(bill,cycle)&&bill.total===values.total&&bill.minimum===values.minimum)
}
