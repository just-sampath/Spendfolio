import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readCardAnalytics} from '../../src/data/cards/card-analytics'
import {projectCardLeg,summarizeCardActivity} from '../../src/domain/cards/card-analytics'
import type {Entry} from '../../src/domain/core/model'
import {cardBook,spend,Book} from '../support/book'

const directRepayment=async(b:Book,friend:number,amount=600_00)=>{
  await b.account('mira','person')
  const purchase=await b.run(spend(1000_00,{day:'2026-11-01',shares:[{person:'mira',amount:800_00}]}))
  await b.run({type:'plan',day:'2026-11-02',plan:{type:'plan',id:'direct',name:'Direct repayment',debt:'card',purchase,certainty:'exact',noCost:false,subsidy:0,
    installments:[{id:'row',due:'2026-11-10',principal:500_00,interest:80_00,fee:20_00,paidPrincipal:0,paidInterest:0,paidFee:0}]}})
  return b.run({type:'emi-payment',day:'2026-11-10',plan:'direct',installment:'row',funding:[
    ...friend?[{account:'mira',amount:friend}]:[],
    ...amount>friend?[{account:'bank',amount:amount-friend}]:[],
  ]})
}
const view=async(b:Book,card?:string)=>summarizeCardActivity((await readCardAnalytics(b.ledger,{card,mode:'calendar',today:'2026-12-22',month:'2026-11'})).current,{},7).totals

test('card analytics attributes a fully friend-funded mixed principal/fee repayment only to actual principal',async()=>{
  const b=await cardBook()
  await directRepayment(b,600_00)
  const t=await view(b)
  assert.deepEqual([t.payments,t.friendPayments,t.friendPaymentsUnallocated,t.legacyFinance],[500_00,500_00,0,100_00])
  assert.equal(await b.balance('card'),-500_00)
  await b.restorable()
})
test('mixed friend/own direct EMI funding reports guaranteed principal plus possible unallocated principal',async()=>{
  for(const [paid,confirmed,additional] of [[300_00,200_00,100_00],[50_00,0,50_00],[550_00,450_00,50_00],[0,0,0]]){
    const b=await cardBook()
    await directRepayment(b,paid)
    for(const card of [undefined,'card']){
      const t=await view(b,card)
      assert.deepEqual([t.payments,t.friendPayments,t.friendPaymentsUnallocated,t.legacyFinance],[500_00,confirmed,additional,100_00])
      assert.ok(t.friendPayments+t.friendPaymentsUnallocated<=t.payments)
    }
    await b.restorable()
  }
})
test('fee-only direct EMI repayment is finance cost, not friend-funded principal',async()=>{
  const b=await cardBook()
  await directRepayment(b,100_00,100_00)
  const t=await view(b)
  assert.deepEqual([t.payments,t.friendPayments,t.friendPaymentsUnallocated,t.legacyFinance],[0,0,0,100_00])
  assert.equal(await b.balance('card'),-1000_00)
  await b.restorable()
})
test('normal card payment attribution stays exact, and reversal signs cancel both confirmed and unresolved attribution',()=>{
  const common={id:'p',day:'2026-11-10',label:'Synthetic payment',own:300_00,amount:600_00,spend:0,income:0,cashIn:0,cashOut:300_00,cashback:0,refund:0,cardPaymentTo:'card',
    shares:[{person:'mira',amount:300_00}]}
  const ordinary:Entry={...common,kind:'card-payment',legs:[{account:'mira',delta:-300_00},{account:'bank',delta:-300_00},{account:'card',delta:600_00}]}
  const ordinaryImpact=projectCardLeg(ordinary,'card','ledger')!.impact
  assert.deepEqual([ordinaryImpact.payments,ordinaryImpact.friendPayments,ordinaryImpact.friendPaymentsUnallocated],[600_00,300_00,0])
  const direct:Entry={...common,kind:'emi-payment',spend:100_00,legs:[{account:'mira',delta:-300_00},{account:'bank',delta:-300_00},{account:'card',delta:500_00},{account:'@spend',delta:100_00}]}
  for(const e of [ordinary,direct]){
    // Exercise the pure projection's sign algebra, even though direct EMI
    // reversals are currently prohibited by the posting command.
    const reversal:Entry={...e,id:'rev',kind:'reversal',reversalKind:e.kind,linked:e.id,spend:-e.spend,legs:e.legs.map(l=>({...l,delta:-l.delta}))}
    const f=projectCardLeg(e,'card','ledger')!,r=projectCardLeg(reversal,'card','ledger')!
    const t=summarizeCardActivity({movement:[{...f,elapsed:9},{...r,elapsed:9}],scheduled:[]},{},7).totals
    assert.deepEqual([t.payments,t.friendPayments,t.friendPaymentsUnallocated],[0,0,0])
  }
})
