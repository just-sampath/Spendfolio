import type { Account, ActualBill, Catalog, Command, Correction, Day, Deletion, Entry, Id, Paise, Plan, Reader, Reversed, Statement } from './model'
import { balanceAt } from './ledger'
import { canonical, dateName, fmt, must, remainingBill, remainingMinimum, sum, today } from './math'
import { assessStatementImport, displayedStatementKind, sameImportPeriod } from './statement-import'
import type { StatementImport, StatementImportRow, StatementRowKind } from './statement-import'
import { billTotals, cardDelta, isPayment, live, paidCard } from './statements'
import { explicitChargeBill, issuerClosingLedger, movedIssuerCharges, netIssuerRounding } from './statement-attribution'
import {
  activeStatementReviews, allowsReviewKind, billAgrees, compatibleDays, dayDistance, emiParts, isReviewLink, matchDays, movementEvidence, movementKind, overlaps, possibleEmiRow, requireSupportedRows, reviewId, reviewPrinted, rowBindings, sameCycle, signedRow,
  sourceRow, targetBill, targetEntry, unsupportedRows, validateMovement, validateReviewCommand,
} from './statement-reconciliation'
import type { ReviewCycle, ReviewDecision, ReviewKind, ReviewMovement, ReviewRowRef, StatementReconciliation, StatementReviewCommand } from './statement-reconciliation'

const related=async<T extends Statement|StatementImport|StatementReconciliation>(r:Reader,kind:T['type'],card:Id)=>
  r.related?await r.related<T>(kind,'card',card):(await r.list<T>(kind)).filter(x=>x.card===card)
const dayBy=(day:Day,amount:number)=>new Date(Date.parse(day)+amount*86_400_000).toISOString().slice(0,10)
const priorDay=(day:Day)=>dayBy(day,-1)
const boundsEqual=(a:ReviewCycle,b:ReviewCycle)=>a.start===b.start&&a.close===b.close
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
const afterClosing=(e:Entry,s:Statement|undefined)=>Boolean(s&&e.day===s.close&&(
  e.statementCredit?.id===s.id||
  isPayment(e)&&(e.statementAllocations?.some(x=>x.id===s.id)||!e.statementAllocations&&e.statement===s.id)))

/** The cancellation and later replacement are retained in the journal. Keep a
 * reservation on the successor, but never implicitly count it as a matched row. */
export async function reviewLineage(r:Pick<Reader,'document'|'entry'>,id:Id,known?:Entry){
  const seen=new Set<Id>()
  for(let current:Id|undefined=id;current;){
    must(!seen.has(current)&&seen.size<2048,'A reviewed movement has an invalid correction chain.')
    seen.add(current)
    const e:Entry|undefined=current===id&&known?known:await r.entry(current)
    must(e,'A reviewed movement was not found in the journal.')
    const mark=e.voided
    if(!mark){
      const old=await r.document<Reversed>('reversed:'+current)
      return old?{current:undefined,changed:true}:{current,changed:current!==id}
    }
    if(mark.how==='deleted')current=(await r.document<Deletion>('deletion:'+current))?.restored
    else if(mark.how==='corrected')current=(await r.document<Correction>(mark.by.replace(/:reversal$/,'')))?.replacement
    else current=undefined
  }
  return {current:undefined,changed:true}
}
/** A user can restore an ordinary entry. An entry created from a source row
 * cannot come back while another live movement has since taken its place for
 * that source. Find the originating parent through canonical child commands. */
export async function verifyReviewedPostingRestore(r:Reader,id:Id){
  const seen=new Set<Id>()
  for(let current:Id|undefined=id;current;){
    must(!seen.has(current)&&seen.size<2048,'The posting has an invalid correction history.')
    seen.add(current)
    if(current.endsWith(':posting')){
      const parent=await r.recorded?.(current.slice(0,-':posting'.length))
      if(parent?.type==='statement-review'&&parent.action.type==='post'&&targetEntry(parent)===current){
        const review=await r.document<StatementReconciliation>(reviewId(parent.importId))
        must(review,'The source review of this posting could not be found.')
        const rows=new Set(parent.action.rows.map(x=>x.row))
        const alternatives=new Set([
          ...review.origins.filter(x=>x.entry!==current&&x.rows.some(row=>rows.has(row))).map(x=>x.entry),
          ...review.decisions.filter(isReviewLink).filter(x=>x.rows.some(ref=>rows.has(ref.row))).map(x=>x.movement.entry),
        ])
        for(const replacement of alternatives)must(!(await reviewLineage(r,replacement)).current,
          'An active posting already replaced this source row. Check the statement review and take back the duplicate before restoring it.')
      }
      return
    }
    const parentId:Id=current.replace(/:(restored|corrected)$/,'')
    if(parentId===current)return
    const prior:Command|undefined=await r.recorded?.(parentId)
    if((prior?.type==='restore'&&current.endsWith(':restored'))||(prior?.type==='correct'&&current.endsWith(':corrected')))current=prior.entry
    else return
  }
}
export async function reviewEmiActual(r:Pick<Reader,'document'>,e:Entry,card:Id):Promise<ActualBill|undefined>{
  if(!e.linked||!['emi-bill','emi-close'].includes(e.kind))return
  const p=await r.document<Plan>(e.linked)
  if(p?.type!=='plan'||p.debt!==card)return
  return e.kind==='emi-close'?p.closeBill:p.installments.find(i=>i.id===e.installment)?.actual
}
interface Context {
  card:Id;cycle:ReviewCycle;existing?:Statement;previous?:Statement;overlap?:Statement
  bills:Map<Id,Statement>;entries:Entry[];period:Entry[];entryMap:Map<Id,Entry>;cancels:Map<Id,Entry>;amounts:Map<Paise,Entry[]>
  guardStart:Day;guardEnd:Day
}
function countsInReviewCycle(e:Entry,c:Pick<Context,'card'|'cycle'|'existing'|'previous'|'bills'>){
  const {cycle,card,existing,previous}=c
  if(e.day>cycle.close||afterClosing(e,existing))return false
  const pinned=explicitChargeBill(e,card,c.bills)
  if(pinned)return pinned.id===existing?.id
  const next=Boolean(e.nextCycle?.includes(card))
  if(e.day>=cycle.start)return !next
  if(!previous||e.day<previous.start)return false
  // Inferred carry only crosses an adjacent recorded close. A gap alone does
  // not prove this movement belonged to the next recorded bill.
  return next||afterClosing(e,previous)
}
async function context(r:Reader,card:Id,cycle:ReviewCycle):Promise<Context>{
  const all=(await related<Statement>(r,'statement',card)).filter(live).sort((a,b)=>compare(b.close,a.close))
  const existing=all.find(s=>boundsEqual(s,cycle)),overlap=all.find(s=>overlaps(s,cycle)&&s.id!==existing?.id)
  const previous=all.find(s=>s.close===priorDay(cycle.start)),bills=new Map(all.map(b=>[b.id,b]))
  const start=dayBy(cycle.start,-matchDays),guardStart=previous&&previous.start<start?previous.start:start,guardEnd=dayBy(cycle.close,matchDays)
  const entryMap=new Map((await r.movements(card,guardStart,guardEnd)).map(e=>[e.id,e])),cancels=new Map<Id,Entry>()
  for(const e of await movedIssuerCharges(r,card,bills,priorDay(guardStart),cycle.start))entryMap.set(e.id,e)
  const entries=[...entryMap.values()],scope={card,cycle,existing,previous,bills}
  for(const e of entries)if(e.kind==='reversal'&&e.linked)cancels.set(e.linked,e)
  const period=entries.filter(e=>cardDelta(e,card)!==0&&countsInReviewCycle(e,scope))
  const amounts=new Map<Paise,Entry[]>()
  for(const e of period){
    if(e.kind==='reversal'||e.hidden||e.voided||cancels.has(e.id)||!movementKind(e,card))continue
    const delta=cardDelta(e,card),bucket=amounts.get(delta)??[]
    bucket.push(e);amounts.set(delta,bucket)
  }
  return {...scope,overlap,entries,period,entryMap,cancels,amounts,guardStart,guardEnd}
}
function issuerClosing(raw:Paise,c:Context,close:Day,bill?:Pick<Statement,'id'|'card'|'start'|'close'>){
  return issuerClosingLedger(raw,bill?billTotals(bill,c.entries):{}, {card:c.card,close,start:bill?.start},c.entries,c.bills)
}
const expected:Record<StatementRowKind,ReviewKind|undefined>={
  purchase:'purchase',payment:'payment',refund:'refund',cashback:'cashback',fees:'fees',emi:'emi','other-charge':undefined,'other-credit':undefined,
}
const tokens=(s:string)=>new Set(s.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(x=>x.length>=3).slice(0,48))
const hints=(r:StatementImportRow,e:Entry,kind:ReviewKind)=>{
  const date=r.day===e.day,posted=r.postedDay===e.day,days=Math.min(dayDistance(r.day,e.day),r.postedDay?dayDistance(r.postedDay,e.day):Infinity)
  const exactTime=Boolean(date&&r.time&&e.time===r.time)
  const timeConflict=Boolean(date&&r.time&&e.time&&r.time!==e.time)
  const rightKind=expected[displayedStatementKind(r)]===kind
  const target=tokens([e.label,e.merchant].filter(Boolean).join(' ')),wordHits=[...tokens(r.description)].filter(x=>target.has(x)).length
  // Exact dates first, then explicit type, local time and text. Stable entry IDs
  // only break presentation ties, never turn a tie into financial confidence.
  return {date,posted,days,exactTime,timeConflict,rightKind,wordHits,
    score:[days,Number(!rightKind),Number(timeConflict),Number(!exactTime),-wordHits]}
}
type Owner={source:Id;row:Id}
async function owners(r:Reader,all:StatementReconciliation[],c:Context){
  const map=new Map<Id,Owner>()
  // Initial identity restriction also applies if a movement went out of the
  // cycle. Resolve changed rows only; active known ones need no extra read.
  for(const review of all)for(const d of review.decisions.filter(isReviewLink)){
    const id=d.movement.entry
    const known=c.entryMap.get(id)
    const successor=known&&!known.voided&&!known.hidden&&!c.cancels.has(id)?id:(await reviewLineage(r,id,known)).current
    for(const owned of new Set([id,...(successor?[successor]:[])])){
      must(!map.has(owned),'This card movement is claimed twice. Inspect the statement reviews.')
      map.set(owned,{source:review.source,row:d.rows[0].row})
    }
  }
  return map
}
export interface ReviewCandidate {
  entry:Entry; as:ReviewKind; days:number; exactDate:boolean; exactTime:boolean; timeConflict:boolean
  expectedKind:boolean; textContext:boolean; ownedBy?:Owner; unavailable?:'outside-cycle'|'emi-components'
}
export interface ReviewCandidates { status:'none'|'candidate'|'uncertain'; repeats:number; total:number; items:ReviewCandidate[] }
/** Rank the bounded current-cycle candidates; never pick a match automatically. */
async function ranked(r:Reader,c:Context,source:StatementImport,refs:ReviewRowRef[],reservation:Map<Id,Owner>,as?:ReviewKind):Promise<ReviewCandidates>{
  if(unsupportedRows(source,refs))return {status:'none',repeats:0,total:0,items:[]}
  const rows=refs.map(x=>sourceRow(source,x.row)),delta=sum(rows.map(signedRow))
  const group=(as==='emi'?rowBindings(source,refs,'emi').components:undefined)
  const candidates:({e:Entry;kind:ReviewKind;score:number[]}&Omit<ReviewCandidate,'entry'|'as'>)[]=[]
  for(const e of await movementGuard(r,c,rows)){
    if(cardDelta(e,c.card)!==delta)continue
    const kind=movementKind(e,source.card)
    if(!kind||as&&kind!==as||!rows.every(row=>allowsReviewKind(row,kind))||await r.document<Reversed>('reversed:'+e.id))continue
    const facts=rows.map(row=>hints(row,e,kind)),score=facts[0].score.map((_,p)=>sum(facts.map(x=>x.score[p])))
    const belongs=countsInReviewCycle(e,c)
    const actual=group&&belongs?await reviewEmiActual(r,e,c.card):undefined
    const unavailable=!belongs?'outside-cycle':group&&(!actual||emiParts.some(k=>group[k]!==actual[k]))?'emi-components':undefined
    candidates.push({e,kind,score,days:Math.max(...facts.map(f=>f.days)),exactDate:facts.every(f=>f.date||f.posted),exactTime:facts.every(f=>f.exactTime),
      timeConflict:facts.some(f=>f.timeConflict),expectedKind:facts.every(f=>f.rightKind),textContext:facts.some(f=>f.wordHits>0),ownedBy:reservation.get(e.id),unavailable})
  }
  candidates.sort((a,b)=>Number(Boolean(a.ownedBy||a.unavailable))-Number(Boolean(b.ownedBy||b.unavailable))||a.score.reduce((found,n,i)=>found||n-b.score[i],0)||compare(a.e.id,b.e.id))
  // Equal signed rows can also compete when only one ledger entry exists. Page
  // and row ID never act as evidence that an apparent counterpart is unique.
  const repeats=rows.length!==1?rows.length:source.data.rows.filter(row=>signedRow(row)===delta&&candidates.some(x=>compatibleDays([row],x.e.day))).length
  const first=candidates[0],single=candidates.length===1&&repeats<=1&&first.exactDate&&!first.timeConflict&&first.expectedKind&&!first.ownedBy&&!first.unavailable
  return {status:!candidates.length?'none':single?'candidate':'uncertain',repeats,total:candidates.length,
    items:candidates.slice(0,30).map(({e,kind,days,exactDate,exactTime,timeConflict,expectedKind,textContext,ownedBy,unavailable})=>({entry:e,as:kind,days,exactDate,exactTime,timeConflict,expectedKind,textContext,...(ownedBy?{ownedBy}:{}),...(unavailable?{unavailable}:{})}))}
}
export type ReviewRowState='open'|'deferred'|'skipped'|'linked'|'posted'|'movement-changed'
export interface ReviewRowProjection { row:Id; status:ReviewRowState; decision?:ReviewDecision; movement?:ReviewMovement; changed?:'cancelled'|'replaced'|'cycle'|'evidence'|'unsupported-type' }
export type ReviewFlag='source-gaps'|'source-unverified'|'source-difference'|'source-summary-only'|'cycle-overlap'|'row-date-outside-cycle'|'unresolved-rows'|'unmatched-ledger'|'later-opening'|'prior-balance-difference'|'closing-difference'|'bill-unlinked'|'bill-conflict'|'bill-changed'|'bill-rounding-unconfirmed'
export interface LaterOpening {
  days:{day:Day;amount:Paise}[]
  /** Other balance corrections since then. They were measured against the old opening balance. */
  corrections:ReviewMovement[]
  /** The balance on the day before the cycle, and the correction that sets it.
   * Absent when the statement neither prints that balance nor proves it. */
  before?:{day:Day;balance:Paise;amount:Paise;derived?:true}
}
export interface ReviewProjection {
  version:1; importId:Id; card:Id; cycle?:ReviewCycle
  status:'staged'|'in-review'|'needs-attention'|'reconciled'
  flags:ReviewFlag[]
  source:{printed:StatementImport['data']['printed']; charges:Paise; credits:Paise; netCharge:Paise; roundingCandidate?:Paise; roundingNoted?:Paise}
  rows:ReviewRowProjection[]
  matched:{rows:number;movements:number;charges:Paise;credits:Paise}
  /** An opening balance dated after this cycle began, and the two corrections that move it before the cycle. */
  opening?:LaterOpening
  ledger?:{previousSigned:Paise;closingSigned:Paise;previousDifference?:Paise;closingDifference?:Paise;unmatched:ReviewMovement[]}
  bill?:{id:Id;status:'attached'|'changed'|'withdrawn';printedTotal:Paise;printedMinimum:Paise;paid?:Paise;creditsApplied?:Paise;remaining?:Paise;minimumRemaining?:Paise;roundingApplied?:Paise}
}
export interface ReviewView {
  revision:number; source:StatementImport; review?:StatementReconciliation
  report:ReviewProjection
  billOption?:{state:'attach'|'record'|'blocked';id?:Id;rounding?:Paise;reasons:ReviewFlag[]}
}
/** Commands with this prefix move a card's opening balance to an earlier day. */
export const openingMove='opening-move:'
/** A card added with what is owed today already includes every older statement
 * row. Once a matching correction on the same day cancels it, it counts no more. */
async function laterOpening(r:Reader,card:Id,from:Day){
  const found=await r.movements(card,from,today()),undone=new Set(found.flatMap(e=>e.kind==='reversal'&&e.linked?[e.linked]:[]))
  const live=found.filter(e=>!e.voided&&!e.hidden&&!undone.has(e.id)&&(e.kind==='opening'||e.kind==='adjustment')),days=new Map<Day,Paise>()
  const starts=live.filter(e=>e.kind==='opening'||e.id.startsWith(openingMove))
  for(const e of starts)days.set(e.day,sum([days.get(e.day)??0,cardDelta(e,card)]))
  // A correction typed in by hand also moves it, if it cancels the balance exactly.
  for(const [day,amount] of days){
    const own=amount===0?undefined:live.find(e=>e.day===day&&!starts.includes(e)&&cardDelta(e,card)===-amount)
    if(own){starts.push(own);days.set(day,0)}
  }
  return {days:[...days].filter(([,amount])=>amount!==0).map(([day,amount])=>({day,amount})).sort((a,b)=>compare(a.day,b.day)),
    moved:new Set(starts.filter(e=>days.get(e.day)===0).map(e=>e.id)),corrections:live.filter(e=>!starts.includes(e)&&cardDelta(e,card)!==0)}
}
const sourceGate=(source:StatementImport,rounding?:Paise):ReviewFlag[]=>{
  const a=assessStatementImport(source.data),p=source.data.printed
  const result:ReviewFlag[]=[]
  if(a.completeness==='review-needed')result.push('source-gaps')
  if(a.status==='unverified'||!reviewPrinted(source))result.push('source-unverified')
  if(a.checks.some(x=>x.difference!==undefined&&x.difference!==0)&&!(rounding!==undefined&&rounding===a.roundingCandidate))result.push('source-difference')
  // These printed add-ons are outside the issuer's enumerated debit totals.
  // Do not convert them into transaction rows or assume a transaction includes them.
  if(p.financeCharges||p.feesAndInterest||p.cashWithdrawal)result.push('source-summary-only')
  return result
}
const billRounding=(s:Statement|undefined)=>s?.roundingEntry?s.roundingDelta:undefined
async function projection(r:Reader,source:StatementImport,review?:StatementReconciliation,ctx?:Context):Promise<ReviewProjection>{
  const a=assessStatementImport(source.data)
  const report:ReviewProjection={version:1,importId:source.id,card:source.card,cycle:review?.cycle,status:'staged',flags:sourceGate(source),
    source:{printed:source.data.printed,charges:a.charges,credits:a.credits,netCharge:a.net,
      ...(a.roundingCandidate!==undefined?{roundingCandidate:a.roundingCandidate}:{}),
      ...(source.reviewed.issuerRounding!==undefined?{roundingNoted:source.reviewed.issuerRounding}:{})},
    rows:[],matched:{rows:0,movements:0,charges:0,credits:0}}
  const decisions=new Map<Id,ReviewRowProjection>()
  if(review&&ctx){
    const matched=new Set<Id>()
    const getEntry=(id:Id)=>ctx.entryMap.get(id)??r.entry(id)
    const bill=review.bill?await r.document<Statement>(review.bill.id):undefined
    const current=Boolean(bill&&live(bill)&&billAgrees(bill,source,review.cycle))
    const rounding=current&&review.bill?.rounding===billRounding(bill)?review.bill?.rounding:undefined
    report.flags=sourceGate(source,rounding)
    if(ctx.overlap)report.flags.push('cycle-overlap')
    if(source.data.rows.some(row=>(row.postedDay??row.day)<review.cycle.start||(row.postedDay??row.day)>review.cycle.close))report.flags.push('row-date-outside-cycle')
    for(const d of review.decisions){
      const base={decision:d},e=isReviewLink(d)?await getEntry(d.movement.entry):undefined
      let status:ReviewRowState=d.mode==='defer'?'deferred':d.mode==='skip'?'skipped':d.mode==='link'?'linked':'posted'
      let changed:ReviewRowProjection['changed']
      if(isReviewLink(d)){
        if(!e||e.voided||e.hidden||ctx.cancels.has(e.id)||await r.document<Reversed>('reversed:'+e.id)){
          const lineage=e?await reviewLineage(r,e.id,e):undefined
          changed=lineage?.current?'replaced':'cancelled'
        }else if(!d.rows.every(ref=>allowsReviewKind(sourceRow(source,ref.row),d.as)))changed='unsupported-type'
        else if(!countsInReviewCycle(e,ctx))changed='cycle'
        else {
          try{validateMovement(source,d.rows,d.as,e,await reviewEmiActual(r,e,source.card))
            if(canonical(movementEvidence(e,source.card))!==canonical(d.movement))changed='evidence'
          }catch{changed='evidence'}
        }
        if(changed)status='movement-changed'
        else if(e){
          matched.add(e.id);report.matched.rows+=d.rows.length
          const delta=cardDelta(e,source.card)
          report.matched.charges=sum([report.matched.charges,Math.max(0,-delta)])
          report.matched.credits=sum([report.matched.credits,Math.max(0,delta)])
        }
      }
      for(const ref of d.rows)decisions.set(ref.row,{...base,row:ref.row,status,...(changed?{changed}:{}),...(isReviewLink(d)&&!changed?{movement:d.movement}:{})})
    }
    report.matched.movements=matched.size
    const months=(await r.document<Catalog>('catalog'))?.months??[]
    const rawPrevious=await balanceAt(r,months,source.card,priorDay(review.cycle.start))
    const previousSigned=issuerClosing(rawPrevious,ctx,priorDay(review.cycle.start),ctx.previous)
    const rawClose=await balanceAt(r,months,source.card,review.cycle.close)
    const closingSigned=issuerClosing(rawClose,ctx,review.cycle.close,{...review.cycle,card:source.card,id:ctx.existing?.id??''})
    const opening=await laterOpening(r,source.card,review.cycle.start)
    const unmatched:ReviewMovement[]=netIssuerRounding(ctx.period,source.card,ctx.bills)
      .filter(e=>!ctx.existing||e.id!==ctx.existing.roundingEntry||e.day!==ctx.existing.close||cardDelta(e,source.card)!==-ctx.existing.roundingDelta!)
      .map(e=>movementEvidence(e,source.card))
    for(const e of ctx.period){
      if(matched.has(e.id)||e.kind==='statement-rounding'||opening.moved.has(e.id))continue
      if(e.kind==='reversal'){
        const original=e.linked?(ctx.entryMap.get(e.linked)??await r.entry(e.linked)):undefined
        if(original?.day===e.day)continue
      }else if(e.voided||ctx.cancels.has(e.id)){
        const reversal=ctx.cancels.get(e.id)??(e.voided?await r.entry(e.voided.by):undefined)
        if(reversal?.day===e.day)continue
      }
      unmatched.push(movementEvidence(e,source.card))
    }
    unmatched.sort((a,b)=>compare(a.day,b.day)||compare(a.entry,b.entry))
    const prev=source.data.printed.previousBalance,total=source.data.printed.totalDue
    const previousDifference=prev===undefined?undefined:sum([prev,previousSigned])
    const closingDifference=total===undefined?undefined:sum([total,-Math.max(0,-closingSigned)])
    report.ledger={previousSigned,closingSigned,previousDifference,closingDifference,unmatched}
    if(report.matched.rows!==source.data.rows.length)report.flags.push('unresolved-rows')
    if(unmatched.length)report.flags.push('unmatched-ledger')
    if(opening.days.length){
      // Some issuers print no previous balance. Their total less this cycle's rows
      // gives it, but only if every row was read and every printed figure agrees.
      const proved=a.status==='figures-match'&&total!==undefined?sum([total,-a.net]):undefined,printed=prev??proved
      report.opening={days:opening.days,corrections:opening.corrections.map(e=>movementEvidence(e,source.card)),
        ...(printed===undefined?{}:{before:{day:priorDay(review.cycle.start),balance:0-printed,amount:0-sum([printed,previousSigned]),...(prev===undefined?{derived:true as const}:{})}})}
      report.flags.push('later-opening')
    }
    if(previousDifference)report.flags.push('prior-balance-difference')
    if(closingDifference)report.flags.push('closing-difference')
    if(review.bill){
      report.bill={id:review.bill.id,status:bill?.withdrawn?'withdrawn':current?'attached':'changed',printedTotal:review.bill.total,printedMinimum:review.bill.minimum,
        ...(current&&bill?{paid:bill.paid,creditsApplied:bill.creditApplied??0,remaining:remainingBill(bill),minimumRemaining:remainingMinimum(bill),roundingApplied:billRounding(bill)}:{})}
      if(!current)report.flags.push('bill-changed')
      else if(billRounding(bill)!==undefined&&rounding===undefined)report.flags.push('bill-rounding-unconfirmed')
    }else if(ctx.existing&&!billAgrees(ctx.existing,source,review.cycle))report.flags.push('bill-conflict')
    else report.flags.push('bill-unlinked')
    report.status=!report.flags.length?'reconciled':report.flags.every(x=>x==='bill-unlinked'||x==='unresolved-rows')?'in-review':'needs-attention'
  }
  report.rows=source.data.rows.map(row=>decisions.get(row.id)??{row:row.id,status:'open'})
  return report
}
/** An adjustment on a saved bill can be confirmed if the PDF shows the same one,
 * or shows too little to tell. Printed figures that agree leave nothing to round. */
const supportsRounding=(source:StatementImport,rounding:Paise)=>{
  const {status,roundingCandidate}=assessStatementImport(source.data)
  return roundingCandidate===undefined?status!=='figures-match':roundingCandidate===rounding
}
function billOption(source:StatementImport,review:StatementReconciliation,report:ReviewProjection,ctx:Context):NonNullable<ReviewView['billOption']>{
  if(ctx.overlap)return {state:'blocked',reasons:['cycle-overlap']}
  if(ctx.existing){
    if(!billAgrees(ctx.existing,source,review.cycle))return {state:'blocked',reasons:['bill-conflict']}
    const rounding=billRounding(ctx.existing)
    return {state:'attach',id:ctx.existing.id,...(rounding!==undefined&&Math.abs(rounding)<=100&&rounding!==0&&supportsRounding(source,rounding)?{rounding}:{}),reasons:[]}
  }
  const diff=report.ledger!.closingDifference
  const candidate=diff!==undefined&&diff!==0&&Math.abs(diff)<=100&&report.ledger!.closingSigned<=0&&report.source.roundingCandidate===diff?diff:undefined
  const flaws=report.flags.filter(x=>!['bill-unlinked','bill-changed'].includes(x)&&!(candidate!==undefined&&x==='closing-difference')&&
    !(x==='source-difference'&&candidate!==undefined&&candidate===report.source.roundingCandidate))
  return flaws.length?{state:'blocked',reasons:flaws}:{state:'record',...(candidate!==undefined?{rounding:candidate}:{}),reasons:[]}
}
export async function readStatementReview(r:Reader,id:Id,revision:number):Promise<ReviewView>{
  const source=await r.document<StatementImport>(id)
  must(source?.type==='statement-import'&&!source.discarded,'The source is unavailable or was discarded.')
  const review=await r.document<StatementReconciliation>(reviewId(id))
  const ctx=review?await context(r,source.card,review.cycle):undefined
  const report=await projection(r,source,review,ctx)
  return {revision,source,review,report,...(review&&ctx?{billOption:billOption(source,review,report,ctx)}:{})}
}
export async function readReviewCandidates(r:Reader,view:ReviewView,refs:ReviewRowRef[],groupAs?:ReviewKind):Promise<ReviewCandidates>{
  must(view.review,'Confirm the billing cycle first.')
  if(groupAs)rowBindings(view.source,refs,groupAs)
  else must(refs.length===1,'Choose the components of one actual EMI posting.')
  const [cycle,others,sources]=await Promise.all([context(r,view.source.card,view.review.cycle),
    related<StatementReconciliation>(r,'statement-reconciliation',view.source.card),related<StatementImport>(r,'statement-import',view.source.card)])
  return ranked(r,cycle,view.source,refs,await owners(r,activeStatementReviews(others,sources),cycle),groupAs)
}
/** Check both sides of the cutoff, plus distant printed transaction dates.
 * An amount already on the previous or next bill is not permission to post a
 * duplicate. Disagreements in attribution must be fixed deliberately in V1. */
async function movementGuard(r:Reader,c:Context,rows:readonly StatementImportRow[]){
  const seen=new Map(c.entryMap)
  const more=new Set<string>()
  for(const row of rows)for(const day of new Set([row.day,row.postedDay??row.day])){
    const from=dayBy(day,-matchDays),through=dayBy(day,matchDays)
    if(from<c.guardStart||through>c.guardEnd)more.add(from+'|'+through)
  }
  for(const span of more){const [from,through]=span.split('|');for(const e of await r.movements(c.card,from,through))seen.set(e.id,e)}
  const cancelled=new Set([...seen.values()].flatMap(e=>e.kind==='reversal'&&e.linked?[e.linked]:[]))
  return [...seen.values()].filter(e=>e.kind!=='reversal'&&!e.hidden&&!e.voided&&!cancelled.has(e.id)&&compatibleDays(rows,e.day))
}
async function noCycleDuplicate(r:Reader,source:StatementImport,cycle:ReviewCycle,others:StatementReconciliation[],sources:StatementImport[]){
  must(dayDistance(cycle.start,cycle.close)<=93,'Cycles longer than 94 days must use the manual statement workflow.')
  must(!others.some(x=>x.source!==source.id&&overlaps(x.cycle,cycle)),'Another import already has a confirmed overlapping cycle on this card.')
  must(!sources.some(x=>x.id!==source.id&&!x.discarded&&sameImportPeriod(x.data.period,cycle)),'Another staged PDF overlaps this card cycle. Discard the incorrect unposted import before confirming dates.')
  const bills=(await related<Statement>(r,'statement',source.card)).filter(live)
  must(!bills.some(b=>overlaps(b,cycle)&&!boundsEqual(b,cycle)),'The chosen cycle overlaps an existing bill on this card. Check the original dates.')
}
export async function reviewInputs(r:Reader,cmd:StatementReviewCommand){
  const source=await r.document<StatementImport>(cmd.importId)
  must(source?.type==='statement-import'&&!source.discarded,'Open an active staged source before confirming its review.')
  const previous=await r.document<StatementReconciliation>(reviewId(source.id))
  validateReviewCommand(cmd,source,previous)
  if(cmd.action.type==='link'||cmd.action.type==='post')
    requireSupportedRows(source,cmd.action.rows,cmd.action.type==='link'?cmd.action.as:cmd.action.posting.kind)
  must(cmd.day<=today(),'Actual review confirmations cannot be future dated.')
  return {source,previous}
}
/** Read-time checks happen again inside the same CAS as the child posting. */
export async function verifyReviewBefore(r:Reader,source:StatementImport,previous:StatementReconciliation|undefined,cmd:StatementReviewCommand) {
  const a=cmd.action,card=await r.document<Account>(source.card)
  must(card?.type==='account'&&card.kind==='card'&&!card.archived,'Choose an active card for the statement review.')
  if(a.type==='detach-bill'||a.type==='clear')return
  const [all,sources]=await Promise.all([related<StatementReconciliation>(r,'statement-reconciliation',source.card),related<StatementImport>(r,'statement-import',source.card)])
  const reviews=activeStatementReviews(all,sources)
  if(a.type==='cycle'){
    if(previous&&!sameCycle(previous.cycle,a.cycle))
      for(const origin of previous.origins)must(!(await reviewLineage(r,origin.entry)).current,
        'Take back any active postings made from this source before changing its previously confirmed cycle.')
    await noCycleDuplicate(r,source,a.cycle,reviews,sources);return
  }
  const cycle=previous!.cycle
  if(a.type==='dismiss'){
    must(!previous!.decisions.some(d=>isReviewLink(d)&&d.rows.some(ref=>ref.row===a.row)),'Clear the movement link before setting this row aside.');return
  }
  await noCycleDuplicate(r,source,cycle,reviews,sources)
  const ctx=await context(r,source.card,cycle)
  if(a.type==='attach-bill'||a.type==='record-bill'){
    must(!previous!.bill,'Remove the old association before attaching or recording a bill.')
    const report=await projection(r,source,previous,ctx),option=billOption(source,previous!,report,ctx)
    const attaching=a.type==='attach-bill'
    if(attaching)must(!reviews.some(x=>x.source!==source.id&&x.bill?.id===a.bill),'Another source review is already attached to this bill. Detach it there first.')
    must(attaching?option.state==='attach'&&option.id===a.bill:option.state==='record',
      'This bill cannot be recorded or attached yet. Check the existing cycle, source figures and unresolved ledger rows.')
    if(attaching&&a.rounding!==undefined)must(supportsRounding(source,a.rounding),'The existing adjustment does not match the printed rounding.')
    must(attaching?a.rounding===undefined||a.rounding===option.rounding:a.rounding===option.rounding,
      'Recheck the exact issuer rounding; it must be explicitly confirmed and match this ledger.')
    return
  }
  const as=a.type==='link'?a.as:a.posting.kind
  const info=rowBindings(source,a.rows,as),rows=new Set(a.rows.map(ref=>ref.row))
  must(!previous!.decisions.some(d=>isReviewLink(d)&&d.rows.some(ref=>rows.has(ref.row))),'Clear the existing row or component-group link before changing the decision.')
  const owned=await owners(r,reviews,ctx)
  if(a.type==='link'){
    const e=ctx.entryMap.get(a.entry)
    must(e&&ctx.amounts.get(info.delta)?.some(x=>x.id===e.id)&&!(await r.document<Reversed>('reversed:'+e.id)),'Choose an active movement that belongs to this card and billing cycle.')
    must(!owned.has(e.id),'This card movement is already used by a different source row. Inspect the existing link instead.')
    validateMovement(source,a.rows,as,e,await reviewEmiActual(r,e,source.card));return
  }
  const opening=await laterOpening(r,source.card,a.posting.day),balance=opening.days[0]
  if(balance)must(false,'This card’s opening balance of '+fmt(balance.amount)+' is dated '+dateName(balance.day,true)+' and may already include this row. Move the opening balance before this cycle first.')
  // Corrections that cancel each other out hold nothing. What is left of them may be this row.
  const corrected=sum(opening.corrections.map(e=>cardDelta(e,source.card))),last=opening.corrections.at(-1)
  if(last&&Math.sign(corrected)===Math.sign(info.delta)&&Math.abs(corrected)>=Math.abs(info.delta))
    must(false,(opening.corrections.length>1?'Later balance corrections, '+fmt(corrected)+' in all up to ':'A balance correction of '+fmt(corrected)+' on ')+dateName(last.day,true)+
      ' may already include this row. If so, delete the correction in Activity and record the row here. If not, add the entry in Activity and link it here.')
  // Include wrong-type matches too: a pending typo is not grounds for another
  // debit or credit. Offset posting, legacy, and other uncertain cases stay manual.
  const candidates=await movementGuard(r,ctx,info.rows)
  const possible=candidates.filter(e=>cardDelta(e,source.card)===info.delta)
  for(const e of possible)if(!owned.has(e.id)&&!(await r.document<Reversed>('reversed:'+e.id)))must(false,'An existing card movement could be this row. Link or check it before creating another posting.')
  if(as==='payment'&&info.rows.length===1)for(const e of candidates){
    const row=info.rows[0],delta=cardDelta(e,source.card)
    if(e.kind==='emi-payment'&&paidCard(e)===source.card&&e.amount===info.delta&&delta!==info.delta&&
      (row.day===e.day||row.postedDay===e.day)&&!(await r.document<Reversed>('reversed:'+e.id)))
      must(false,'This amount matches a same-day EMI repayment including finance costs. Only the exact card credit can be matched; check the statement before posting.')
  }
  // A different source may not borrow a confirmed row and counter it with a
  // duplicate. A movement that another statement already accounts for is a
  // separate one, unless this row is dated on that very day.
  for(const e of possible)if(owned.has(e.id))must(owned.get(e.id)?.source===source.id||!info.rows.some(row=>row.day===e.day||row.postedDay===e.day),'A matching movement belongs to another statement. Check the cycle and source before posting.')
  if(info.rows.some(possibleEmiRow))for(const e of candidates){
    if(owned.get(e.id)?.source===source.id)continue
    const actual=await reviewEmiActual(r,e,source.card)
    if(!actual)continue
    const parts=info.components
    const overlapsActual=parts?emiParts.some(k=>parts[k]!==0)&&emiParts.every(k=>parts[k]===0||parts[k]===actual[k]):
      info.rows.length===1&&emiParts.some(k=>actual[k]>0&&actual[k]===info.rows[0].amount)
    must(!overlapsActual,'An actual EMI may already include this component. Compare the full installment and link its component lines; do not post a standalone duplicate.')
  }
  for(const origin of previous!.origins)if(origin.rows.some(row=>rows.has(row)))must(!(await reviewLineage(r,origin.entry)).current,'A posting created from this row is still active or has a replacement. Re-link it or correct it in Activity; do not post it again.')
  if(a.posting.kind==='refund'){
    const q=await r.document<import('./model').Claim>(a.posting.purchase)
    must(q?.type==='claim'&&(!q.shares.length||a.posting.allocation),'Choose the original purchase and explicitly allocate any shared refund.')
  }
}
export async function verifyReviewResult(r:Reader,source:StatementImport,previous:StatementReconciliation|undefined,cmd:StatementReviewCommand){
  const a=cmd.action
  if(a.type==='record-bill'){
    const s=await r.document<Statement>(targetBill(cmd)!)
    must(s?.type==='statement'&&live(s)&&billAgrees(s,source,previous!.cycle)&&
      (a.rounding===undefined?!s.roundingEntry:billRounding(s)===a.rounding),'The new bill no longer matches the reviewed statement and rounding. Nothing was saved.')
  }
  const id=targetEntry(cmd)
  if(!id)return
  const e=await r.entry(id);must(e,'The statement row has no saved movement.')
  const decision=a as Extract<StatementReviewCommand['action'],{type:'link'|'post'}>
  validateMovement(source,decision.rows,decision.type==='link'?decision.as:decision.posting.kind,e,await reviewEmiActual(r,e,source.card))
  if(decision.type==='post'){
    const ctx=await context(r,source.card,previous!.cycle)
    must(countsInReviewCycle(e,ctx),'The new movement fell outside the confirmed billing cycle. Nothing was saved.')
  }
  return movementEvidence(e,source.card)
}
