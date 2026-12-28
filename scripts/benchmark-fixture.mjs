/**
 * Synthetic fixture generator. Each value is sealed using the public version-1
 * format and a disposable benchmark-only passphrase; no user vault is accessed.
 * OpenSSL generates the fixture off-browser, so measured restore starts with a
 * sealed file instead of timing hundreds of thousands of synthetic UI writes.
 */
import { createCipheriv, createHmac, hkdfSync, pbkdf2Sync, randomBytes } from 'node:crypto'
import { closeSync, openSync, writeSync } from 'node:fs'
import { addRollup, estimatedSchedule } from '../src/domain/math.ts'
import { applyRollup } from '../src/domain/ledger.ts'
import { defaultCatalog } from '../src/domain/model.ts'
import { attachmentBytes } from '../src/data/repository.ts'

export function makeBenchmarkFixture(path,passphrase,years=10) {
  if(!Number.isInteger(years)||years<1||years>10)throw new Error('Choose 1–10 fixture years.')
  const started=Date.now(), salt=randomBytes(16)
  const derived=pbkdf2Sync(passphrase,salt,600_000,32,'sha256')
  const data=Buffer.from(hkdfSync('sha256',derived,salt,'spendfolio/v1/records',32))
  const lookup=Buffer.from(hkdfSync('sha256',derived,salt,'spendfolio/v1/indices',32))
  derived.fill(0)
  const seal=(clear,ad)=>{
    const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',data,iv)
    cipher.setAAD(Buffer.from(ad))
    return Buffer.concat([iv,cipher.update(clear instanceof Uint8Array?clear:JSON.stringify(clear)),cipher.final(),cipher.getAuthTag()]).toString('base64')
  }
  const hash=s=>createHmac('sha256',lookup).update(s).digest('hex')
  const check=seal({verify:'spendfolio/v1'},'vault-check')
  const header=JSON.stringify({format:'Spendfolio sealed backup',version:1,salt:salt.toString('base64'),check})
  const fd=openSync(path,'w',0o600)
  const catalog=defaultCatalog();const rolls=new Map()
  const groups=Object.fromEntries(['documents','entries','months','receipts','operations'].map(s=>[s,[]]))
  const blinded=new Map()
  let index=0,count=0,postings=0,receipts=0,bills=0,plans=0
  const balances=new Map([['bank',0],['cash',0],['card',0],['friend',0]])
  const monthStart=(year,month)=>new Date(Date.UTC(year,month,1)).toISOString().slice(0,10)
  const start=Date.UTC(2027-years,0,1), end=Date.UTC(2027,0,1)
  const pushChunk=(store)=>{
    const rows=groups[store]
    if(!rows.length)return
    writeSync(fd,seal({store,rows},header+'|'+index++)+'\n')
    count+=rows.length;groups[store]=[]
  }
  const put=(store,id,value,bucket='',order='')=>{
    const key=hash(store+'/id/'+id)
    const pos=bucket?store+'/bucket/'+bucket:''
    if(pos&&!blinded.has(pos))blinded.set(pos,hash(pos))
    const b=pos?blinded.get(pos):''
    const ad='spendfolio/v1|'+store+'|'+key+'|'+b+'|'+order
    groups[store].push({id:key,b,o:order,data:seal(value,ad)})
    if(groups[store].length>=(store==='receipts'?1:256))pushChunk(store)
  }
  const doc=d=>put('documents',d.id,d,d.type,d.id)
  const event=e=>{
    for(const part of e.legs)if(!part.account.startsWith('@'))balances.set(part.account,(balances.get(part.account)??0)+part.delta)
    const m=e.day.slice(0,7)
    if(!rolls.has(m))rolls.set(m,addRollup(m))
    applyRollup(rolls.get(m),e)
    put('entries',e.id,e,m,e.day.slice(-2)+':'+e.id)
    put('operations',e.id,{fingerprint:hash('fixture-retry/'+e.id)})
    postings++
  }
  try{
    writeSync(fd,header+'\n')
    event({id:'opening-000',day:monthStart(2027-years,0),kind:'opening',label:'Synthetic opening balance',amount:2_000_000_00,own:2_000_000_00,legs:[{account:'bank',delta:2_000_000_00},{account:'@equity',delta:-2_000_000_00}],income:0,spend:0,cashback:0,refund:0,cashIn:0,cashOut:0})
    for(let at=start;at<end;at+=86_400_000){
      const day=new Date(at).toISOString().slice(0,10), month=day.slice(0,7)
      for(let j=0;j<30;j++){
        const i=postings,id='bench-'+String(i).padStart(7,'0'),amount=i*15641%137_479+71
        const kind=i%54===0?'income':i%129===0?'card-payment':i%87===0?'transfer':'purchase'
        const paidBy=i%4===0?'card':i%18===0?'cash':'bank'
        const linkedPurchase=kind==='purchase'
        const shared=i%233===0&&linkedPurchase, friend=shared?Math.floor(amount/4):0
        const expense=linkedPurchase?amount-friend:0
        const category=linkedPurchase?catalog.categories[i%catalog.categories.length].id:undefined
        const legs=kind==='income'?[{account:'bank',delta:amount},{account:'@income',delta:-amount}]
          :kind==='transfer'?[{account:'bank',delta:-amount},{account:'cash',delta:amount}]
          :kind==='card-payment'?[{account:'bank',delta:-amount},{account:'card',delta:amount}]
          :[{account:paidBy,delta:-amount},{account:'@spend',delta:expense},...(friend?[{account:'friend',delta:friend}]:[])]
        const e={id,day,kind,label:i%97===0?'Recurring coffee order':'Synthetic everyday item '+i,amount,own:linkedPurchase?expense:amount,
          legs,category,project:shared?'bench-trip':undefined,income:kind==='income'?amount:0,spend:expense,cashback:0,refund:0,
          cashIn:kind==='income'?amount:0,cashOut:(linkedPurchase&&paidBy!=='card'||kind==='card-payment')?amount:0}
        event(e)
        if(linkedPurchase)doc({type:'claim',id,total:amount,own:expense,refunded:0,ownRefunded:0,cashback:0,project:e.project,category,
          funding:[{account:paidBy,amount}],shares:friend?[{person:'friend',amount:friend,refunded:0,settled:0}]:[],plans:[]})
      }
      if(day.endsWith('-14')){
        const id='bill-'+ ++bills
        doc({type:'statement',id,name:'Synthetic monthly statement',card:'card',start:month+'-01',close:day,due:month+'-28',total:1_490_75+bills*200,minimum:499_00,paid:0,ledger:-1_490_19,rounding:true})
      }
      if(day.endsWith('-18')){
        const id='receipt-'+ ++receipts
        const bytes=randomBytes(96*1024+(receipts%8)*16*1024)
        Buffer.from('%PDF-1.4 Synthetic benchmark content').copy(bytes)
        put('receipts',id,attachmentBytes({id,name:id+'.pdf',mime:'application/pdf',bytes}))
      }
    }
    catalog.months=[...rolls.keys()];doc(catalog)
    for(const [month,roll] of rolls)put('months',month,roll)
    for(const [id,balance] of balances)doc({type:'account',id,kind:id==='friend'?'person':id,name:'Synthetic '+id,balance,limit:id==='card'?500_000_00:undefined})
    doc({type:'project',id:'bench-trip',name:'Synthetic trip',kind:'trip',start:monthStart(2027-years,0),color:'#776582',people:['friend'],status:'open'})
    const scheduleCount=Math.max(4,years*2+4)
    for(let i=0;i<scheduleCount;i++){
      const id='plan-'+ ++plans
      doc({type:'plan',id,name:'Synthetic repayment plan '+i,debt:'card',certainty:i%2?'estimated':'exact',noCost:false,subsidy:0,
        installments:estimatedSchedule(12,'2026-12-02',24_000_00,2_974_97,499_00)})
    }
    for(const store of Object.keys(groups))pushChunk(store)
    writeSync(fd,seal({end:true,count},header+'|'+index)+'\n')
    return {years,postings,records:count,bills,plans,receipts,fixture_ms:Date.now()-started}
  }finally{closeSync(fd);data.fill(0);lookup.fill(0)}
}
