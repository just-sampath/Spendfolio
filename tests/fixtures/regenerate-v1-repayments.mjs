// Run from this repository with a clean checkout of the unmodified V1 release:
// node --import tsx tests/fixtures/regenerate-v1-repayments.mjs /path/to/v1-checkout
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { resolve,join } from 'node:path'
import { pathToFileURL } from 'node:url'
import 'fake-indexeddb/auto'

const release='cb0498794823b5807dbe160010778f99d99439da'
const root=resolve(process.argv[2]??'.')
assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),release)
assert.equal(execFileSync('git',['-C',root,'status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'')
const load=file=>import(pathToFileURL(join(root,file)).href)
const {createVault,database,request,transaction}=await load('src/data/core/vault.ts')
const {Ledger,stores}=await load('src/data/core/repository.ts')
const phrase='fictional installed V1 repayment fixture'
const adapter=await createVault(phrase),book=new Ledger(adapter)
try{
  for(const [suffix,payDay,fee] of [['after','2026-12-01',false],['close','2026-11-30',true]]){
    const bank='bank-'+suffix,card='card-'+suffix,plan='plan-'+suffix,bill='bill-'+suffix
    for(const [id,name,kind,opening] of [
      [bank,'Fictional Bank '+suffix,'bank',3000_00],[card,suffix==='after'?'Fictional After-close':'Fictional Closing-day','card',0],
    ])await book.command({type:'account',id:'open-'+id,day:'2026-10-31',label:name,opening,
      account:{id,type:'account',kind,name,balance:0,...(kind==='card'?{limit:5000_00}:{})}})
    await book.command({type:'purchase',id:'purchase-'+suffix,day:'2026-11-05',label:'FICTIONAL OFFICE SUPPLIES',
      category:'shopping',funding:[{account:card,amount:1000_00}],shares:[]})
    const statement={id:bill,name:'Fictional November bill',card,start:'2026-11-01',close:'2026-11-30',due:'2026-12-14',total:1000_00,minimum:550_00,rounding:false}
    await book.command({type:'statement',id:'record-'+bill,day:'2026-11-30',label:'Fictional printed bill',statement})
    const installment=(id,due,principal,interest,fee)=>({id,due,principal,interest,fee,paidPrincipal:0,paidInterest:0,paidFee:0})
    await book.command({type:'plan',id:'record-'+plan,day:'2026-11-28',label:'Fictional direct EMI',plan:{
      type:'plan',id:plan,name:'Fictional direct EMI',debt:card,certainty:'exact',noCost:false,subsidy:0,
      installments:[installment('principal','2026-11-30',500_00,80_00,20_00),installment('fees','2026-12-02',100_00,10_00,20_00)],
    }})
    await book.command({type:'emi-payment',id:'pay-'+suffix,day:payDay,label:'FICTIONAL DIRECT EMI PRINCIPAL AND COST',
      plan,installment:'principal',statement:bill,funding:[{account:bank,amount:600_00}]})
    if(fee){
      await book.command({type:'emi-payment',id:'pay-fee',day:'2026-12-02',label:'FICTIONAL DIRECT EMI FEE ONLY',
        plan,installment:'fees',funding:[{account:bank,amount:30_00}]})
      // Editing the known dates on V1 also saves a gross-adjusted closing snapshot.
      await book.command({type:'statement',id:'check-'+bill,day:'2026-12-03',label:'Recheck fictional printed bill',statement})
    }
    const defect=await book.document(bill)
    assert.equal(defect.paid,fee?630_00:600_00)
    assert.equal(defect.ledger,fee?-1100_00:-1000_00)
    assert.equal((await book.document(card)).balance,-500_00)
  }
  const db=await database()
  try{
    const tx=db.transaction(['meta',...stores]),closed=transaction(tx)
    const [state,...rows]=await Promise.all([request(tx.objectStore('meta').get('active')),
      ...stores.map(store=>request(tx.objectStore(store).getAll()))])
    await closed
    assert.equal(db.version,2)
    const snapshot={release,version:db.version,phrase,state,rows:Object.fromEntries(stores.map((s,i)=>[
      s,rows[i].map(r=>({...r,data:Buffer.from(r.data).toString('base64')})),
    ]))}
    await writeFile(new URL('./v1-repayment-vault.json',import.meta.url),JSON.stringify(snapshot,null,2)+'\n')
  }finally{db.close()}
}finally{adapter.lock(false)}
