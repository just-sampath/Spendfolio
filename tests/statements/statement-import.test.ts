import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { parseStatementPages, printedCardEnding, readAmount, leadingDate } from '../../src/data/statements/statement-pdf/layout'
import type { StatementPage } from '../../src/data/statements/statement-pdf/layout'
import { balanceSign, numeralsPrefix, observeOcrAmount, resolveOcrAmount } from '../../src/data/statements/statement-pdf/ocr-amount'
import { assessStatementImport, newestImports, statementImportId, validateParsedStatement } from '../../src/domain/statements/statement-import'
import type { ParsedStatement, StatementImport } from '../../src/domain/statements/statement-import'
import { cardBook } from '../support/book'
import { Ledger } from '../../src/data/core/repository'
import { createVault, restoreVault } from '../../src/data/core/vault'

const page=(rows:[string,number][][],extra:Partial<StatementPage>={}):StatementPage=>({
  width:600,height:840,method:'text',
  words:rows.flatMap((row,i)=>row.flatMap(([str,x])=>[...str.matchAll(/\S+/g)].map(m=>({t:m[0],x0:x+m.index*4,x1:x+(m.index+m[0].length)*4,y:20+i*16,h:9})))),...extra,
})
const hdfcHeader:[string,number][]=[['DATE & TIME',155],['TRANSACTION DESCRIPTION',247],['REWARDS',460],['AMOUNT',530],['PI',575]]
function sampleHdfc(overrides:Partial<ParsedStatement['printed']>={}){
  return page([
    [['HDFC Bank',20]],[['Statement Date: 30 Nov 2026',20]],[['Due date: 19 Dec 2026',20]],[['Statement period: 01/11/2026 to 30/11/2026',20]],
    [['Domestic Transactions',155]],hdfcHeader,
    [['01/11/2026 | 01:00',155],['GST',247],['104',460],['INR 10.00',520]],
    [['02/11/2026 | 09:05',155],['PAYMENT RECEIVED',247],['17',460],['+ INR 100.00',505]],
    [['03/11/2026 | 00:00',155],['EMI,PRIN',247],['INR 200.00',520]],
  ],{summary:{previousBalance:100_00,totalDebits:210_00,totalCredits:100_00,financeCharges:0,totalDue:210_00,minimumDue:10_00,...overrides}})
}
const stage=(data:ParsedStatement,hash='a'.repeat(64),card='card'):StatementImport=>({
  type:'statement-import',id:statementImportId(hash),sourceHash:hash,card,data,stagedOn:'2026-12-01',reviewed:{},
})

test('dates are local, complete and validated; exact INR must not repair a digit or contradictory sign',()=>{
  assert.deepEqual(leadingDate("1 Dec '26 1:05 pm"),{day:'2026-12-01',time:'13:05',rest:''})
  assert.equal(leadingDate('31/02/2026'),undefined)
  assert.equal(leadingDate('2026-02-31'),undefined)
  assert.deepEqual(readAmount('+₹1,23,456.78'),{amount:12_345_678,mark:'plus'})
  for(const bad of ['1,2,34.56','1,000.001','USD 123.00','+ INR 1.00 CR','₹ 1OO.00','- +100.00','1 234.00'])assert.equal(readAmount(bad),undefined,bad)
  assert.equal(readAmount('% 1,234.56'),undefined);assert.equal(readAmount('%1,234 .56',true)?.amount,123456)
})

test('issuer OCR joins explicit sign readings independently from numeral refinement and color',()=>{
  const resolve=(isolated:string,coarse='',green=false,legacy?:number,framed?:number)=>
    resolveOcrAmount(observeOcrAmount(isolated),observeOcrAmount(coarse),green,legacy,framed)
  assert.deepEqual(resolve('X 50.00 CR','X 50.00'),{amount:50_00,mark:'cr'})
  assert.deepEqual(resolve('+X 38.03','+3 38.03'),{amount:38_03,mark:'plus'})
  assert.deepEqual(resolve('X30.17 D R','X 30.17'),{amount:30_17,mark:'dr'})
  assert.deepEqual(resolve('−₹ 7.85','₹ 7.85'),{amount:7_85,mark:'minus'})
  assert.deepEqual(resolve('₹ 12.40','₹ 12.40',true,2_40,12_40),{amount:2_40,mark:'plus',alternate:12_40})
  assert.deepEqual(resolve('42.25','42.25',false,2_25),{amount:2_25,mark:''},'an unsigned candidate still needs exact source subtotal proof')
  assert.deepEqual(resolve('+42.25','+42.25',true,2_25),{amount:2_25,mark:'plus',alternate:42_25},'a competing intact number needs the printed-credit check')
  assert.deepEqual(resolve('X 50.O0 CR','X 50.O0',false,50_00,50_00),{amount:50_00,mark:'cr'})
  assert.deepEqual(resolve('+₹ 50.00 CR','',true),{amount:50_00,mark:'cr'})
  assert.equal(resolve('X 50.00 DR','X 50.00',true,50_00),'ambiguous')
  assert.equal(resolve('X 50.00 CR','X 50.00 DR'),'ambiguous')
  assert.equal(resolve('+X 50.00 DR'),'ambiguous')
  assert.equal(resolve('X 50.00 CZ','X 50.00',false,50_00),'ambiguous')
  assert.equal(resolve('₹ (50.00)','X 50.00'),'ambiguous')
  assert.equal(resolve('','X 50.00',false,50_00),'ambiguous','digits cannot attest an absent sign')
  assert.deepEqual(resolve('X 26.675','X 26.675',false,26_67),{amount:26_67,mark:''})
  assert.equal(resolve('X 50.00 CR','X 51.00 CR'),'unreadable')
  assert.deepEqual(resolve('X 50.00 CR','X 51.00 CR',false,52_00,52_00),{amount:52_00,mark:'cr'})
  assert.deepEqual(resolve('F 19.64','119.64',false,19_64),{amount:19_64,mark:''})
  assert.equal(resolve('F 19.64','119.64'),'ambiguous')
  assert.deepEqual(resolve('+ 44.16','+ 144.16',true,44_16),{amount:44_16,mark:'plus'})
  assert.deepEqual(resolve('52,001.02','52,001.02',false,2_001_02),{amount:2_001_02,mark:''})
  assert.equal(numeralsPrefix(observeOcrAmount('F 19.64'),observeOcrAmount('119.64')),1)
  assert.equal(numeralsPrefix(observeOcrAmount('X 2,001.02'),observeOcrAmount('X 2,001.02')),1)
  assert.equal(numeralsPrefix(observeOcrAmount('2,001.02'),observeOcrAmount('2,001.02')),undefined)
})

test('scanned HDFC unsigned amounts require a complete, independently checked credit subtotal and debit cross-check',()=>{
  const draft=(printed:Partial<ParsedStatement['printed']>={},conflict=false)=>{
    const p=sampleHdfc(printed)
    p.method='ocr'
    const values:NonNullable<StatementPage['words'][number]['ocrAmount']>[]=[
      {amount:10_00,mark:''},{amount:100_00,mark:'plus'},conflict?'ambiguous':{amount:200_00,mark:''},
    ]
    for(const [i,w] of p.words.filter(w=>w.t==='INR'&&w.x0>=505).entries())w.ocrAmount=values[i]
    return parseStatementPages([p])
  }
  const d=draft()
  assert.deepEqual(d.rows.map(r=>[r.direction,r.amount]),[['charge',10_00],['credit',100_00],['charge',200_00]])
  assert.equal(assessStatementImport(d).status,'figures-match')
  for(const absentOrUnmatched of [{totalCredits:undefined},{totalCredits:100_01},{totalDebits:210_01},{totalDebits:209_99}]){
    const unknown=draft(absentOrUnmatched)
    assert.deepEqual(unknown.rows.map(r=>r.direction),['credit'])
    assert.deepEqual(unknown.issues,[{code:'ambiguous-direction',page:1}])
    assert.equal(assessStatementImport(unknown).roundingCandidate,undefined)
  }
  const shapeConflict=draft({},true)
  assert.deepEqual(shapeConflict.rows.map(r=>r.direction),['credit'])
  assert.deepEqual(shapeConflict.issues,[{code:'ambiguous-direction',page:1}])
  assert.equal(assessStatementImport(shapeConflict).status,'needs-review')
})

test('disputed scan credit magnitudes need exactly one complete reading to agree with the printed credit subtotal',()=>{
  const draft=(printedCredit:number|undefined,second?:[number,number])=>{
    const p=sampleHdfc({totalCredits:printedCredit})
    p.method='ocr'
    const [,credit]=p.words.filter(w=>w.t==='INR'&&w.x0>=505)
    for(const [i,w] of p.words.filter(w=>w.t==='INR'&&w.x0>=505).entries()){
      w.ocrAmount=i===1?{amount:30_00,mark:'plus',alternate:100_00}:{amount:i===0?10_00:200_00,mark:'dr'}
    }
    if(second){
      const line=p.words.filter(w=>w.y===credit.y).map(w=>({...w,y:w.y+32,t:w.t.replace('02/11/2026','04/11/2026')}))
      line.find(w=>w.t==='INR')!.ocrAmount={amount:second[0],mark:'plus',alternate:second[1]}
      p.words.push(...line)
    }
    return parseStatementPages([p])
  }
  const conventional=draft(30_00)
  const colorOnly=draft(100_00)
  assert.deepEqual(conventional.rows.filter(r=>r.direction==='credit').map(r=>r.amount),[30_00])
  assert.deepEqual(colorOnly.rows.filter(r=>r.direction==='credit').map(r=>r.amount),[100_00])
  assert.ok(colorOnly.rows.every(r=>!('alternate' in r)),'only the supported magnitude enters immutable evidence')
  for(const unknown of [draft(undefined),draft(75_00),draft(130_00,[100_00,30_00])]){
    assert.deepEqual(unknown.rows.map(r=>r.amount),[10_00,200_00])
    assert.deepEqual(unknown.issues,[{code:'unreadable-row',page:1}])
    assert.equal(assessStatementImport(unknown).status,'needs-review')
  }
})

test('HDFC excludes rewards, preserves charge/credit directions and uses printed summary only',()=>{
  const d=parseStatementPages([sampleHdfc()])
  assert.equal(d.issuer,'hdfc')
  assert.deepEqual(d.rows.map(r=>[r.day,r.time,r.kind,r.amount,r.direction]),[
    ['2026-11-01','01:00','fees',10_00,'charge'],
    ['2026-11-02','09:05','payment',100_00,'credit'],
    ['2026-11-03','00:00','emi',200_00,'charge'],
  ])
  assert.deepEqual(d.period,{start:'2026-11-01',close:'2026-11-30',statementDate:'2026-11-30',due:'2026-12-19'})
  assert.equal(assessStatementImport(d).status,'figures-match')
  assert.equal(assessStatementImport(d).charges,210_00)
})

test('HDFC stacked due panel reads only a single explicit date in its own cell, never the minimum or statement date',()=>{
  const panel=(cells:[string,number,number][],periodCandidates?:StatementPage['periodCandidates']):StatementPage=>{
    const p=page([
      [['HDFC Bank fictional',20]],[['Statement date: 30 Nov 2026',20]],
      [['Domestic Transactions',155]],hdfcHeader,
      [['05/11/2026',155],['FICTIONAL SHOP',247],['INR 25.00 DR',520]],
    ],{width:595,height:842,method:'ocr',periodCandidates})
    for(const w of p.words)if(w.y>=52)w.y+=324
    p.words.push(...cells.flatMap(([s,x,y])=>[...s.matchAll(/\S+/g)].map(m=>
      ({t:m[0],x0:x+m.index*4,x1:x+(m.index+m[0].length)*4,y,h:6}))))
    return p
  }
  const labels:[string,number,number][]=[['MINIMUM DUE',425,272],['DUE DATE',513,272]]
  const date:[string,number,number]=['14 Dec, 2026',513,297]
  const d=parseStatementPages([panel([...labels,['42.00',425,297],date])])
  assert.deepEqual(d.period,{statementDate:'2026-11-30',due:'2026-12-14'})
  assert.deepEqual(d.issues,[])
  const unreadable:[string,number,number][][]=[
    [...labels.slice(0,1),date],
    [...labels,['14 Dec, 2026',425,297]],
    [...labels,['14 Dec, 2026',513,327]],
    [...labels,['14 Dec, 2026 / 15 Dec, 2026',513,297]],
    [['DUE DATE POLICY',513,272],date],
  ]
  for(const cells of unreadable)assert.deepEqual(parseStatementPages([panel(cells)]).period,{statementDate:'2026-11-30'})
  const alternate=parseStatementPages([panel([['Due on: 14 Dec 2026',513,272]])])
  assert.equal(alternate.period.due,'2026-12-14','the older due-on label remains valid')
  const partial=parseStatementPages([panel([['Billing period: 01/11/2026 - 30/11/2026',20,232],['DUE DATE 14 Dec',513,272]])])
  assert.equal(partial.period.due,'2026-12-14')
  assert.deepEqual(partial.period.yearDerived,['due'],'a short inline date still uses the known closing year explicitly')
  const conflict=parseStatementPages([panel([...labels,date],{due:['2026-12-15']})])
  assert.equal(conflict.period.due,undefined)
  assert.deepEqual(conflict.issues,[{code:'period-conflict',page:1}])
})

test('Slice keeps combined credits unconfirmed and derives year only from a consistent cycle',()=>{
  const d=parseStatementPages([page([
    [['Credit card statement',18]],[['25 NOV - 24 DEC',18]],[['Due on 3 Jan',18]],[['Statement summary',18]],
    [['Spends',18],['₹1,000',450],['.25',485]],[['Refunds & repayments',18],['₹100.00',450]],
    [['Cashback',18],['₹10.00',450]],[['Interest',18],['₹0.00',450]],[['Surcharge',18],['₹0.00',450]],
    [['EMIs',18],['₹50.00',450]],[['Total amount due',18],['₹940.25',450]],[['Min amount due',18],['₹20.00',450]],
  ]),page([
    [['Spends',18]],[['SYNTHETIC SHOP',40],['₹1,000.25',450]],[["01 Dec '26 • UPI",40]],
    [['Refunds & repayments',18]],[['BILL PAYMENT LABEL',40],['₹100',450]],[["02 Dec '26",40]],
    [['Cashback',18]],[['STORE',40],['₹10',450]],[["02 Dec '26",40]],
    [['EMIs',18]],[['TRAVEL',40],['₹50',450]],[["03 Dec '26",40]],
  ])])
  assert.deepEqual(d.rows.map(r=>[r.kind,r.direction,r.amount]),[
    ['purchase','charge',100025],['other-credit','credit',10000],['cashback','credit',1000],['emi','charge',5000],
  ])
  assert.deepEqual(d.period,{start:'2026-11-25',close:'2026-12-24',due:'2027-01-03',yearDerived:['start','close','due']})
  assert.equal(assessStatementImport(d).status,'figures-match')
})

test('Scapia uses account-summary totals and amount column independently of reward and EMI identifiers',()=>{
  const d=parseStatementPages([page([[['Scapia Federal Bank',20]],[['Account summary',310]]],{summary:{
    previousBalance:200_00,totalDebits:325_01,totalCredits:100_00,cashWithdrawal:0,feesAndInterest:0,totalDue:425_01,
  }}),page([
    [['Your Transactions',20]],
    [['01-12-2026',80],['12:00',140],['SHOP',175],['₹300.00',440],['123',540]],
    [['02-12-2026',80],['12:00',140],['SHOP',175],['Refund',370],['+₹100.00',430],['-30',540]],
    [['Your EMI transactions',20]],
    [['03-12-2026',80],['00:00',140],['TRAVEL',175],['₹25.00',440],['1/3',540]],
  ])])
  assert.equal(d.issuer,'scapia')
  assert.deepEqual(d.rows.map(r=>[r.day,r.kind,r.direction,r.amount]),[
    ['2026-12-01','purchase','charge',300_00],['2026-12-02','refund','credit',100_00],['2026-12-03','emi','charge',25_00],
  ])
  assert.equal(d.rows[2].description,'TRAVEL','preserve the merchant text separately from the ordinal')
  assert.deepEqual(d.rows[2].issuerInstallment,{index:1,count:3})
  assert.throws(()=>validateParsedStatement({...d,rows:d.rows.map((r,i)=>i===2?{...r,issuerInstallment:{index:4,count:3}}:r)}),
    /Invalid printed installment count/)
  const a=assessStatementImport(d)
  assert.equal(a.status,'needs-review')
  assert.equal(a.checks.find(c=>c.field==='totalDue')!.difference,1)
  assert.equal(a.roundingCandidate,undefined,'a row-total mismatch is not issuer rounding')
})

test('Scapia explicitly labeled later-page bounds accept repeat evidence, leave conflicts open, and an EMI dated the next day belongs to the close',()=>{
  const p1=page([[['Scapia Federal Bank',20]],[['Statement date: 01 Dec 2026',20]],[['Due date: 14 Dec 2026',20]],[['Account summary',300]]])
  const p2=page([[['Your Transactions',30]],[['19-11-2026',80],['FICTIONAL SHOP',180],['INR 100.00',440]]])
  const bounds='01 Nov 2026 - 30 Nov 2026'
  const header=(value=bounds,label='Billing Cycle',valueX=425)=>page([
    [['Fictional continuation',25]],[['Fictional heading',25]],[['Fictional card',25]],
    [[label,509]],[[value,valueX]],
    [['Your EMI transactions',20]],[['01-12-2026',80],['FICTIONAL PLAN',180],['INR 25.00',440]],
  ])
  const clean=parseStatementPages([p1,p2,header()])
  assert.deepEqual(clean.period,{start:'2026-11-01',close:'2026-11-30',statementDate:'2026-12-01',due:'2026-12-14'})
  // The issuer dates the instalment on the statement date, and bills it on this statement.
  assert.deepEqual(clean.rows.map(x=>[x.kind,x.day,x.postedDay]),[['purchase','2026-11-19',undefined],['emi','2026-12-01','2026-11-30']])
  assert.deepEqual(clean.issues,[])
  const late=header();late.words=late.words.map(w=>w.t==='01-12-2026'?{...w,t:'02-12-2026'}:w)
  const outside=parseStatementPages([p1,p2,late])
  assert.deepEqual(outside.issues,[{code:'row-outside-period',page:3}]);assert.deepEqual(outside.period,clean.period)
  assert.equal(assessStatementImport(outside).status,'needs-review')
  const same=parseStatementPages([p1,p2,header(),header(bounds.replace(' - ',' — '))])
  assert.deepEqual(same.period,clean.period)
  assert.ok(!same.issues.some(x=>x.code==='period-conflict'))
  const conflict=parseStatementPages([p1,p2,header(),header('02 Nov 2026 - 01 Dec 2026')])
  assert.deepEqual(conflict.period,{statementDate:'2026-12-01',due:'2026-12-14'})
  assert.ok(conflict.issues.some(x=>x.code==='period-conflict'&&x.page===4))
  const inline=page([[['Scapia Federal Bank',20]],[['Account summary',310]],[['Billing cycle: '+bounds,30]]])
  assert.deepEqual(parseStatementPages([inline,p2,header()]).period,{start:'2026-11-01',close:'2026-11-30'})
  for(const bad of [header(bounds,'Fictional Label'),header(bounds,'Billing Cycle',30),header('01 Nov - 30 Nov'),header(bounds+' / 05 Dec 2026')])
    assert.deepEqual(parseStatementPages([p1,p2,bad]).period,{statementDate:'2026-12-01',due:'2026-12-14'})
  // This also represents a header read independently of the OCR transaction crop.
  const cropped=header(bounds,'Fictional Label')
  cropped.periodCandidates={cycles:[['2026-11-01','2026-11-30']]}
  assert.deepEqual(parseStatementPages([p1,p2,cropped]).period,clean.period)
})

test('unknown layout, foreign section and missing amounts do not turn into a successful match',()=>{
  assert.throws(()=>parseStatementPages([page([[['Merchant statement',30]],[['Date Description Amount',20]]])]),/unsupported/)
  const p=sampleHdfc()
  p.words=p.words.filter(w=>w.t!=='10.00')
  const bad=parseStatementPages([p,page([[['International Transactions',20]],hdfcHeader,[['01/11/2026',155],['USD PRICE',247],['USD 1.00',520]]])])
  assert.ok(bad.issues.some(x=>x.code==='unreadable-row'))
  assert.ok(bad.issues.some(x=>x.code==='unsupported-section'))
  assert.equal(assessStatementImport(bad).roundingCandidate,undefined)
  assert.equal(assessStatementImport(bad).status,'needs-review')
})

test('issuer rounding is not guessed; only a single exact bounded bill difference can be confirmed',async()=>{
  const data=parseStatementPages([sampleHdfc({totalDue:210_50})]),b=await cardBook()
  assert.equal(assessStatementImport(data).roundingCandidate,50)
  const nonround=parseStatementPages([sampleHdfc({totalDue:211_01})])
  assert.equal(assessStatementImport(nonround).roundingCandidate,undefined)
  await assert.rejects(b.run({type:'statement-import',staged:{...stage(data),reviewed:{issuerRounding:49}}}),/rounding/)
  const item={...stage(data),reviewed:{issuerRounding:50}}
  await b.run({type:'statement-import',staged:item})
  assert.deepEqual(await b.ledger.document(item.id),item)
  assert.equal(await b.balance('card'),0)
  assert.equal((await b.ledger.list('statement')).length,0)
  assert.equal((await b.ledger.book()).months.length,1,'only the original account opening generated a month')
  await b.restorable()
})

test('duplicate concurrent staging, including a different PDF for the same card cycle, never replaces evidence',async()=>{
  const b=await cardBook();await b.account('other','card')
  const data=parseStatementPages([sampleHdfc()]),item=stage(data)
  const writes=await Promise.allSettled([b.run({type:'statement-import',staged:item}),b.run({type:'statement-import',staged:item})])
  assert.equal(writes.filter(x=>x.status==='fulfilled').length,1)
  await assert.rejects(b.run({type:'statement-import',staged:{...item,card:'other'}}),/already been saved/)
  await assert.rejects(b.run({type:'statement-import',staged:stage(data,'b'.repeat(64))}),/closing date/)
  await b.run({type:'statement-import',staged:stage(data,'b'.repeat(64),'other')})
  assert.deepEqual((await b.ledger.related<StatementImport>('statement-import','card','card')).map(x=>x.id),[item.id])
  await b.restorable()
})

test('restore rejects a patched source row, a missing stage audit and hidden raw-file fields',async()=>{
  const b=await cardBook(),data=parseStatementPages([sampleHdfc()]),item=stage(data)
  assert.throws(()=>validateParsedStatement({...data,rawPdf:'wrong'} as ParsedStatement),/evidence fields/)
  await assert.rejects(b.run({type:'statement-import',staged:item,password:'not evidence'}),/evidence fields/)
  await b.run({id:'staged',type:'statement-import',staged:item})
  const doc=b.adapter.records.get('documents')!,ops=b.adapter.records.get('operations')!,op=ops.get('staged')
  ops.delete('staged')
  await assert.rejects(b.restorable(),/missing its review operation/)
  ops.set('staged',op);doc.set(item.id,{...item,data:{...data,rows:data.rows.map((r,i)=>i===0?{...r,amount:r.amount+1}:r)}})
  await assert.rejects(b.restorable(),/differs from its review operation/)
})

test('source evidence survives encrypted vault archive round-trip without storing raw PDF or inferred ledger movements',async()=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
  const pass='a fully synthetic test vault phrase',adapter=await createVault(pass),book=new Ledger(adapter)
  try{
    await book.command({id:'open',day:'2026-01-01',label:'Card',type:'account',account:{id:'card',type:'account',name:'Card',kind:'card',balance:0,limit:1000_00},opening:0})
    const item=stage(parseStatementPages([sampleHdfc()]))
    await book.command({id:'stage',day:'2026-12-01',label:'Review PDF',type:'statement-import',staged:item})
    const sealed=await adapter.backup();assert.ok(!(await sealed.text()).includes('PAYMENT RECEIVED'))
    const restored=await restoreVault(sealed,pass,true)
    try{
      const b=new Ledger(restored)
      assert.deepEqual(await b.document(item.id),JSON.parse(JSON.stringify(item)))
      assert.deepEqual((await b.book()).months,[])
      assert.equal((await b.accounts())[0].balance,0)
      assert.deepEqual(await b.list('statement'),[])
    }finally{restored.lock(false)}
  }finally{adapter.lock(false)}
})

test('generic statements require explicit INR currency evidence and reject conflicting or unverified currencies',()=>{
  const generic=(currency:string|undefined,header='Debit',amount='125.24')=>page([
    [['Credit card statement',20]],...currency?[ [['Statement currency: '+currency,20]] as [string,number][] ]:[],
    [['Statement period: 01/11/2026 to 30/11/2026',20]],
    [['Total amount due 125.24',20]],[['Total debits 125.24',20]],[['Total credits 0.00',20]],
    [['Date',20],['Description',165],[header,385],['Credit',500]],
    [['05/11/2026',20],['FICTIONAL SHOP',165],[amount,385]],
  ])
  for(const c of ['USD','XXX','Rs.','INR / USD','INR (ZZZ)'])
    assert.throws(()=>parseStatementPages([generic(c)]),/unsupported/,c)
  assert.throws(()=>parseStatementPages([generic(undefined)]),/unsupported/)
  assert.throws(()=>parseStatementPages([generic('USD','Debit INR')]),/unsupported/)
  assert.throws(()=>parseStatementPages([generic('INR','Debit USD')]),/unsupported/)
  assert.throws(()=>parseStatementPages([generic('INR','Debit','$125.24')]),/unsupported/)
  assert.equal(parseStatementPages([generic('INR')]).rows[0].amount,12524)
  assert.equal(parseStatementPages([generic(undefined,'Debit INR')]).rows[0].amount,12524)
  const separated=generic(undefined,'Debit INR')
  separated.words.push(...page([[['Statement currency',20]],[['USD',20]]]).words.map(w=>({...w,y:w.y+400})))
  assert.throws(()=>parseStatementPages([separated]),/unsupported/,'currency printed below the label is still evidence')
  const contradictorySummary=generic('INR')
  contradictorySummary.words.push(...page([[['Total amount due EUR 125.24',20]]]).words.map(w=>({...w,y:400})))
  assert.throws(()=>parseStatementPages([contradictorySummary]),/unsupported/)
  const p=sampleHdfc()
  p.words.push(...page([[['Currency conversion charges apply to foreign transactions.',20]]]).words.map(w=>({...w,y:380})))
  assert.equal(parseStatementPages([p]).issuer,'hdfc','ordinary issuer terms do not declare the statement currency')
  p.words.push(...page([[['Statement currency: USD',20]]]).words.map(w=>({...w,y:400})))
  assert.throws(()=>parseStatementPages([p]),/unsupported/,'a familiar issuer must not override the source currency')
})

test('HDFC explicit refund language is not a card payment and conflicting credits remain unclassified',()=>{
  const p=page([
    [['HDFC Bank',20]],[['Domestic Transactions',155]],hdfcHeader,
    [['01/11/2026',155],['FICTIONAL SHOP',247],['INR 100.00',520]],
    [['02/11/2026',155],['UPI PAYMENT REFUND',247],['INR 25.00 CR',520]],
    [['03/11/2026',155],['PAYMENT RECEIVED',247],['INR 50.00 CR',520]],
    [['04/11/2026',155],['PAYMENT RECEIVED REFUND',247],['INR 5.00 CR',520]],
    [['05/11/2026',155],['UPI PAYMENT',247],['INR 10.00 CR',520]],
    [['06/11/2026',155],['UPI PAYMENT REFUND',247],['INR 2.00 DR',520]],
  ])
  const d=parseStatementPages([p])
  assert.deepEqual(d.rows.map(r=>[r.kind,r.direction,r.amount]),[
    ['purchase','charge',10000],['refund','credit',2500],['payment','credit',5000],['other-credit','credit',500],['other-credit','credit',1000],
  ])
  assert.ok(d.issues.some(x=>x.code==='ambiguous-direction'))
})

test('HDFC keeps a payment reversal as exact unclassified debit, distinct from merchant purchases and UPI refunds',()=>{
  const d=parseStatementPages([page([
    [['HDFC Bank',20]],[['Domestic Transactions',155]],hdfcHeader,
    [['01/11/2026',155],['FICTIONAL SHOP',247],['INR 200.00 DR',520]],
    [['02/11/2026',155],['PAYMENT REVERSAL',247],['INR 100.00 DR',520]],
    [['03/11/2026',155],['UPI PAYMENT REFUND',247],['INR 25.00 CR',520]],
    [['04/11/2026',155],['REVERSAL OF BILL PAYMENT',247],['INR 20.15 DR',520]],
  ])])
  assert.deepEqual(d.rows.map(r=>[r.kind,r.direction,r.amount]),[
    ['purchase','charge',200_00],['other-charge','charge',100_00],['refund','credit',25_00],['other-charge','charge',20_15],
  ])
  assert.equal(assessStatementImport(d).charges,320_15)
  assert.equal(assessStatementImport(d).credits,25_00)
  assert.equal(d.issues.length,0,'all printed amounts and directions were readable')
})

test('an original HDFC PDF whose rupee sign extracts as the letter C reads rows and figures under their labels',()=>{
  const make=(sign:string)=>page([
    [['HDFC Bank Credit Cards',20]],[['Statement Date 20 Nov, 2026',20]],[['Billing Period 21 Oct, 2026 - 20 Nov, 2026',20]],
    [['PREVIOUS STATEMENT DUES',20],['PAYMENTS/CREDITS RECEIVED',140],['PURCHASES/DEBIT',270],['FINANCE CHARGES',390]],
    [[sign+'450.00',20],[sign+'450.00',140],[sign+'1,605.00',270],[sign+'0.00',390]],
    [['TOTAL AMOUNT DUE',20],['MINIMUM DUE',200],['DUE DATE',400]],[[sign+'1,605.00',20],[sign+'100.00',200],['09 Dec, 2026',400]],
    [['Domestic Transactions',28]],[['DATE & TIME',28],['TRANSACTION DESCRIPTION',154],['REWARDS',377],['AMOUNT',463],['PI',570]],
    [['20/10/2026',28],['IGST-VPS0000-RATE 18.0',154],[sign+' 18.00',448],['l',572]],
    [['21/10/2026| 14:56',28],['BPPY CC PAYMENT DP01',154],['+ '+sign+' 450.00',440],['l',572]],
    [['21/10/2026| 22:14',28],['FICTIONAL FOOD SHOP',154],['+ 10',385],[sign+' 387.00',448],['l',572]],
    [['23/10/2026| 18:42',28],['FICTIONAL SCHOOL FEES',154],['+ 32',385],[sign+' 1,200.00',448],['l',572]],
  ])
  const c=parseStatementPages([make('C')])
  assert.deepEqual(c,parseStatementPages([make('₹')]))
  assert.deepEqual(c.rows.map(x=>[x.day,x.time,x.direction,x.kind,x.amount]),[
    ['2026-10-20',undefined,'charge','fees',18_00],['2026-10-21','14:56','credit','payment',450_00],['2026-10-21','22:14','charge','purchase',387_00],['2026-10-23','18:42','charge','purchase',1200_00]])
  assert.deepEqual(c.printed,{previousBalance:450_00,totalCredits:450_00,totalDebits:1605_00,financeCharges:0,totalDue:1605_00,minimumDue:100_00})
  assert.deepEqual(c.period,{start:'2026-10-21',close:'2026-11-20',statementDate:'2026-11-20',due:'2026-12-09'})
  assert.equal(c.rows[0].postedDay,'2026-10-21');assert.deepEqual(c.issues,[],'tax on the last EMI is dated on the previous close')
  assert.equal(assessStatementImport(c).status,'figures-match')
})
const sbiHead=(due='1,618.50'):[string,number][][]=>[
  [['SBI CARD',20],['Monthly Statement',300]],[['XXXX XXXX XXXX XX42',20]],
  [['Total Amount Due ( ₹ )',20],['Minimum Amount Due ( ₹ )',220],['Payment Due Date',440]],[[due,20],['200.00',220],['05 Dec 2026',440]],
  [['Statement Date',440]],[['16 Nov 2026',440]],
  [['Previous Balance',20],['Payments, Reversals',130],['Purchases & Other',250],['Fee, Taxes &',360],['Total Outstanding',470]],
  [['& other Credits',130],['Debits',250],['Interest Charges',360]],
  [['2,000.00',20],['2,100.00',130],['1,600.00',250],['118.50',360],[due,470]],
]
const sbiRows:[string,number][][]=[
  [['Date',20],['Transaction Details',110],['Amount ( ₹ )',470]],[['for Statement Period: 17 Oct 26 to 16 Nov 26',110]],
  [['18 Oct 26',20],['PAYMENT RECEIVED 000DP016291',110],['2,000.00 C',480]],
  [['TRANSACTIONS FOR FICTIONAL PERSON',110]],
  [['20 Oct 26',20],['FICTIONAL GROCER HYDERABAD IN',110],['1,200.00 D',480]],
  [['24 Oct 26',20],['FICTIONAL PHONE SHOP',110],['9,000.00 M',480]],
  [['02 Nov 26',20],['FICTIONAL FUEL',110],['400.00 D',480]],[['04 Nov 26',20],['REFUND FICTIONAL GROCER',110],['100.00 C',480]],
  [['10 Nov 26',20],['ANNUAL FEE',110],['100.00 D',480]],[['IGST DB @ 18.00%',110],['18.50 D',480]],
  [['Transactions highlighted in grey are moved to an EMI',20]],[['30 Nov 26',20],['FICTIONAL OFFER',110],['500.00 D',480]],
]
test('an SBI Card statement reads both subtotals, undated tax and purchases moved to an EMI, and refuses an unsigned credit',()=>{
  const d=parseStatementPages([page(sbiHead()),page(sbiRows)])
  assert.equal(d.issuer,'sbi')
  assert.deepEqual(d.period,{start:'2026-10-17',close:'2026-11-16',statementDate:'2026-11-16',due:'2026-12-05'})
  assert.deepEqual(d.rows.map(x=>[x.day,x.direction,x.kind,x.amount]),[
    ['2026-10-18','credit','payment',2000_00],['2026-10-20','charge','purchase',1200_00],['2026-11-02','charge','purchase',400_00],
    ['2026-11-04','credit','refund',100_00],['2026-11-10','charge','fees',100_00],['2026-11-16','charge','fees',18_50]])
  assert.deepEqual(d.printed,{previousBalance:2000_00,totalCredits:2100_00,totalDebits:1718_50,totalDue:1618_50,minimumDue:200_00})
  assert.deepEqual(d.issues,[]);assert.equal(assessStatementImport(d).status,'figures-match')
  const wrong=parseStatementPages([page(sbiHead('1,618.60')),page(sbiRows)])
  assert.equal(assessStatementImport(wrong).status,'needs-review')
  const lost=structuredClone(sbiRows);lost[2][2][0]='2,000.00'
  const unsigned=parseStatementPages([page(sbiHead()),page(lost)])
  assert.equal(unsigned.rows.length,5);assert.deepEqual(unsigned.issues,[{code:'ambiguous-direction',page:2}])
  assert.equal(assessStatementImport(unsigned).status,'needs-review')
})
test('the printed card ending comes only from a masked card number on the first page',()=>{
  const ending=(...text:string[])=>printedCardEnding([page(text.map(t=>[[t,20]]))])
  assert.equal(ending('XXXX XXXX XXXX XX42'),'42');assert.equal(ending('Card No. 65290010XXXX4321'),'4321')
  assert.equal(ending('X X X X X X X X X X X X 4 3 2 1'),'4321')
  assert.equal(ending('Mobile XXXXXX1234','Account 0001015260009887654'),undefined)
  assert.equal(ending('XXXX XXXX XXXX 4321','XXXX XXXX XXXX 9999'),undefined,'two different numbers settle nothing')
})
test('a layout without its own reader never turns an unsigned payment into a purchase, and reads a CR column',()=>{
  const generic=(rows:[string,number][][],head:[string,number][]=[['Date',20],['Description',120],['Amount (INR)',420]])=>
    parseStatementPages([page([[['Credit Card Statement',20]],[['Statement Period: 01/11/2026 to 30/11/2026',20]],head,...rows])])
  const unsigned=generic([[['05/11/2026',20],['CC PAYMENT NETBANKING',120],['5,000.00',420]],[['06/11/2026',20],['FICTIONAL SHOP',120],['100.00',420]]])
  assert.deepEqual(unsigned.rows.map(x=>[x.direction,x.amount]),[['charge',100_00]])
  assert.deepEqual(unsigned.issues,[{code:'ambiguous-direction',page:1}])
  const column=generic([[['05/11/2026',20],['PAYMENT RECEIVED',120],['CR',370],['5,000.00',420]],[['06/11/2026',20],['FICTIONAL SHOP',120],['DR',370],['100.00',420]]])
  assert.deepEqual(column.rows.map(x=>[x.direction,x.kind,x.amount]),[['credit','payment',5000_00],['charge','purchase',100_00]])
  assert.deepEqual(column.issues,[])
})
test('SBI Card headings with attached units, equation signs, credit marks and empty cells keep every figure in its place',()=>{
  const summary=(values:string[],due='1,618.50')=>{const head=sbiHead(due);return page([...head.slice(0,-1),values.map((v,i):[string,number]=>[v,[20,130,250,360,470][i]])])}
  const good=parseStatementPages([page(sbiHead()),page(sbiRows)])
  for(const [date,amount] of [['Date:','Amount(₹)'],['Txn.Date','Amount(Rs.)']])
    assert.deepEqual(parseStatementPages([page(sbiHead()),page([[[date,20],['Transaction Details',110],[amount,470]],...sbiRows.slice(1)])]),good)
  for(const values of [['2,000.00','- 2,100.00','+ 1,600.00','+ 118.50','= 1,618.50'],['2,000.00','2,100.00 CR','1,600.00','118.50','1,618.50'],['2,000.00','2,100.00 C','1,600.00','118.50','1,618.50']])
    assert.deepEqual(parseStatementPages([summary(values),page(sbiRows)]).printed,good.printed)
  for(const none of ['0','-','NIL'])
    assert.deepEqual(parseStatementPages([summary(['2,000.00',none,'1,600.00','118.50','3,718.50'],'3,718.50'),page(sbiRows)]).printed,{previousBalance:2000_00,totalCredits:0,totalDebits:1718_50,totalDue:3718_50,minimumDue:200_00})
  assert.equal(parseStatementPages([summary(['500.00 CR','100.00','1,600.00','118.50','1,118.50'],'1,118.50'),page(sbiRows)]).printed.previousBalance,-500_00)
  const wrong=parseStatementPages([summary(['2,000.00','2,100.00','1,600.00','118.50','1,700.00']),page(sbiRows)])
  assert.deepEqual([wrong.printed.previousBalance,wrong.printed.totalDebits,wrong.issues],[undefined,undefined,[{code:'summary-relationship',page:1}]])
})
test('SBI Card lines that are unsigned in a scan, negative, foreign or without one clear close are left out with a warning',()=>{
  const read=(rows:[string,number][][],extra:Partial<StatementPage>={},more:StatementPage[]=[])=>parseStatementPages([page(sbiHead()),page([...sbiRows.slice(0,2),...rows],extra),...more])
  const wallet:[string,number][][]=[[['18 Oct 26',20],['FICTIONAL WALLET',110],['2,000.00',480]],[['20 Oct 26',20],['FICTIONAL GROCER',110],['1,200.00 D',480]]]
  assert.deepEqual(read(wallet).rows.map(x=>x.direction),['charge','charge'],'a text statement leaves the letter off charges only')
  const scan=read(wallet,{method:'ocr'});assert.deepEqual([scan.rows.length,scan.issues],[1,[{code:'ambiguous-direction',page:2}]])
  const minus=read([[['20 Oct 26',20],['FICTIONAL GROCER',110],['1,200.00 D',480]],[['21 Oct 26',20],['FICTIONAL ADJUSTMENT',110],['- 50.00 D',480]]])
  assert.deepEqual([minus.rows.map(x=>x.description),minus.issues],[['FICTIONAL GROCER'],[{code:'ambiguous-direction',page:2}]])
  const wrapped=read([[['10 Nov 26',20],['ANNUAL FEE',110],['100.00 D',480]],[['IGST DB @ 18.00%',110]],[['18.50 D',480]]])
  assert.deepEqual([wrapped.rows.map(x=>[x.day,x.kind,x.amount]),wrapped.issues],[[['2026-11-10','fees',100_00],['2026-11-16','fees',18_50]],[]])
  const foreign=page([[['International Transactions',20]],[['Date',20],['Transaction Details',110],['Amount (USD)',470]],[['05 Nov 26',20],['FICTIONAL SHOP',110],['25.00 D',480]]])
  const abroad=read(wallet.slice(1),{},[foreign]);assert.deepEqual([abroad.rows.length,abroad.issues],[1,[{code:'unsupported-section',page:3}]])
  const other=page([...sbiRows.slice(0,1),[['for Statement Period: 17 Nov 26 to 16 Dec 26',110]],[['IGST DB @ 18.00%',110],['18.50 D',480]]])
  const two=read([...wallet.slice(1),[['IGST DB @ 18.00%',110],['9.00 D',480]]],{},[other])
  assert.equal(two.rows.length,1);assert.ok(two.issues.some(x=>x.code==='missing-date'));assert.ok(two.issues.some(x=>x.code==='period-conflict'))
})
test('an HDFC international table stays unread when it goes on to the next page with only its column headings',()=>{
  const head:[string,number][]=[['DATE & TIME',28],['TRANSACTION DESCRIPTION',154],['REWARDS',377],['AMOUNT',463],['PI',570]]
  const row=(day:string,desc:string,amount:string):[string,number][]=>[[day+'| 10:00',28],[desc,154],['1',385],['₹ '+amount,448],['l',572]]
  const d=parseStatementPages([page([[['HDFC Bank',30]],[['Domestic Transactions',28]],head,row('01/11/2026','FICTIONAL SHOP','100.00')]),
    page([[['Continued',28]],head,row('02/11/2026','FICTIONAL SHOP TWO','40.00')]),
    page([[['International Transactions',28]],head,row('03/11/2026','SHOP ABROAD','25.00')]),page([[['Continued',28]],head,row('04/11/2026','SHOP ABROAD TWO','30.00')]),
    page([[['Domestic Transactions',28]],head,row('05/11/2026','FICTIONAL SHOP THREE','50.00')])])
  assert.deepEqual(d.rows.map(x=>x.description),['FICTIONAL SHOP','FICTIONAL SHOP TWO','FICTIONAL SHOP THREE'])
  assert.deepEqual(d.issues.map(x=>[x.code,x.page]),[['unsupported-section',3],['unsupported-section',4]])
})
test('a summary box that contradicts the figure beside its label leaves that figure open',()=>{
  const make=(box:string)=>parseStatementPages([page([...sbiHead(),[['Total Amount Due 1,618.50',20]]]),page(sbiRows)].map((p,i)=>i?p:{...p,words:p.words.map(w=>w.t==='200.00'?w:w.t==='1,618.50'&&w.y===20+3*16?{...w,t:box}:w)}))
  assert.deepEqual([make('1,618.50').printed.totalDue,make('1,618.50').issues],[1618_50,[]])
  const d=make('1,818.50');assert.equal(d.printed.totalDue,undefined);assert.deepEqual(d.issues,[{code:'conflicting-summary',page:1}])
})
test('a scanned credit balance needs its digits to agree with the full reading',()=>{
  for(const raw of ['- ₹ 500.00','₹ -500.00','−₹500.00','– X 500.00','€ -500.00'])assert.deepEqual([balanceSign(raw).negative,balanceSign(raw).prefix],[true,2],raw)
  for(const raw of ['₹ 500.00 CR','@ 500.00 C R'])assert.deepEqual([balanceSign(raw).negative,balanceSign(raw).prefix],[true,1],raw)
  assert.equal(balanceSign('- 500.00').agrees(7500_00),false);assert.equal(balanceSign('- ₹ 500.00').agrees(500_00),true)
  assert.equal(balanceSign('2500.00').agrees(500_00),true,'a rupee sign read as a digit does not decide an ordinary balance')
})
test('open imports come before discarded ones, the latest statement first',()=>{
  const item=(id:string,close?:string,discarded=false,stagedOn='2026-12-01')=>({id,stagedOn,data:{period:close?{close}:{}},...(discarded?{discarded:{day:stagedOn,operation:'x'}}:{})})
  assert.deepEqual(newestImports([item('a','2026-09-30'),item('b','2026-11-30',true),item('c','2026-11-30'),item('d',undefined,false,'2026-12-20'),item('e','2026-10-31')]).map(x=>x.id),['d','c','e','a','b'])
})
