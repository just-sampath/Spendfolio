import type { Day, Entry, Id, Paise, Plan, Reader, Statement } from './model'
import { canonical, sum } from './math'
import { baseKind, canPostNextCycle, cardDelta, closingLedger } from './statements'
import type { BillTotals } from './statements'

type IssuerBill=Pick<Statement,'id'|'card'|'start'|'close'|'withdrawn'>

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
export function explicitChargeBill<T extends IssuerBill>(e:Entry,card:Id,bills:ReadonlyMap<Id,T>){
  const id=explicitChargeId(e),bill=id?bills.get(id):undefined
  return bill?.card===card&&!bill.withdrawn?bill:undefined
}

/** Find explicit cross-cycle charges even before the usual indexed date range.
 * The plan identifies only the relevant days; the ledger supplies the amount. */
export async function movedIssuerCharges(r:Reader,card:Id,bills:ReadonlyMap<Id,IssuerBill>,through:Day,minDestination:Day){
  if(![...bills.values()].some(s=>s.card===card&&!s.withdrawn&&s.close>=minDestination))return []
  const plans=r.related?await r.related<Plan>('plan','debt',card):(await r.list<Plan>('plan')).filter(p=>p.debt===card)
  const months=new Map<string,Set<Day>>()
  for(const p of plans)for(const actual of [...p.installments.map(i=>i.actual),p.closeBill]){
    const bill=actual?.statement?bills.get(actual.statement):undefined
    if(!actual||!bill||bill.card!==card||bill.withdrawn||bill.close<minDestination||actual.day>=bill.start||actual.day>through)continue
    const month=actual.day.slice(0,7),days=months.get(month)??new Set<Day>()
    days.add(actual.day);months.set(month,days)
  }
  const result:Entry[]=[]
  for(const days of months.values()){
    const sorted=[...days].sort()
    for(const e of await r.movements(card,sorted[0],sorted.at(-1)!)){
      if(!days.has(e.day))continue
      const bill=explicitChargeBill(e,card,bills)
      if(bill&&bill.close>=minDestination&&e.day<bill.start)result.push(e)
    }
  }
  return result
}

/** An explicitly moved charge was not yet owed on the issuer side before its
 * destination close. Don't subtract it twice if this cycle already deferred it. */
export function issuerClosingLedger(raw:Paise,totals:Partial<BillTotals>,cycle:{card:Id;close:Day;start?:Day},
  entries:Iterable<Entry>,bills:ReadonlyMap<Id,IssuerBill>){
  const {card,close,start}=cycle
  const outside:Paise[]=[]
  for(const e of entries){
    if(e.day>close)continue
    const pinned=explicitChargeBill(e,card,bills)
    if(!pinned)continue
    const deferred=Boolean(start&&e.day>=start&&e.nextCycle?.includes(card)),pending=pinned.close>close
    if(pending!==deferred)outside.push((pending?-1:1)*cardDelta(e,card))
  }
  return sum([closingLedger(raw,totals),...outside])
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
