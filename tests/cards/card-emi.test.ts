import assert from 'node:assert/strict'
import { test } from 'node:test'
import { billTotal, cardQuote, estimateCardEmi, expectedRow } from '../../src/domain/cards/card-emi'
import { principalFree, principalLeft, sum } from '../../src/domain/core/math'
import type { Account, CardTerms, Claim, Command, Plan } from '../../src/domain/core/model'
import { Ledger, MemoryAdapter } from '../../src/data/core/repository'
import { cardBook, emi, posting, spend } from '../support/book'

const i=(rupees:number)=>Math.round(rupees*100)
const date='2026-05-03'
const root:CardTerms={offer:'upfront',checkout:i(35000),payInFull:i(35000),down:0,booked:0,aprBps:1400,booking:'2026-04-03',basis:'30-day',firstDays:30,gstBps:1800,feeExGst:i(299),offset:0}
const get=async(l:Ledger,id:string)=>(await l.document<Plan>(id))!
test('golden Indian No Cost EMI: discounted PV, exact interest/GST, fee and first statement',()=>{
  const q=estimateCardEmi(root,6,date)
  const total=q.installments.map(expectedRow)
  assert.equal(q.terms.booked,3361416)
  assert.equal(q.terms.offset,138584)
  assert.equal(sum(total.map(r=>r.interest)),138584)
  assert.equal(sum(total.map(r=>r.interestGst)),24945)
  assert.equal(total[0].fee+total[0].feeGst,35282)
  assert.equal(billTotal(total[0]),625674)
  assert.equal(sum(total.map(billTotal)),3560227)
  assert.equal(q.installments.at(-1)?.roundingDelta,-1)
})
test('true 0%, partial non-financed checkout, issuer GST override and irregular first periods',()=>{
  const zero=estimateCardEmi({...root,offer:'zero',aprBps:0,down:i(5000),feeTaxOverride:4200},6,date)
  assert.equal(zero.terms.booked,i(30000))
  assert.equal(sum(zero.installments.map(r=>r.interest)),0)
  assert.equal(zero.installments[0].feeGst,4200)
  const short=estimateCardEmi({...root,firstDays:20},6,date)
  const irregular=estimateCardEmi({...root,basis:'actual-365',firstDays:46},6,date)
  assert.ok(short.terms.booked>irregular.terms.booked)
  assert.throws(()=>estimateCardEmi({...root,offer:'zero'},6,date),/zero interest/)
  assert.throws(()=>estimateCardEmi({...root,booked:i(34000),offset:i(1200)},6,date),/plus booked/)
})
let seq=0
const meta=(day:string,label='Issuer update')=>({id:'emi-test-'+ ++seq,label,day})
const bal=(l:Ledger,id:string)=>l.document<Account>(id).then(x=>x?.balance)
async function setup(terms:CardTerms) {
  const l=new Ledger(new MemoryAdapter())
  for(const [id,kind,opening] of [['card','card',0],['bank','bank',i(70000)],['friend','person',0]] as const)await l.command({...meta('2026-04-01',id),type:'account',account:{type:'account',id,kind,name:id,balance:0,limit:kind==='card'?i(200000):undefined},opening})
  const {installments,terms:resolved}=estimateCardEmi(terms,6,date)
  const purchase={...meta('2026-04-03','Laptop'),type:'purchase' as const,category:'shopping',shares:[{person:'friend',amount:i(1000)}],funding:[{account:'card',amount:resolved.checkout-resolved.down-(resolved.offer==='upfront'?resolved.offset:0)},...(resolved.down?[{account:'bank',amount:resolved.down}]:[])]}
  await l.command(purchase)
  const plan:Plan={type:'plan',id:'plan',name:'Laptop EMI',debt:'card',purchase:purchase.id,certainty:'estimated',noCost:resolved.offer==='upfront'||resolved.offer==='cashback',subsidy:resolved.offset,installments,cardTerms:resolved}
  await l.command({...meta('2026-04-03'),type:'plan',plan})
  return {l,plan,purchase}
}
test('conversion and billed principal transfer liability once; direct friend card funding does not duplicate costs',async()=>{
  const {l,plan,purchase}=await setup(root)
  assert.equal(await bal(l,'card'),-3361416)
  const convert={...meta('2026-04-03'),type:'emi-convert' as const,plan:'plan'}
  await Promise.all([l.command(convert),l.command(convert)])
  assert.equal(await bal(l,'card'),0);assert.equal(await bal(l,'emi:plan'),-3361416)
  const actual={...expectedRow(plan.installments[0]),day:date}
  await l.command({...meta(date),type:'emi-bill',plan:'plan',installment:plan.installments[0].id,actual})
  assert.equal(await bal(l,'card'),-625674)
  assert.equal(await bal(l,'emi:plan'),-2817300)
  const march=(await l.month('2026-04'))!, may=(await l.month('2026-05'))!
  assert.equal(march.spend,3261416);assert.equal(may.spend,625674-544116)
  await l.command({...meta(date),type:'card-payment',card:'card',funding:[{account:'bank',amount:i(2500)},{account:'friend',amount:i(500)}],purchase:purchase.id})
  assert.equal(await bal(l,'card'),-325674);assert.equal(await bal(l,'friend'),i(500))
  assert.equal(await bal(l,'emi:plan'),-2817300);assert.equal((await get(l,'plan')).installments[0].actual?.day,date)
  assert.equal((await l.document<Claim>(purchase.id))?.shares[0].settled,i(500))
  await assert.rejects(l.command({...meta(date),type:'emi-bill',plan:'plan',installment:plan.installments[0].id,actual}),/already posted/)
  await assert.rejects(l.command({...meta(date),type:'emi-convert',plan:'plan'}),/another conversion/)
})
test('pending cashback is not money; refund does not foreclose; posted clawback and closure stay separate',async()=>{
  const {l,plan,purchase}=await setup({...root,offer:'cashback',offset:i(1450),feeExGst:0})
  const t=plan.cardTerms!
  assert.equal(cardQuote(plan).realizedEstimate-cardQuote(plan).expected,t.offset)
  assert.equal(await bal(l,'card'),-t.booked)
  const before=await bal(l,'bank')
  await l.command({...meta('2026-04-04'),type:'emi-convert',plan:plan.id})
  await l.command({...meta(date),type:'emi-offset',plan:plan.id,account:'bank',amount:i(1450),clawback:false})
  assert.equal(await bal(l,'bank'),before!+i(1450))
  await l.command({...meta(date),type:'refund',account:'card',amount:i(500),purchase:purchase.id})
  await l.command({...meta(date),type:'emi-offset',plan:plan.id,account:'bank',amount:i(250),clawback:true})
  assert.equal(await bal(l,'emi:plan'),-t.booked)
  assert.equal(principalLeft(await get(l,plan.id)),t.booked)
  assert.equal((await l.month('2026-05'))?.cashback,i(1200))
  const actual={day:date,principal:t.booked,interest:0,interestGst:0,fee:25000,feeGst:4500,adjustment:0,remaining:0}
  const transfer:Command={...meta(date),type:'emi-close',plan:plan.id,actual}
  await l.command(transfer)
  assert.equal(await bal(l,'emi:plan'),0);assert.equal(principalLeft(await get(l,plan.id)),0)
  assert.equal((await l.month('2026-05'))?.income,0)
  await assert.rejects(l.command({...transfer,id:'second-close'}),/before recording/)
})
/** ₹100 on a card, with `booked` of it converted and the first instalment billed at `billed`. */
async function partlyConverted(booked:number,count:number,billed:number) {
  const b=await cardBook()
  const part=(id:string,amount:number,rows:number)=>{const c=emi(id,'buy',amount,rows);Object.assign(c.plan.cardTerms,{checkout:i(100),payInFull:i(100)});return c}
  await b.run({...spend(i(100)),id:'buy',day:'2026-11-05'})
  await b.run(part('one',booked,count));await b.run({type:'emi-convert',day:'2026-11-06',plan:'one'})
  await b.run({type:'emi-bill',day:'2026-12-05',plan:'one',installment:'one:0',actual:posting('2026-12-05',billed)})
  const another=(amount:number)=>b.run(part('two',amount,1))
  return {b,another}
}
test('a purchase goes on EMI once, whatever its instalments turned out to be',async()=>{
  const full=async()=>partlyConverted(i(100),5,i(60))
  const revised=await full()
  await revised.b.run({type:'requote',day:'2026-12-06',plan:'one',certainty:'exact',installments:emi('new','buy',i(40),2).plan.installments.map((row,n)=>({...row,due:'2027-0'+(n+1)+'-05'}))})
  const closed=await full()
  await closed.b.run({type:'emi-close',day:'2026-12-06',plan:'one',actual:posting('2026-12-06',i(40))})
  for(const {b,another} of [await full(),revised,closed]){
    const card=await b.balance('card')
    await assert.rejects(another(i(40)),/did not fund enough/)
    await assert.rejects(another(1),/did not fund enough/)
    assert.equal(await b.balance('card'),card)
    await b.restorable()
  }
})
test('the part of a purchase that is not on EMI can still be converted after a smaller instalment',async()=>{
  const {b,another}=await partlyConverted(i(60),3,i(5))
  await assert.rejects(another(i(40)+1),/did not fund enough/)
  await another(i(40))
  const claim=(await b.ledger.document<Claim>('buy'))!,plans=[await b.plan('one'),await b.plan('two')]
  assert.equal(principalFree(claim,'card',plans),0)
  assert.equal(principalFree(claim,'card',[plans[0],{...plans[1],cancelled:'2026-12-06'}]),i(40))
  await b.run({type:'emi-convert',day:'2026-12-06',plan:'two'})
  assert.equal(await b.balance('card'),-i(5));assert.equal(await b.balance('emi:one'),-i(55));assert.equal(await b.balance('emi:two'),-i(40))
  await b.restorable()
})
test('a backup with more of a purchase on EMI than the card paid is refused',async()=>{
  const {b}=await partlyConverted(i(100),5,i(60))
  await b.run({...spend(i(40)),id:'other',day:'2026-11-05'});await b.run(emi('two','other',i(40),2));await b.restorable()
  const documents=b.adapter.records.get('documents')!,plan=documents.get('two') as Plan
  const claims=['buy','other'].map(id=>documents.get(id) as Claim)
  documents.set('two',{...plan,purchase:'buy'})
  documents.set('buy',{...claims[0],plans:['one','two']});documents.set('other',{...claims[1],plans:[]})
  await assert.rejects(b.restorable(),/on plans than its card/)
  documents.set('buy',{...claims[0],plans:['one','gone']})
  documents.set('two',plan);documents.set('other',claims[1])
  await assert.rejects(b.restorable(),/link is not reciprocal/)
  for(const plans of [undefined,'one',['one','one']]){
    documents.set('buy',{...claims[0],plans})
    await assert.rejects(b.restorable(),/Invalid purchase plans/)
  }
})
/** A plan for debt on the card that names no purchase. */
const standalone=(id:string,amount:number)=>{
  const {plan,...command}=emi(id,'',amount,2,'2026-12-05')
  const {purchase:_,cardTerms:__,...rest}=plan
  return {...command,plan:rest}
}
const twice=/already covers this debt/,tooMuch=/Record the debt draw first/
test('a card debt is on one plan, whether or not the plan names its purchase',async()=>{
  const b=await cardBook()
  await b.run({...spend(i(100)),id:'buy',day:'2026-11-05'})
  await b.run(standalone('alone',i(100)));const before=await b.balance('bank')
  await assert.rejects(b.run(emi('linked','buy',i(100),2)),twice)
  const small=emi('linked','buy',2,2);Object.assign(small.plan.cardTerms,{checkout:i(100),payInFull:i(100)})
  await assert.rejects(b.run(small),twice)
  await b.run({type:'emi-payment',day:'2026-12-05',plan:'alone',installment:'alone:0',funding:[{account:'bank',amount:i(50)}],id:'paid'})
  await assert.rejects(b.run(emi('linked','buy',i(100),2)),twice)
  await assert.rejects(b.run({type:'plan-cancel',day:'2026-12-04',plan:'alone'}),/before its latest recorded payment/)
  // The way out keeps the payment, and nothing is planned for the rest until the purchase has its EMI.
  await b.run({type:'plan-cancel',day:'2026-12-06',plan:'alone'})
  const docs=b.adapter.records.get('documents')!,cancelled=docs.get('alone') as Plan
  docs.set('alone',{...cancelled,cancelled:'2026-12-04'})
  await assert.rejects(b.restorable(),/after its cancellation date/)
  docs.set('alone',cancelled)
  assert.equal(await b.balance('card'),-i(50));assert.equal(await b.balance('bank'),before-i(50));assert.equal(principalLeft(await b.plan('alone')),0)
  await assert.rejects(b.run({type:'emi-payment',day:'2026-12-06',plan:'alone',installment:'alone:1',funding:[{account:'bank',amount:i(50)}]}),/cancelled/)
  await b.restorable()
  await b.run(emi('linked','buy',i(100),2))
  await assert.rejects(b.run(standalone('again',2)),tooMuch)
  await b.restorable()
})
test('a fully paid standalone card plan cannot be cancelled and a paid loan plan gives an honest refusal',async()=>{
  const b=await cardBook()
  await b.run({...spend(i(100)),id:'buy',day:'2026-11-05'})
  await b.run(standalone('alone',i(100)))
  for(const n of [0,1])await b.run({type:'emi-payment',day:'2026-12-0'+(5+n),plan:'alone',installment:'alone:'+n,funding:[{account:'bank',amount:i(50)}]})
  await assert.rejects(b.run({type:'plan-cancel',day:'2026-12-07',plan:'alone'}),/real postings/)
  const docs=b.adapter.records.get('documents')!,finished=docs.get('alone') as Plan
  docs.set('alone',{...finished,cancelled:'2026-12-07'})
  await assert.rejects(b.restorable(),/still has postings/)
  docs.set('alone',finished)
  await b.restorable()

  await b.run({type:'account',day:'2026-11-01',account:{type:'account',id:'loan',name:'Loan',kind:'loan',balance:0},opening:0})
  await b.run({...spend(i(100)),id:'loan-buy',day:'2026-11-05',funding:[{account:'loan',amount:i(100)}]})
  const base=standalone('loan-alone',i(100))
  await b.run({...base,plan:{...base.plan,debt:'loan'}})
  await b.run({type:'emi-payment',day:'2026-12-05',plan:'loan-alone',installment:'loan-alone:0',funding:[{account:'bank',amount:i(50)}]})
  const linked=standalone('loan-linked',i(100))
  await assert.rejects(
    b.run({...linked,plan:{...linked.plan,debt:'loan',purchase:'loan-buy'}}),
    /already covers this debt and cannot be cancelled/,
  )
  await b.restorable()
})
test('a refused plan asks to cancel only what can be cancelled, and doing so makes room',async()=>{
  const onLoan=(id:string,amount:number,purchase?:string)=>{const c=standalone(id,amount);return {...c,plan:{...c.plan,name:'Plan '+id,debt:'loan',...(purchase?{purchase}:{})}}}
  const loanBook=async()=>{
    const b=await cardBook()
    await b.run({type:'account',day:'2026-11-01',account:{type:'account',id:'loan',name:'Loan',kind:'loan',balance:0},opening:0})
    await b.run({...spend(i(1000)),id:'buy',day:'2026-11-05',funding:[{account:'loan',amount:i(1000)}]})
    return b
  }
  // A forecast with a rate cannot be cancelled, even with nothing paid.
  const rated=await loanBook();await rated.run(onLoan('rated',i(1000)))
  await rated.run({type:'loan-revise',day:'2026-11-10',plan:'rated',terms:{aprBps:900,emi:i(200),months:6,first:'2026-12-05',mode:'tenure',effective:'2026-11-10'}})
  await assert.rejects(rated.run({type:'plan-cancel',day:'2026-11-11',plan:'rated'}),/cannot be cancelled/)
  await assert.rejects(rated.run(onLoan('linked',i(1000),'buy')),/already covers this debt and cannot be cancelled/)
  // Beside a paid plan, only the unpaid one is named. It makes room for its own amount and no more.
  const mixed=await loanBook();await mixed.run(onLoan('paid',i(400)));await mixed.run(onLoan('unpaid',i(600)))
  await mixed.run({type:'emi-payment',day:'2026-12-05',plan:'paid',installment:'paid:0',funding:[{account:'bank',amount:i(200)}]})
  await assert.rejects(mixed.run(onLoan('linked',i(700),'buy')),/already covers this debt and cannot be cancelled/)
  await assert.rejects(mixed.run(onLoan('linked',i(600),'buy')),/Cancel “Plan unpaid” first/)
  await mixed.run({type:'plan-cancel',day:'2026-12-06',plan:'unpaid'})
  await mixed.run(onLoan('linked',i(600),'buy'));await mixed.restorable()
})
test('other debt on the card keeps its own plan before, beside and after a conversion',async()=>{
  const b=await cardBook()
  await b.run({...spend(i(100)),id:'buy',day:'2026-11-05'});await b.run({...spend(i(60)),id:'other',day:'2026-11-06'})
  await b.run(standalone('first',i(40)));await b.run(emi('linked','buy',i(100),2))
  await assert.rejects(b.run(standalone('second',i(20)+2)),tooMuch)
  await b.run({type:'emi-convert',day:'2026-11-07',plan:'linked'})
  assert.equal(await b.balance('card'),-i(60))
  await assert.rejects(b.run(standalone('second',i(20)+2)),tooMuch)
  await b.run(standalone('second',i(20)))
  for(const id of ['first','second'])await b.run({type:'emi-payment',day:'2026-12-05',plan:id,installment:id+':0',funding:[{account:'bank',amount:id==='first'?i(20):i(10)}]})
  assert.equal(await b.balance('card'),-i(30));assert.equal(await b.balance('emi:linked'),-i(100))
  await b.restorable()
})
