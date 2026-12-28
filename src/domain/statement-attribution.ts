import type { Entry, Id, Statement } from './model'
import { canonical, sum } from './math'
import { baseKind, canPostNextCycle, cardDelta, live } from './statements'

/** Explicit ownership beats date inference, including across an unrecorded cycle. */
export function explicitChargeBill(e:Entry,card:Id,bills:ReadonlyMap<Id,Statement>){
  const bill=e.statement&&canPostNextCycle(baseKind(e))?bills.get(e.statement):undefined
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
