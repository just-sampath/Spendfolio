import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseStatementPages } from '../../src/data/statements/statement-pdf/layout'
import type { StatementPage } from '../../src/data/statements/statement-pdf/layout'
import { billTotal, expectedRow } from '../../src/domain/cards/card-emi'
import type { CardComponents, Entry, Plan } from '../../src/domain/core/model'
import {
  assertIssuerInstallment, assessLaterTax, confirmedIssuerPlan, conversionCandidates, conversionFirstOptions, definitelyDistinctStatementRoles, emptyComponents, hdfcLaterTax,
  installmentChoices, installmentEvidence, installmentParts, issuerLoanOpening, loanReference, possibleStatementRoleOverlap, taxChoices,
} from '../../src/domain/statements/statement-emi'
import { assessStatementImport, reactivateStatementImport, statementImportId, validateParsedStatement, validateStatementImport } from '../../src/domain/statements/statement-import'
import type { StatementImport, StatementImportRow, StatementIssuer, StatementRowKind } from '../../src/domain/statements/statement-import'

const day='2026-11-30'
const hash='a'.repeat(64)
const line=(n:number,description:string,amount:number,kind:StatementRowKind='fees',over:Partial<StatementImportRow>={}):StatementImportRow=>({
  id:'row:'+n,day,time:'00:00',description,amount,direction:['payment','refund','cashback','other-credit'].includes(kind)?'credit':'charge',
  kind,bucket:'transactions',page:1,...over,
})
function source(rows:StatementImportRow[],issuer:StatementIssuer='hdfc',start='2026-11-01',close=day):StatementImport {
  return {type:'statement-import',id:statementImportId(hash),card:'card',sourceHash:hash,stagedOn:close,reviewed:{},
    data:{version:1,issuer,currency:'INR',pages:['text'],period:{start,close,due:'2027-01-19'},printed:{},rows,issues:[]}}
}
function page(rows:[string,number][][]):StatementPage{
  return {width:800,height:840,method:'text',words:rows.flatMap((r,i)=>r.flatMap(([t,x])=>[...t.matchAll(/\S+/g)]
    .map(m=>({t:m[0],x0:x+m.index*4,x1:x+(m.index+m[0].length)*4,y:20+i*16,h:9}))))}
}
const hdfcHeader:[string,number][][]=[
  [['HDFC Bank Credit Cards',20]],[['Statement Date: 30 Nov 2026',20]],[['Due date: 19 Dec 2026',20]],[['Statement period: 01/11/2026 to 30/11/2026',20]],
  [['Previous balance 0.00',20]],[['Total debits 1,740.00',20]],[['Total credits 0.00',20]],[['Finance charges 0.00',20]],
  [['Total amount due 1,740.00',20]],[['Minimum amount due 100.00',20]],
  [['Domestic Transactions',20]],[['DATE & TIME',28],['TRANSACTION DESCRIPTION',154],['REWARDS',477],['AMOUNT',640],['PI',765]],
  [['30/11/2026|00:00',28],['EMI,PRIN NBR 123456 (2/3)',154],['C 1,000.00',630],['l',780]],
  [['30/11/2026|00:00',28],['EMI,INT NBR 123456 (2/3)',154],['C 150.00',630],['l',780]],
  [['30/11/2026|00:00',28],['EMI PROCESSING FEE NBR 123456 (2/3)',154],['C 200.00',630],['l',780]],
  [['30/11/2026|00:00',28],['IGST ON EMI PROCESSING FEE NBR 123456 (2/3)',154],['C 36.00',630],['l',780]],
  [['30/11/2026|00:00',28],['FICTIONAL SHOP EMI ELIGIBLE',154],['C 354.00',630],['l',780]],
  [['EMI Loan Details',20]],[['Loan Number',28],['Original Loan Amount',170],['Loan Tenure',330],['Annual Interest Rate',470],['Principal Outstanding',630]],
]
const loanCells=(ref:string,rate:string,remaining:string):[string,number][]=>[[ref,30],['C 3,000.00',180],['3 months',335],[rate,475],[remaining,630]]
const allCharges={principal:1000_00,interest:150_00,interestGst:0,fee:200_00,feeGst:36_00,adjustment:0}
const plan=(ref='123456',first=2,months=3)=>{
  const p=confirmedIssuerPlan({name:'Fictional plan',booked:2000_00,months,first,rateBps:0,fee:0,taxBps:1800,reference:ref},'card',day,'loan')
  return {...p,adopted:{source:'source',first,total:months,opening:'opening'},issuerLoan:ref}
}
function posted(ref='123456',gst=0){
  const p=plan(ref),i=p.installments[0]
  i.actual={...emptyComponents(),principal:1000_00,interest:202_47,interestGst:gst,day}
  return p
}

test('native HDFC loan-table terms are optional immutable evidence; expiry badges remain ordinary',()=>{
  const d=parseStatementPages([page([...hdfcHeader,loanCells('123456','15.25%','C 1,000.00')])])
  assert.deepEqual(d.issuerLoans,[{reference:'123456',original:3000_00,months:3,rateBps:1525,remaining:1000_00}])
  assert.equal(d.rows.length,5,'loan-table evidence is not a billed movement')
  assert.equal(d.rows[0].day,day);assert.equal(d.rows[0].time,'00:00')
  assert.equal(d.rows[4].kind,'purchase')
  assert.equal(installmentEvidence(d,d.rows[4]),undefined)
  assert.equal(assessStatementImport(d).status,'figures-match')
  const clone=structuredClone(d)
  clone.issuerLoans![0].remaining=3000_01
  assert.throws(()=>validateParsedStatement(clone),/Invalid issuer loan terms/)
  assert.throws(()=>validateParsedStatement({...d,issuerLoans:[d.issuerLoans![0],d.issuerLoans![0]]}),/repeated/)
  assert.throws(()=>validateParsedStatement({...d,issuer:'sbi'}),/Invalid issuer loan evidence/)
})

test('omitted, ambiguous or conflicting HDFC table cells never become a loan estimate',()=>{
  assert.equal(parseStatementPages([page([...hdfcHeader,loanCells('123456','unknown','C 1,000.00')])]).issuerLoans,undefined)
  assert.equal(parseStatementPages([page([...hdfcHeader,loanCells('123456','12%','C 1,000.00'),loanCells('123456','12.01%','C 1,000.00')])]).issuerLoans,undefined)
  assert.equal(parseStatementPages([page([...hdfcHeader,loanCells('ENTRY','12%','C 1,000.00')])]).issuerLoans,undefined)
  assert.deepEqual(parseStatementPages([page([...hdfcHeader,loanCells('123456','0.00%','C 0.00')])]).issuerLoans,
    [{reference:'123456',original:3000_00,months:3,rateBps:0,remaining:0}])
})

test('HDFC component group checks each exact amount, loan, installment number and count',()=>{
  const d=parseStatementPages([page([...hdfcHeader,loanCells('123456','15%','C 1,000.00')])])
  const s={...source(d.rows),data:d}
  const p=plan(),refs=installmentParts(s,d.rows[1])
  assert.deepEqual(refs,[{row:'row:1',component:'principal'},{row:'row:2',component:'interest'},
    {row:'row:3',component:'fee'},{row:'row:4',component:'feeGst'}])
  assert.equal(loanReference(d.rows[0].description),'123456')
  assert.equal(loanReference('EMI,INT LOAN NO 123456 NBR 10001 (2/3)'),'10001','retain both lender identity and repeated transaction reference')
  const differentTransactionRefs=d.rows.slice(0,2).map((r,i)=>({...r,description:r.description.replace('NBR 123456',
    'LOAN NO 123456 NBR '+(10000+i))}))
  const separateIds=source(differentTransactionRefs)
  assert.equal(installmentEvidence(separateIds,differentTransactionRefs[1])?.identity,'123456')
  assert.equal(installmentParts(separateIds,differentTransactionRefs[0]).length,2)
  assert.equal(issuerLoanOpening(s,d.rows[0])?.booked,2000_00)
  assert.equal(issuerLoanOpening({...s,data:{...d,issuerLoans:[{...d.issuerLoans![0],remaining:2500_00}]}},d.rows[0]),undefined)
  assert.equal(issuerLoanOpening({...s,data:{...d,issuerLoans:[{...d.issuerLoans![0],months:5}]}},d.rows[0]),undefined)
  assert.doesNotThrow(()=>assertIssuerInstallment(s,refs,p,p.installments[0].id,allCharges))
  assert.throws(()=>assertIssuerInstallment(s,refs,p,p.installments[1].id),/number or total/)
  assert.throws(()=>assertIssuerInstallment(s,refs,plan('123457'),p.installments[0].id),/loan identity/)
  assert.throws(()=>assertIssuerInstallment(s,refs,plan('123456',2,4),p.installments[0].id),/number or total/)
  assert.throws(()=>assertIssuerInstallment(s,refs.slice(0,2),p,p.installments[0].id),/all and only/)
  assert.throws(()=>assertIssuerInstallment(s,refs,p,p.installments[0].id,{...allCharges,feeGst:3599,fee:20001}),/exact printed/)
  assert.throws(()=>assertIssuerInstallment(s,[{row:'row:5'}],p,p.installments[0].id),/actual installment/)
  const candidates=installmentChoices(s,d.rows[0],[plan('123457'),p])
  assert.equal(candidates.length,1);assert.equal(candidates[0].plan.id,p.id);assert.equal(candidates[0].index,2)
})

test('an unmarked same-day GST can be grouped only against one exact proven interest or fee',()=>{
  const principal=line(1,'EMI,PRIN NBR 123456 (2/3)',1000_00,'emi')
  const int=line(2,'EMI,INT NBR 123456 (2/3)',202_47)
  const tax=line(3,'GST',36_44)
  const known=source([principal,int,tax])
  assert.equal(installmentEvidence(known,tax)?.part,'interestGst')
  assert.equal(hdfcLaterTax(known,tax),undefined)
  const ambiguous=source([principal,int,tax,line(4,'EMI,INT NBR 123456 (2/3)',202_47)])
  assert.equal(installmentEvidence(ambiguous,tax),undefined)
  assert.throws(()=>assertIssuerInstallment(ambiguous,[{row:'row:1',component:'principal'}],plan(),'loan:i2'),/all and only|one proven/)
  const otherFee=source([principal,int,tax,line(4,'ANNUAL MEMBERSHIP FEE',202_47)])
  assert.equal(installmentEvidence(otherFee,tax),undefined,'equally plausible other tax is not installment evidence')
})

test('delayed HDFC tax matches verified prior interest once, never generic principal, fee or wrong reference',()=>{
  const p=posted('BOOKED123'),i=p.installments[0]
  const gst=line(1,'IGST NBR 10001',36_44,'fees',{postedDay:'2026-12-01'})
  const s=source([gst],'hdfc','2026-12-01','2026-12-31')
  const priorRefs=new Map([['10001',[{plan:p.id,installment:i.id,day}]]])
  assert.equal(installmentEvidence(s,gst),undefined)
  assert.throws(()=>assertIssuerInstallment(s,[{row:gst.id,component:'principal'}],p,i.id),/actual installment/)
  assert.deepEqual(hdfcLaterTax(s,gst),{reference:'10001',rateBps:1800})
  const [candidate]=taxChoices(s,gst,[p],priorRefs)
  assert.equal(candidate.installment.id,i.id)
  assert.equal(candidate.expected,36_44)
  assert.equal(candidate.exactRef,true)
  assert.equal(gst.day,day);assert.equal(gst.postedDay,'2026-12-01')
  assert.equal(taxChoices(s,gst,[p]).length,0,'rates and amounts alone do not override the printed reference')
  assert.equal(taxChoices(s,{...gst,amount:36_45},[p],priorRefs).length,0)
  i.actual!.interestGst=36_44
  assert.equal(assessLaterTax(s,gst,[p],priorRefs).duplicate,true)
  assert.equal(taxChoices(s,gst,[p],priorRefs).length,0)
  for(const name of ['GST ON ANNUAL MEMBERSHIP FEE NBR 10001','GST ON EMI PROCESSING FEE NBR 10001','GST ON PROCESSING FEE NBR 10001']){
    const fee={...gst,description:name},other=source([fee],'hdfc','2026-12-01','2026-12-31')
    assert.equal(hdfcLaterTax(other,fee),undefined)
    assert.equal(installmentEvidence(other,fee),undefined,'a standalone charge is not a native component without a principal group')
    assert.equal(possibleStatementRoleOverlap(s,gst,other,fee),false,'known fee GST and interest GST are disjoint identities')
  }
  const cardFee=line(2,'ANNUAL MEMBERSHIP FEE',150_00),purchase=line(3,'FICTIONAL SHOP',150_00,'purchase'),unclear=line(4,'SERVICE FEE',150_00)
  assert.equal(possibleStatementRoleOverlap(s,cardFee,s,purchase),false)
  assert.equal(possibleStatementRoleOverlap(s,unclear,s,purchase),true)
})

test('a native combined installment keeps the exact amount, stable loan identity, and only confirmed calculated components',()=>{
  const a=line(1,'FICTIONAL TRAVEL (1/3)',1000_00,'emi',{bucket:'emi'})
  const b=line(2,'FICTIONAL TRAVEL 2/3',1000_00,'emi',{bucket:'emi'})
  const s=source([a,b],'scapia')
  assert.equal(installmentEvidence(s,a)?.identity,installmentEvidence(s,b)?.identity)
  assert.equal(installmentEvidence(s,a)?.index,1)
  assert.equal(installmentEvidence(s,b)?.count,3)
  const p=confirmedIssuerPlan({name:'Fictional Travel',booked:3000_00,months:3,first:1,rateBps:0,fee:0,taxBps:1800,reference:'FICTIONAL TRAVEL'},'card',day,'travel')
  function check(x:StatementImportRow,ps:Plan){
    const [choice]=installmentChoices(s,x,[ps])
    assert.equal(choice.index,installmentEvidence(s,x)!.index)
    assert.equal(billTotal(choice.expected),1000_00)
    assert.doesNotThrow(()=>assertIssuerInstallment(s,choice.refs,p,choice.installment.id,choice.expected))
    assert.throws(()=>assertIssuerInstallment(s,choice.refs,p,choice.installment.id,{...choice.expected,principal:999_00}),/equal the printed installment/)
  }
  check(a,p)
  const mismatch={...a,issuerInstallment:{index:2,count:3}}
  const sc=source([mismatch],'scapia')
  assert.equal(installmentEvidence(sc,mismatch)?.conflictingCount,true)
  assert.throws(()=>assertIssuerInstallment(sc,[{row:mismatch.id}],p,p.installments[0].id),/conflicting installment/)
  const printedDate=line(1,'Fictional Store invoice 13/03/26',1000_00,'emi',{bucket:'emi'})
  assert.equal(installmentEvidence(source([printedDate],'scapia'),printedDate)?.index,undefined,'an invoice date is not an installment number')
  const slice=line(1,'Fictional technology',1000_00,'emi',{bucket:'emi'})
  const sl=source([slice],'slice')
  assert.equal(installmentEvidence(sl,slice)?.index,undefined)
  assert.equal(installmentEvidence(sl,slice)?.count,undefined)
  const running=confirmedIssuerPlan({name:'Fictional technology',booked:2000_00,months:3,first:2,rateBps:0,fee:0,taxBps:1800},'card',day,'running')
  assert.equal(running.installments.length,2)
  assert.deepEqual(expectedRow(running.installments[0]),{...emptyComponents(),principal:1000_00})
  const editable:CardComponents={...expectedRow(running.installments[0]),principal:990_00,fee:10_00}
  assert.equal(billTotal(editable),slice.amount)
  assert.throws(()=>confirmedIssuerPlan({name:'Unknown months',booked:2000_00,months:0,first:1,rateBps:0,fee:0,taxBps:0},'card',day,'invalid'),/Confirm/)
})

test('conversion needs the correct issuer credit and first installment, never a free matching refund',()=>{
  const credit=line(1,'EMI CONVERSION CREDIT NBR 123456',12000_00,'other-credit',{day:'2026-12-05'})
  const p:Entry={id:'purchase',kind:'purchase',day:'2026-12-03',label:'Fictional Shop',amount:12000_00,own:12000_00,legs:[{account:'card',delta:-12000_00}],
    income:0,spend:12000_00,cashback:0,refund:0,cashIn:0,cashOut:0}
  const s=source([credit],'hdfc','2026-12-01','2026-12-31')
  const f=line(1,'EMI,PRIN NBR 123456 (1/3)',3950_41,'emi',{day:'2027-01-02'})
  const companion=source([f],'hdfc','2027-01-01','2027-01-31')
  assert.deepEqual(conversionCandidates(s,credit,[p],[],[companion]),[p])
  assert.deepEqual(conversionCandidates(s,credit,[p],[]),[])
  assert.deepEqual(conversionCandidates(s,credit,[p],[],[{...companion,data:{...companion.data,rows:[{...f,description:f.description.replace('123456','123457')}]}}]),[])
  assert.deepEqual(conversionCandidates(s,{...credit,description:'FICTIONAL SHOP REFUND',kind:'refund'},[p],[]),[])
  assert.deepEqual(conversionCandidates(s,{...credit,description:'FICTIONAL SHOP REFUND',kind:'refund'},[p],[],[companion]),[p],
    'a later unique first installment and equal named credit merit a question, not an automatic conversion')
  const newPlan=confirmedIssuerPlan({name:'Fictional Shop',booked:12000_00,months:3,first:1,rateBps:1500,fee:200_00,taxBps:1800,reference:'123456'},
    'card',f.day,'converted',p)
  assert.equal(newPlan.cardTerms?.booking,p.day)
  assert.equal(newPlan.installments[0].due,f.day)
  assert.deepEqual(conversionCandidates(s,credit,[{...p,legs:[{account:'card',delta:-11999_99},{account:'cash',delta:-1}]}],[],[companion]),[])
})

test('the selected substitute time is immutable source-setting evidence, independent of printed time',()=>{
  const s=source([line(1,'FICTIONAL SHOP',1000_00,'purchase')])
  s.reviewed.defaultTime='00:30'
  validateStatementImport(s)
  assert.throws(()=>validateStatementImport({...s,reviewed:{defaultTime:'25:03'}}),/valid local time/)
  const old={...s,discarded:{day:'2026-12-01',operation:'discard'}}
  const reacquired=reactivateStatementImport(old,{type:'statement-import-reactivate',id:'reactivate',
    day:'2026-12-02',label:'Reactivate statement',previous:s.id,card:s.card,defaultTime:'01:15'})
  assert.equal(reacquired.reviewed.defaultTime,'01:15')
  assert.equal(old.reviewed.defaultTime,'00:30')
  assert.equal(reacquired.data.rows[0].time,'00:00','do not overwrite raw PDF evidence')
})

test('an independently numbered HDFC OCR EML interest line preserves its spelling and exact component',()=>{
  const s=source([
    line(1,'EMI PRIN NBR 10001 4/6',4024_02,'emi',{day:'2026-11-13'}),
    line(2,'EML INT NBR 10001 4/6',152_79,'fees',{day:'2026-11-13'}),
  ])
  const terms={name:'Synthetic installment',booked:12223_58,months:6,first:4,rateBps:1500,fee:0,taxBps:1800,reference:'10001'}
  const plan={...confirmedIssuerPlan(terms,'card','2026-11-13','ocr'),adopted:{source:s.id,first:4,total:6,opening:'opening'}}
  const principal={row:'row:1',component:'principal' as const},interest={row:'row:2',component:'interest' as const}
  assert.deepEqual(installmentParts(s,s.data.rows[0]),[principal,interest])
  assert.deepEqual(installmentEvidence(s,s.data.rows[1])?.index,4)
  assert.doesNotThrow(()=>assertIssuerInstallment(s,[principal,interest],plan,plan.installments[0].id,
    {...emptyComponents(),principal:4024_02,interest:152_79}))
  assert.equal(installmentEvidence(s,line(3,'EML ELIGIBLE FICTIONAL SHOP',100_00,'purchase')),undefined)
  assert.equal(installmentEvidence(s,line(3,'EML INT',100_00,'fees')),undefined,'unreferenced OCR spelling is not sufficient issuer proof')
  const parsed=parseStatementPages([page(hdfcHeader.map(row=>row.map(([text,x])=>[text.replace('EMI,PRIN NBR','EML PRIN NBR').replace('EMI,INT NBR','EML INT NBR'),x] as [string,number])))])
  assert.equal(parsed.rows[0].kind,'emi')
  assert.equal(parsed.rows[0].description,'EML PRIN NBR 123456 (2/3)')
  assert.equal(installmentEvidence(parsed,parsed.rows[1])?.part,'interest')
})

test('conflicting explicit loan identities and printed installment ordinals cannot enter a compatible plan',()=>{
  const a=line(1,'EMI PRIN LOAN NO 111111 NBR 90001 2/3',1000_00,'emi')
  const b=line(2,'EMI INT LOAN NO 222222 NBR 90001 2/3',150_00,'fees')
  const s=source([a,b]),p=plan('111111')
  assert.deepEqual(installmentParts(s,a),[{row:a.id,component:'principal'}])
  assert.throws(()=>assertIssuerInstallment(s,[{row:a.id,component:'principal'},{row:b.id,component:'interest'}],p,p.installments[0].id),/loan identity|one proven/)
  // A transaction NBR coincidentally equal to the plan ID does not override
  // the separately printed, conflicting authoritative loan ID.
  const wrong=plan('90001')
  assert.throws(()=>assertIssuerInstallment(s,[{row:a.id,component:'principal'}],wrong,wrong.installments[0].id),/loan identity/)
  const inconsistent=[
    line(1,'EMI PRIN NBR 111111 4/3',1000_00,'emi'),
    line(1,'EMI PRIN NBR 111111 2/3 vs 3/3',1000_00,'emi'),
    line(1,'EMI PRIN LOAN NO 111111 LOAN NO 222222 2/3',1000_00,'emi'),
    line(1,'EMI PRIN NBR 111111 NBR 222222 2/3',1000_00,'emi'),
  ]
  for(const row of inconsistent){
    const statement=source([row])
    assert.throws(()=>assertIssuerInstallment(statement,[{row:row.id,component:'principal'}],p,p.installments[0].id),/conflicting/)
    assert.equal(installmentChoices(statement,row,[p]).length,0)
  }
  const split={...line(1,'Fictional travel',1000_00,'emi',{bucket:'emi'}),issuerInstallmentConflict:true as const}
  const sc=source([split],'scapia'),running=plan('Fictional travel')
  validateParsedStatement(sc.data)
  assert.throws(()=>assertIssuerInstallment(sc,[{row:split.id}],running,running.installments[0].id),/conflicting installment/)
  const offSection={...split,bucket:'transactions' as const,issuerInstallmentConflict:undefined}
  assert.equal(installmentEvidence(source([offSection],'scapia'),offSection),undefined,'the actual EMI section establishes native proof')
})
test('the actual EMI fee tax must match its own same-identity fee; revolving and unrelated taxes never join',()=>{
  const p=line(1,'EMI PRIN NBR 123456 2/3',1000_00,'emi')
  const i=line(2,'EMI INT NBR 123456 2/3',200_00,'fees')
  const f=line(3,'EMI PROCESSING FEE NBR 123456 2/3',200_00,'fees')
  const g=line(4,'GST ON EMI PROCESSING FEE NBR 123456 2/3',36_00,'fees')
  assert.equal(installmentEvidence(source([p,i,f,g]),g)?.part,'feeGst')
  assert.equal(installmentEvidence(source([p,i,g]),g),undefined)
  const cardFee={...g,description:'GST ON CARD FEE NBR 123456'}
  assert.equal(installmentEvidence(source([p,i,cardFee]),cardFee),undefined)
  assert.equal(hdfcLaterTax(source([cardFee]),cardFee),undefined)
  const wrong={...g,amount:36_01}
  assert.equal(installmentEvidence(source([p,i,f,wrong]),wrong),undefined)
  const interestTax={...g,description:'GST ON REVOLVING CARD INTEREST'}
  assert.equal(installmentEvidence(source([p,i,interestTax]),interestTax),undefined)
  const later=source([interestTax],'hdfc','2026-12-01','2026-12-31')
  assert.equal(hdfcLaterTax(later,interestTax),undefined)
  const generic={...interestTax,description:'GST ON CARD INTEREST'}
  assert.equal(hdfcLaterTax(source([generic],'hdfc','2026-12-01','2026-12-31'),generic),undefined)
})
test('source role overlap keeps old grouped and delayed tax, convertible/refund credits and unknown charge types conservative',()=>{
  const interest=line(1,'EMI INT NBR 123456 2/3',200_00,'fees')
  const p=line(2,'EMI PRIN NBR 123456 2/3',1000_00,'emi')
  const tax=line(3,'IGST NBR 123456',36_00,'fees')
  const previous=source([interest,p,tax]),later=source([tax],'hdfc','2026-12-01','2026-12-31')
  assert.equal(installmentEvidence(previous,tax)?.part,'interestGst')
  assert.equal(hdfcLaterTax(later,tax)?.reference,'123456')
  const feeTax={...tax,description:'GST ON EMI PROCESSING FEE NBR 123456'}
  assert.equal(definitelyDistinctStatementRoles(previous,tax,later,tax),false)
  assert.equal(definitelyDistinctStatementRoles(later,tax,source([feeTax]),feeTax),true)
  const fee=line(1,'ANNUAL MEMBERSHIP FEE',100_00),processing=line(1,'EMI PROCESSING FEE NBR 123456',100_00)
  assert.equal(definitelyDistinctStatementRoles(source([fee]),fee,source([processing]),processing),true)
  const purchase=line(1,'Fictional purchase',100_00,'purchase'),unknownCharge=line(1,'Fee',100_00),otherCharge=line(1,'Other',100_00,'other-charge')
  assert.equal(definitelyDistinctStatementRoles(source([fee]),fee,source([purchase]),purchase),true)
  for(const unknown of [unknownCharge,otherCharge])assert.equal(definitelyDistinctStatementRoles(source([unknown]),unknown,source([purchase]),purchase),false)
  const refund=line(1,'Fictional shop refund',100_00,'refund'),conversion=line(1,'EMI CONVERSION CREDIT',100_00,'other-credit'),
    cashback=line(1,'Issuer cashback',100_00,'cashback'),offset=line(1,'EMI INTEREST OFFSET',100_00,'other-credit'),
    points=line(1,'REWARD POINTS REDEMPTION',100_00,'other-credit'),unknownCredit=line(1,'Fictional credit',100_00,'other-credit')
  for(const [a,b,distinct] of [[refund,conversion,false],[cashback,offset,false],[refund,cashback,true],[refund,points,true],
    [purchase,unknownCharge,false],[unknownCredit,refund,false],[unknownCredit,offset,false],[unknownCredit,points,false]] as const){
    assert.equal(definitelyDistinctStatementRoles(source([a]),a,source([b]),b),distinct)
    assert.equal(definitelyDistinctStatementRoles(source([b]),b,source([a]),a),distinct)
  }
})
test('conversion first rows with ambiguous count or a different explicitly printed loan are refused',()=>{
  const purchase:Entry={id:'purchase',kind:'purchase',day:'2026-11-20',label:'Fictional Shop',amount:12000_00,own:12000_00,
    legs:[{account:'card',delta:-12000_00}],income:0,spend:12000_00,cashback:0,refund:0,cashIn:0,cashOut:0}
  const c=line(1,'EMI CONVERSION LOAN NO 111111 NBR 10001',12000_00,'other-credit',{day:'2026-11-22'})
  const wrong=line(2,'EMI PRIN LOAN NO 222222 NBR 10001 1/3',3950_41,'emi')
  const ambiguous={...wrong,description:'EMI PRIN LOAN NO 111111 NBR 10001 1/3 vs 2/3'}
  for(const first of [wrong,ambiguous]){
    const s=source([c,first])
    assert.deepEqual(conversionFirstOptions(s,c,purchase),[])
    assert.deepEqual(conversionCandidates(s,c,[purchase],[]),[])
  }
  const good={...wrong,description:'EMI PRIN LOAN NO 111111 NBR 10001 1/3'},s=source([c,good])
  assert.equal(conversionFirstOptions(s,c,purchase).length,1)
})

test('a legible but invalid Scapia EMI-only count is not an unknown-ordinal adoption',()=>{
  const parsed=parseStatementPages([page([[['Scapia Federal Bank',20]],[['Account summary',400]]]),page([
    [['Your Transactions',20]],[['Your EMI transactions',20]],
    [['01-12-2026',80],['00:00',140],['Fictional Travel',270],['INR 1000.00',590],['4/3',720]],
  ])])
  assert.equal(parsed.rows[0].issuerInstallment,undefined)
  assert.equal(parsed.rows[0].issuerInstallmentConflict,true)
  assert.equal(installmentEvidence(parsed,parsed.rows[0])?.conflictingCount,true)
  assert.equal(installmentChoices(parsed,parsed.rows[0],[plan('Fictional Travel')]).length,0)
})
