import type { Command, Correction, Deletion, Document, Id, Reader, Reversed } from '../domain/model'
import { sameImportPeriod, statementImportId } from '../domain/statement-import'
import type { StatementImport } from '../domain/statement-import'
import { canonical, must, sum, today } from '../domain/math'
import { cardDelta } from '../domain/statements'
import {
  billAgrees, canDiscardStatementReview, dayDistance, isReviewLink, movementEvidence, overlaps, reduceReview, replayRecordedReviewChild, reviewId, sameCycle, targetBill, targetEntry, validateMovement, validateReviewCommand,
} from '../domain/statement-reconciliation'
import type { StatementReconciliation, StatementReviewCommand } from '../domain/statement-reconciliation'
import { reviewEmiActual, reviewLineage } from '../domain/statement-reconciliation-work'

const need=(ok:unknown,text:string):void=>must(ok,'Book integrity: '+text+' Nothing was replaced.')
interface Event<T>{command:T;revision:number}
type BillCommand=Extract<Command,{type:'statement'|'statement-withdraw'}>
type Linked=Pick<Reader,'document'|'entry'>
/** Authenticate current review documents by replaying their compact decision
 * history, and validate the actual movements, statement witnesses, and CAS
 * children independently. Live amounts/row status are never trusted from a backup. */
export class ReviewIntegrity {
  readonly reviews:Event<StatementReviewCommand>[]=[]
  readonly children=new Map<Id,Event<Command>[]>()
  readonly billHistory=new Map<Id,Event<BillCommand>[]>()
  readonly imports=new Map<Id,number>()
  readonly discards=new Map<Id,number>()
  readonly reactivations=new Map<Id,{next:Id;revision:number}>()
  readonly hasReviews:boolean
  constructor(readonly docs:Map<Id,Document>,readonly read:Linked,readonly legacy:boolean){
    this.hasReviews=[...docs.values()].some(d=>d.type==='statement-reconciliation')
  }
  see(c:Command,revision:number,parent?:Id,attachment?:string){
    if(c.type==='statement-review'){
      need(!parent&&!attachment&&!c.receipt&&c.expectedRevision+1===revision,'Invalid statement review operation or revision.')
      this.reviews.push({command:c,revision})
    }
    if(c.type==='statement-import')this.imports.set(c.staged.id,revision)
    if(c.type==='statement-import-reactivate'){
      const from=this.docs.get(c.previous)
      must(from?.type==='statement-import'&&!this.reactivations.has(c.previous),
        'Book integrity: A discarded statement placement cannot be reused twice. Nothing was replaced.')
      const next=statementImportId(from.sourceHash,c.id)
      this.imports.set(next,revision)
      this.reactivations.set(c.previous,{next,revision})
    }
    if(c.type==='statement-import-discard'){
      const s=this.docs.get(c.importId)
      need(!this.discards.has(c.importId)&&s?.type==='statement-import'&&s.discarded?.operation===c.id&&s.discarded.day===c.day,
        'A discarded statement does not match its audit operation.')
      this.discards.set(c.importId,revision)
    }
    if(this.hasReviews&&(c.type==='statement'||c.type==='statement-withdraw')){
      const id=c.type==='statement'?c.statement.id:c.statement,history=this.billHistory.get(id)??[]
      history.push({command:c,revision});this.billHistory.set(id,history)
    }
  }
  addChild(parent:Id,command:Command,revision:number){
    const children=this.children.get(parent)??[]
    children.push({command,revision});this.children.set(parent,children)
  }
  private async historicalRounding(id:Id,card:Id,through:number){
    let close:string|undefined,total=0
    for(const {command:c,revision} of this.billHistory.get(id)??[]){
      if(revision>through)break
      if(c.type==='statement-withdraw'){total=0;close=undefined;continue}
      if(c.statement.close!==close){total=0;close=c.statement.close}
      const e=await this.read.entry(c.id)
      if(e?.kind==='statement-rounding'&&e.linked===id&&e.day===close)total=sum([total,-cardDelta(e,card)])
    }
    return total
  }
  private async effectiveAt(id:Id,through:number,revisionOf:(id:Id)=>number|undefined){
    const seen=new Set<Id>()
    for(let current:Id|undefined=id;current;){
      need(!seen.has(current)&&seen.size<2048,'A reviewed posting has an invalid correction history.')
      seen.add(current)
      const e=await this.read.entry(current),created=revisionOf(current)
      if(!e||created!==undefined&&created>through)return
      const marker=await this.read.document<Reversed>('reversed:'+current)
      if(!marker||(revisionOf(marker.by)??0)>through)return current
      if(e.voided?.how==='deleted')current=(await this.read.document<Deletion>('deletion:'+current))?.restored
      else if(e.voided?.how==='corrected')current=(await this.read.document<Correction>(marker.by.replace(/:reversal$/,'')))?.replacement
      else return
    }
  }
  async validate(revisionOf:(id:Id)=>number|undefined,check:()=>void){
    const records=new Map<Id,StatementReconciliation>(),revisions=new Set<number>(),active=new Map<string,Id>()
    const last=new Map<Id,StatementReviewCommand>(),createdBill=new Set<Id>()
    const discardAt=(id:Id)=>this.discards.get(id)??Infinity
    const publishedSources=[...this.docs.values()].filter((x):x is StatementImport=>x.type==='statement-import')
    const activeHashes=new Set<string>()
    for(const s of publishedSources){
      check()
      if(!s.discarded){
        need(!activeHashes.has(s.sourceHash),'The same source bytes have multiple active review placements.')
        activeHashes.add(s.sourceHash)
        continue
      }
      const discarded=this.discards.get(s.id),handoff=this.reactivations.get(s.id)
      need((this.imports.get(s.id)??Infinity)<(discarded??-Infinity),'A discarded statement is missing a later audit operation.')
      need(s.discarded.reusedBy===handoff?.next&&(!handoff||discarded!<handoff.revision&&this.imports.get(handoff.next)===handoff.revision),
        'A reused statement is missing a later reactivation audit.')
    }
    this.reviews.sort((a,b)=>a.revision-b.revision)
    for(const history of this.billHistory.values())history.sort((a,b)=>a.revision-b.revision)
    for(const {command:c,revision} of this.reviews){
      check()
      need(!revisions.has(revision),'Two review operations claim the same vault revision.');revisions.add(revision)
      const s=this.docs.get(c.importId),old=records.get(c.importId)
      must(s?.type==='statement-import'&&(this.imports.get(s.id)??Infinity)<revision&&revision<discardAt(s.id),
        'Book integrity: A review has no active source at its audit revision. Nothing was replaced.')
      validateReviewCommand(c,s,old)
      const expected=replayRecordedReviewChild(s,old,c),child=this.children.get(c.id)??[]
      need(expected?child.length===1&&child[0].revision===revision&&canonical(child[0].command)===canonical(expected):child.length===0,'A statement review is missing its exact atomic child or has an unexpected posting.')
      const a=c.action
      last.set(s.id,c);if(a.type==='record-bill')createdBill.add(s.id)
      if(a.type==='cycle'){
        if(old&&!sameCycle(old.cycle,a.cycle))for(const origin of old.origins)
          need(!(await this.effectiveAt(origin.entry,c.expectedRevision,revisionOf)),'A review changed its confirmed cycle while a source posting was still active.')
        need(dayDistance(a.cycle.start,a.cycle.close)<=93&&![...records.values()].some(x=>x.card===s.card&&x.source!==s.id&&
          discardAt(x.source)>=revision&&overlaps(x.cycle,a.cycle)),'A statement review overlaps another confirmed review cycle.')
        need(!publishedSources.some(x=>x.card===s.card&&x.id!==s.id&&(this.imports.get(x.id)??Infinity)<revision&&
          discardAt(x.id)>=revision&&sameImportPeriod(x.data.period,a.cycle)),'A review duplicates a different staged PDF cycle.')
      }
      if(a.type==='dismiss'||a.type==='post'||a.type==='link'){
        const rows=new Set(a.type==='dismiss'?[a.row]:a.rows.map(ref=>ref.row))
        need(!old?.decisions.some(d=>isReviewLink(d)&&d.rows.some(ref=>rows.has(ref.row))),'A later statement decision overwrote an active link without clearing it.')
      }
      if(a.type==='post'&&old){
        const rows=new Set(a.rows.map(x=>x.row))
        for(const origin of old.origins.filter(x=>x.rows.some(row=>rows.has(row))))
          need(!(await this.effectiveAt(origin.entry,c.expectedRevision,revisionOf)),'A live source posting was duplicated after its review decision was cleared.')
      }
      let evidence
      const id=targetEntry(c)
      if(id){
        const e=await this.read.entry(id),recorded=revisionOf(id)
        must(e&&(a.type==='post'?recorded===revision:recorded!==undefined?recorded<revision:this.legacy),'Book integrity: A review has a missing movement or points to a future posting. Nothing was replaced.')
        const marker=await this.read.document<Reversed>('reversed:'+id)
        need(!marker||(revisionOf(marker.by)??0)>revision,'A review linked to a movement that was already cancelled.')
        if(a.type==='post'||a.type==='link'){
          validateMovement(s,a.rows,a.type==='post'?a.posting.kind:a.as,e,await reviewEmiActual(this.read,e,s.card))
          evidence=movementEvidence(e,s.card)
        }
        need(!active.has(s.card+'|'+id),'A card movement is assigned to more than one source row.')
      }
      const associated=targetBill(c)
      if(associated&&old&&(a.type==='attach-bill'||a.type==='record-bill')){
        need(!old.bill&&![...records.values()].some(x=>x.source!==s.id&&x.bill?.id===associated),'A bill was attached twice or replaced without detaching it.')
        const bill=this.docs.get(associated)
        must(bill?.type==='statement'&&bill.card===s.card,'Book integrity: A review has no matching statement document. Nothing was replaced.')
        const history=this.billHistory.get(associated)??[],prior=history.filter(x=>x.revision<=revision).at(-1)
        if(prior?.command.type==='statement'){
          const facts={...bill,...prior.command.statement}
          need(billAgrees(facts,s,old.cycle)&&(a.type==='record-bill'?prior.revision===revision:prior.revision<revision),'Statement review dates, amounts or chronology differ from the recorded issuer bill.')
        }else need(this.legacy&&!prior&&a.type==='attach-bill','A statement review refers to a bill that was withdrawn or missing at confirmation.')
        if(a.type==='attach-bill'&&a.rounding!==undefined&&prior?.command.type==='statement')
          need(await this.historicalRounding(associated,s.card,revision)===a.rounding,'An attached review confirms rounding that was not posted on this bill.')
        if(a.type==='record-bill'){
          const e=await this.read.entry(expected!.id)
          need(a.rounding===undefined?!e:e?.kind==='statement-rounding'&&e.linked===associated&&e.day===old.cycle.close&&cardDelta(e,s.card)===-a.rounding,'A reviewed bill is missing the exact separately posted issuer adjustment.')
        }
      }
      const now=reduceReview(s,old,c,evidence)
      for(const d of old?.decisions.filter(isReviewLink)??[])active.delete(s.card+'|'+d.movement.entry)
      for(const d of now.decisions.filter(isReviewLink))active.set(s.card+'|'+d.movement.entry,now.source)
      records.set(s.id,now)
    }
    for(const d of this.docs.values())if(d.type==='statement-reconciliation'){
      need(d.id===reviewId(d.source)&&d.updatedOn<=today()&&canonical(d)===canonical(records.get(d.source)),'Statement reconciliation differs from its confirmed decision history.')
    }
    const effective=new Set<string>()
    for(const x of records.values()){
      check()
      need(this.docs.get(x.id)?.type==='statement-reconciliation','A statement review decision record is missing.')
      const s=this.docs.get(x.source) as StatementImport
      if(s.discarded){
        need(s.discarded.day>=x.updatedOn&&canDiscardStatementReview(x,last.get(s.id))&&!createdBill.has(s.id),
          'A discarded source has row decisions, postings or a bill review.')
        continue
      }
      need(!publishedSources.some(s=>s.card===x.card&&s.id!==x.source&&!s.discarded&&sameImportPeriod(s.data.period,x.cycle)),'Two saved PDF sources claim the same confirmed card cycle.')
      const liveOrigins=new Set<Id>()
      for(const origin of x.origins){
        check()
        const effective=await reviewLineage(this.read,origin.entry)
        if(!effective.current)continue
        for(const row of origin.rows){
          need(!liveOrigins.has(row),'An old source posting and its replacement are both active.')
          liveOrigins.add(row)
        }
      }
      for(const d of x.decisions.filter(isReviewLink)){
        check()
        const {current}=await reviewLineage(this.read,d.movement.entry)
        if(!current)continue
        const k=x.card+'|'+current
        need(!effective.has(k),'Two source decisions claim the same current movement after restoration or correction.')
        effective.add(k)
      }
    }
  }
}
