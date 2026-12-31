/**
 * Synthetic, current-format fixture generator. All records use public
 * versioned encryption and disposable benchmark-only keys; no user vault.
 * OpenSSL generates a representative valid sealed book outside Chromium so
 * the timed import exercises the actual app's staged integrity and indexing.
 */
import { createCipheriv, createHash, createHmac, hkdfSync, pbkdf2Sync, randomBytes } from 'node:crypto'
import { closeSync, openSync, writeSync } from 'node:fs'
import { addRollup, canonical, estimatedSchedule } from '../src/domain/core/math.ts'
import { applyRollup } from '../src/domain/ledger/ledger.ts'
import { makeShare } from '../src/domain/ledger/obligations.ts'
import { defaultCatalog } from '../src/domain/core/model.ts'
import { attachmentBytes } from '../src/data/core/repository.ts'

export function makeBenchmarkFixture(path,passphrase,years=10) {
  if(!Number.isInteger(years)||years<1||years>10)throw new Error('Choose 1–10 fixture years.')
  const started=Date.now(),salt=randomBytes(16)
  const derived=pbkdf2Sync(passphrase,salt,600_000,32,'sha256')
  const data=Buffer.from(hkdfSync('sha256',derived,salt,'spendfolio/v1/records',32))
  const lookup=Buffer.from(hkdfSync('sha256',derived,salt,'spendfolio/v1/indices',32))
  derived.fill(0)
  const seal=(clear,ad)=>{
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',data,iv)
    cipher.setAAD(Buffer.from(ad))
    return Buffer.concat([iv,cipher.update(clear instanceof Uint8Array?clear:JSON.stringify(clear)),cipher.final(),cipher.getAuthTag()]).toString('base64')
  }
  const hash=s=>createHmac('sha256',lookup).update(s).digest('hex')
  const digest=s=>createHash('sha256').update(s).digest('hex')
  const check=seal({verify:'spendfolio/v1'},'vault-check')
  const header=JSON.stringify({format:'Spendfolio sealed backup',version:1,salt:salt.toString('base64'),check,archive:2,legacyRecords:false})
  const fd=openSync(path,'w',0o600),catalog=defaultCatalog(),rolls=new Map()
  const groups=Object.fromEntries(['documents','entries','months','receipts','operations'].map(s=>[s,[]]))
  const counts=Object.fromEntries(Object.keys(groups).map(s=>[s,0])),blinded=new Map(),billRows=[]
  let index=0,count=0,revision=0,chain='',postings=0,receipts=0,bills=0,plans=0,lastReceiptMonth='',friendClaims=0
  const balances=new Map([['bank',0],['cash',0],['card',0],['friend',0],['loan',0]])
  const account=(id,balance=0)=>({type:'account',id,kind:id==='friend'?'person':id,name:'Synthetic '+id,balance,
    limit:id==='card'?500_000_00:undefined,...(id==='friend'?{receivable:Math.max(0,balance),payable:0}:{})})
  const monthStart=(year,month)=>new Date(Date.UTC(year,month,1)).toISOString().slice(0,10)
  const start=Date.UTC(2024-years,0,1),end=Date.UTC(2024,0,1)
  const pushChunk=(store)=>{
    const rows=groups[store];if(!rows.length)return
    const sealed=seal({store,rows},header+'|'+index++)
    chain=createHash('sha256').update(chain).update(Buffer.from(sealed,'base64')).digest('hex')
    writeSync(fd,sealed+'\n');count+=rows.length;counts[store]+=rows.length;groups[store]=[]
  }
  const put=(store,id,value,bucket='',order='')=>{
    const key=hash(store+'/id/'+id),pos=bucket?store+'/bucket/'+bucket:''
    if(pos&&!blinded.has(pos))blinded.set(pos,hash(pos))
    const b=pos?blinded.get(pos):'',o=store==='documents'?key:order
    const ad='spendfolio/v1|'+store+'|'+key+'|'+b+'|'+o
    groups[store].push({id:key,b,o,data:seal(value,ad)})
    if(groups[store].length>=(store==='receipts'?1:256))pushChunk(store)
  }
  const doc=d=>put('documents',d.id,d,d.type)
  const operation=(command,attachmentHash)=>{
    put('operations',command.id,{id:command.id,revision:++revision,command,attachmentHash,fingerprint:digest(canonical({cmd:command,attachment:attachmentHash}))})
  }
  const event=(e,cmd,attachmentHash)=>{
    for(const part of e.legs)if(!part.account.startsWith('@'))balances.set(part.account,(balances.get(part.account)??0)+part.delta)
    if(e.kind==='card-payment')for(const s of billRows)if(e.day>s.close)s.paid=Math.min(s.total,s.paid+e.amount)
    const m=e.day.slice(0,7)
    if(!rolls.has(m))rolls.set(m,addRollup(m))
    applyRollup(rolls.get(m),e)
    put('entries',e.id,e,m,e.day.slice(-2)+':'+e.id)
    operation(cmd,attachmentHash);postings++
  }
  try{
    writeSync(fd,header+'\n')
    const opening={id:'opening-000',day:monthStart(2024-years,0),label:'Synthetic opening balance'},initial=2_000_000_00
    for(const id of balances.keys())if(id!=='bank')operation({id:'setup-'+id,day:opening.day,label:'Create '+id,type:'account',account:account(id),opening:0})
    event({...opening,kind:'opening',amount:initial,own:initial,legs:[{account:'bank',delta:initial},{account:'@equity',delta:-initial}],income:0,spend:0,cashback:0,refund:0,cashIn:0,cashOut:0},
      {...opening,type:'account',account:account('bank'),opening:initial})
    const project={type:'project',id:'bench-trip',name:'Synthetic trip',kind:'trip',start:opening.day,color:'#776582',people:['friend'],status:'open'}
    doc(project);operation({id:'project-setup',day:opening.day,label:project.name,type:'save',record:project})
    for(let at=start;at<end;at+=86_400_000){
      const day=new Date(at).toISOString().slice(0,10),month=day.slice(0,7)
      for(let j=0;j<30;j++){
        const i=postings,id='bench-'+String(i).padStart(7,'0'),base=i*15641%137_479+71
        const payable=Math.max(0,-balances.get('card'))
        const kind=i%54===0?'income':i%129===0&&payable?'card-payment':i%87===0?'transfer':'purchase'
        const amount=kind==='income'?base*58:kind==='card-payment'?Math.min(payable,base*15):base
        const paidBy=i%4===0?'card':i%18===0?'cash':'bank',linkedPurchase=kind==='purchase'
        const shared=i%233===0&&linkedPurchase,friend=shared?Math.floor(amount/4):0
        const expense=linkedPurchase?amount-friend:0
        const category=linkedPurchase?catalog.categories[i%catalog.categories.length].id:undefined
        const shares=friend?[{person:'friend',amount:friend}]:[]
        const funding=[{account:paidBy,amount}]
        const legs=kind==='income'?[{account:'bank',delta:amount},{account:'@income',delta:-amount}]
          :kind==='transfer'?[{account:'bank',delta:-amount},{account:'cash',delta:amount}]
          :kind==='card-payment'?[{account:'bank',delta:-amount},{account:'card',delta:amount}]
          :[{account:paidBy,delta:-amount},{account:'@spend',delta:expense},...(friend?[{account:'friend',delta:friend}]:[])]
        const meta={id,day,label:i%97===0?'Recurring coffee order':'Synthetic everyday item '+i}
        const e={...meta,kind,amount,own:linkedPurchase?expense:amount,legs,category,project:friend?'bench-trip':undefined,
          income:kind==='income'?amount:0,spend:expense,cashback:0,refund:0,cashIn:kind==='income'?amount:0,
          cashOut:(linkedPurchase&&paidBy!=='card'||kind==='card-payment')?amount:0}
        let attachmentHash
        if(linkedPurchase&&day.endsWith('-18')&&lastReceiptMonth!==month){
          lastReceiptMonth=month;const receipt='receipt-'+ ++receipts,bytes=randomBytes(96*1024+(receipts%8)*16*1024)
          Buffer.from('%PDF-1.4 Synthetic benchmark content').copy(bytes)
          const name=receipt+'.pdf',mime='application/pdf',body=attachmentBytes({id:receipt,name,mime,bytes})
          e.receipt=receipt;attachmentHash=digest(body);put('receipts',receipt,body)
          doc({type:'receipt-link',id:'receipt-link:'+receipt,entry:id,receipt,added:day,name,mime,size:bytes.length})
        }
        let cmd
        if(linkedPurchase){
          e.split=funding;e.shares=shares
          if(i%97===0){e.merchant='Recurring coffee';e.tags=['coffee']}
          cmd={...meta,type:kind,funding,category,project:e.project,shares,receipt:e.receipt,merchant:e.merchant,tags:e.tags}
          const claim={type:'claim',id,total:amount,own:expense,refunded:0,ownRefunded:0,cashback:0,project:e.project,category,
            funding,shares:shares.map(s=>({...s,refunded:0,settled:0})),plans:[]}
          doc(claim)
          for(const s of claim.shares){doc(makeShare(claim,s,day,meta.label));friendClaims++}
        }else if(kind==='income')cmd={...meta,type:kind,account:'bank',amount}
        else if(kind==='transfer')cmd={...meta,type:kind,from:'bank',to:'cash',amount}
        else{e.cardPaymentTo='card';cmd={...meta,type:kind,card:'card',funding:[{account:'bank',amount}]}}
        event(e,cmd,attachmentHash)
      }
      if(day.endsWith('-14')){
        const id='bill-'+ ++bills,ledger=balances.get('card'),total=Math.max(0,-ledger)
        billRows.push({type:'statement',id,name:'Synthetic monthly statement',card:'card',start:billRows.length?billRows.at(-1).close.slice(0,7)+'-15':month+'-01',close:day,due:month+'-28',total,minimum:Math.ceil(total/20),paid:0,ledger,rounding:false})
      }
    }
    const scheduleCount=Math.max(4,years*2+4),loanPrincipal=scheduleCount*24_000_00
    const draw={id:'loan-draw-final',day:'2023-12-01',label:'Synthetic scheduled loans draw'}
    event({...draw,kind:'loan-draw',amount:loanPrincipal,own:loanPrincipal,legs:[{account:'loan',delta:-loanPrincipal},{account:'bank',delta:loanPrincipal}],income:0,spend:0,cashback:0,refund:0,cashIn:loanPrincipal,cashOut:0},
      {...draw,type:'loan-draw',loan:'loan',account:'bank',amount:loanPrincipal})
    catalog.months=[...rolls.keys()];catalog.merchants=['Recurring coffee'];catalog.tags=['coffee'];doc(catalog)
    for(const [month,roll] of rolls)put('months',month,roll)
    for(const [id,balance] of balances)doc(account(id,balance))
    for(const bill of billRows){doc(bill);const {type,paid,ledger,...statement}=bill;operation({id:'snapshot-'+bill.id,day:bill.close,label:bill.name,type:'statement',statement})}
    for(let i=0;i<scheduleCount;i++){
      const id='plan-'+ ++plans
      const plan={type:'plan',id,name:'Synthetic repayment plan '+i,debt:'loan',certainty:i%2?'estimated':'exact',noCost:false,subsidy:0,
        installments:estimatedSchedule(12,'2023-12-02',24_000_00,2_974_97,499_00)}
      doc(plan);operation({id:'schedule-'+id,day:'2023-12-01',label:plan.name,type:'plan',plan})
    }
    for(const store of Object.keys(groups))pushChunk(store)
    writeSync(fd,seal({end:true,count,manifest:{chain,counts,frames:index,revision,prepared:new Date().toISOString()}},header+'|'+index)+'\n')
    return {years,postings,records:count,bills,plans,receipts,friendClaims,fixture_ms:Date.now()-started}
  }finally{closeSync(fd);data.fill(0);lookup.fill(0)}
}
