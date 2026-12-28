import type { Day, Entry, Id, Plan, Statement } from './model'
import { canonical, sum } from './math'
import { baseKind, canPostNextCycle, cardDelta, live } from './statements'

/** Explicit ownership beats date inference, including across an unrecorded cycle. */
export const explicitChargeId=(e:Entry)=>canPostNextCycle(baseKind(e))?e.statement:undefined
/** The plan projection identifies precisely which older issuer days have an
 * installment or closure pointing to this bill. Read those postings by scope,
 * not every entry in the gap from the last recorded close. */
export function earlierChargeDates(p:Pick<Plan,'installments'|'closeBill'>,bill:Id,before:Day){
  const days=new Set<Day>()
  for(const i of p.installments)if(i.actual?.statement===bill&&i.actual.day<before)days.add(i.actual.day)
  if(p.closeBill?.statement===bill&&p.closeBill.day<before)days.add(p.closeBill.day)
  return days
}
export function explicitChargeBill(e:Entry,card:Id,bills:ReadonlyMap<Id,Statement>){
  const id=explicitChargeId(e),bill=id?bills.get(id):undefined
  return bill?.card===card&&live(bill)?bill:undefined
}

/** Corrections are permanent audit rows, but only their net counts as issuer
 * activity. Match the bill AND original close so unrelated adjustments never cancel. */
export function netIssuerRounding(entries:Iterable<Entry>,card:Id,bills:ReadonlyMap<Id,Statement>){
  const groups=new Map<string,{first:Entry;active?:Entry;delta:number}>()
  for(const e of entries){
    if(e.kind!=='statement-rounding'||e.hidden)continue
    const key=canonical([e.linked,e.day])
    const g=groups.get(key)??{first:e,delta:0}
    g.delta=sum([g.delta,cardDelta(e,card)])
    const bill=e.linked?bills.get(e.linked):undefined
    if(bill?.roundingEntry===e.id&&bill.close===e.day&&!e.roundingUndo)g.active=e
    groups.set(key,g)
  }
  return [...groups.values()].flatMap(({first,active,delta})=>delta?
    [{...(active??first),amount:Math.abs(delta),legs:[{account:card,delta}]}]:[])
}
