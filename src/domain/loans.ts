import type { Installment, LoanTerms, Plan } from './model'
import { addMonths, money, must, sum, validDay, installmentDue } from './math'

/** Monthly reducing-balance estimate; actual lender interest/fees remain manually recorded. */
export function monthlyInterest(principal:number,aprBps:number) {
  money(principal,true);must(Number.isInteger(aprBps)&&aprBps>=0&&aprBps<=10000,'Enter an annual rate from 0 to 100%.')
  return Number((BigInt(principal)*BigInt(aprBps)+60000n)/120000n)
}
export function loanForecast(principal:number,terms:LoanTerms,id:string):Installment[] {
  money(principal,true);money(terms.emi,true);validDay(terms.effective);const asOf=validDay(terms.asOf??terms.effective);must(asOf>=terms.effective&&validDay(terms.first)>asOf,'The next estimated due must follow the forecast date and rate effective date.')
  must(Number.isInteger(terms.months)&&terms.months>=1&&terms.months<=360,'Choose 1–360 remaining months.')
  must(terms.mode==='tenure'||terms.mode==='emi','Choose whether to preserve the EMI or remaining term.')
  monthlyInterest(principal,terms.aprBps)
  if(!principal)return []
  // Find the smallest whole-paise EMI which repays in the requested number of monthly periods.
  const completes=(emi:number)=>{let left=principal;for(let i=0;i<terms.months&&left>0;i++){const part=emi-monthlyInterest(left,terms.aprBps);if(part<=0)return false;left=Math.max(0,left-part)}return left===0}
  let emi=terms.emi
  if(terms.mode==='emi'){
    let lo=1,hi=sum([principal,monthlyInterest(principal,terms.aprBps)])
    while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(completes(mid))hi=mid;else lo=mid+1}emi=lo
  }
  money(emi)
  let left=principal;const rows:Installment[]=[]
  for(let i=0;i<360&&left>0;i++){
    const interest=monthlyInterest(left,terms.aprBps),part=Math.min(left,emi-interest)
    must(part>0,'The payment does not cover estimated monthly interest. Increase the EMI.')
    rows.push({id:id+':forecast:'+i,due:addMonths(terms.first,i),principal:part,interest,fee:0,paidPrincipal:0,paidInterest:0,paidFee:0});left-=part
  }
  must(!left,'The estimate cannot repay within 360 months. Increase the EMI.')
  return rows
}
export const paidRows=(p:Plan)=>p.installments.filter(i=>i.paidPrincipal||i.paidInterest||i.paidFee).map(i=>({...i,principal:i.paidPrincipal,interest:i.paidInterest,fee:i.paidFee}))
export const remainingMonths=(p:Plan,from:string)=>Math.max(1,p.installments.filter(i=>installmentDue(i)>0&&i.due>=from).length)
export const loanReserveId=(plan:string,account:string)=>'loan-reserve:'+plan+':'+account
export function reviseLoan(p:Plan,terms:LoanTerms,principal:number,id:string) {
  const history=paidRows(p)
  const forecast=loanForecast(principal,terms,id)
  p.loanTerms={...terms,emi:terms.mode==='tenure'?terms.emi:forecast.length?sum([forecast[0].principal,forecast[0].interest]):terms.emi,months:Math.max(1,forecast.length)}
  p.installments=[...history,...forecast];p.certainty='estimated'
  // Bound encrypted record size even for a 30 year mortgage and recurring extra payments.
  must(p.installments.length<=1000,'This repayment schedule is too long.')
}
