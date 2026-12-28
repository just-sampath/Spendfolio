import type { Entry, Statement } from '../domain/model'
import { monthEnd, validMonth } from '../domain/math'
import type { Filters } from './queries'

/** A recorded cycle preserves explicit after-close issuer allocations, even when
 * the transaction and the closing date coincide. Calendar views use dates alone. */
export type MovementCycle={start?:string;after?:Statement;closing?:Statement}
export function afterClose(e:Entry,s:Statement|undefined) {
  return Boolean(s&&e.day===s.close&&(e.statementCredit?.id===s.id||e.statementAllocations?.some(a=>a.id===s.id)||!e.statementAllocations&&['card-payment','emi-payment'].includes(e.kind)&&e.statement===s.id))
}
export function inMovementCycle(e:Entry,cycle:MovementCycle|undefined) {
  if(!cycle)return true
  if(afterClose(e,cycle.closing))return false
  if(cycle.start&&e.day<cycle.start)return afterClose(e,cycle.after)
  return true
}
const nextDay=(day:string)=>new Date(Date.parse(day+'T00:00:00Z')+86_400_000).toISOString().slice(0,10)
export function cardMovementSelection(card:string,bills:readonly Statement[],choice:string,calendar:string,today:string):{filters:Filters;movementCycle?:MovementCycle} {
  const latest=bills.toSorted((a,b)=>b.close.localeCompare(a.close))[0]
  if(choice==='calendar'){
    validMonth(calendar)
    return {filters:{account:card,from:calendar+'-01',through:monthEnd(calendar)}}
  }
  const statement=bills.find(s=>s.id===choice)
  if(statement){
    // Only an adjacent immediately preceding cycle can contribute closing-day
    // after-close movements. Do not invent dates for a missing statement period.
    const previous=bills.find(s=>s.close<statement.start&&nextDay(s.close)===statement.start)
    return {filters:{account:card,from:previous?.close??statement.start,through:statement.close},movementCycle:{start:statement.start,after:previous,closing:statement}}
  }
  if(choice==='unbilled'&&latest)return {filters:{account:card,from:latest.close,through:today},movementCycle:{start:nextDay(latest.close),after:latest}}
  return {filters:{account:card}}
}
