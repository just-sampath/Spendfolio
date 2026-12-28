import { createServer } from 'vite'
import { chromium } from 'playwright'
const browser=await chromium.launch({args:['--disable-dev-shm-usage'],...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{})})
const vite=await createServer({server:{host:'127.0.0.1',port:4174,strictPort:true,hmr:false}})
await vite.listen()
const phrase='reproducible synthetic benchmark only'
try{
  const small=await browser.newContext(),p=await small.newPage()
  await p.goto('http://127.0.0.1:4174/')
  const normal=await p.evaluate(async(pass)=>{
    const {Ledger}=await import('/src/data/repository.ts'),{createVault}=await import('/src/data/vault.ts')
    const db=await createVault(pass),l=new Ledger(db)
    await l.command({id:'setup',label:'Everyday',day:'2026-12-01',type:'account',account:{id:'bench-bank',type:'account',name:'Everyday',kind:'bank',balance:0},opening:300_000_00})
    await l.command({id:'setup-card',label:'Rewards credit card',day:'2026-12-01',type:'account',account:{id:'bench-card',type:'account',name:'Rewards credit card',kind:'card',balance:0,limit:100_000_00},opening:0})
    const populated=performance.now()
    const stats=[]
    for(let i=0;i<360;i++){
      const day='2026-12-'+String(1+(i%28)).padStart(2,'0')
      const common={id:'small-'+i,label:i%9===0?'Deposit':'Synthetic everyday item',day}
      const t=performance.now()
      if(i%9===0)await l.command({...common,type:'income',account:'bench-bank',amount:25_067})
      else if(i%11===0)await l.command({...common,type:'card-payment',card:'bench-card',funding:[{account:'bench-bank',amount:53_11}]})
      else await l.command({...common,type:'purchase',funding:[{account:i%3===0?'bench-card':'bench-bank',amount:31+(i*9941%28_000)}],category:i%3===0?'groceries':'food',shares:[]})
      stats.push(performance.now()-t)
    }
    const elapsed=performance.now()-populated
    stats.sort((a,b)=>a-b)
    db.lock(false)
    return {postings:360,elapsed_ms:elapsed,p50_ms:stats[180],p95_ms:stats[342]}
  },phrase)
  console.log('MIXED COMMANDS',JSON.stringify(normal))
  await small.close()
  const large=await browser.newContext(),page=await large.newPage()
  await page.exposeFunction('benchMark',m=>console.log('BENCHMARK',m))
  await page.goto('http://127.0.0.1:4174/')
  const measures=await page.evaluate(async(pass)=>{
    const {Ledger}=await import('/src/data/repository.ts')
    const {createVault,restoreVault}=await import('/src/data/vault.ts')
    const {applyRollup}=await import('/src/domain/ledger.ts')
    const {addRollup,estimatedSchedule}=await import('/src/domain/math.ts')
    const {defaultCatalog}=await import('/src/domain/model.ts')
    const {queryEvents,monthReports}=await import('/src/data/queries.ts')
    const db=await createVault(pass),l=new Ledger(db)
    const cat=defaultCatalog(), rollups=new Map(), lastDay=new Date('2027-01-01Z').getTime()
    const categories=['food','groceries','transport','home','travel','shopping','other','health','tools','fees']
    let batch=[], count=0, bank=2_000_000_00,cc=0,seq=0
    const seedStart=performance.now()
    const flush=async()=>{if(batch.length){if(!(await db.compareAndWrite(await db.revision(),batch)))throw new Error('Unexpected concurrent fixture write');batch=[]}}
    for(let timestamp=new Date('2017-01-01Z').getTime();timestamp<lastDay;timestamp+=86_400_000){
      const day=new Date(timestamp).toISOString().slice(0,10), month=day.slice(0,7)
      if(!rollups.has(month))rollups.set(month,addRollup(month))
      for(let j=0;j<30;j++){
        const id='book-'+String(++seq).padStart(7,'0'),i=seq,amount=(i*15641%234_879)+11
        const kind=i%46===0?'income':i%101===0?'card-payment':'purchase'
        const account=i%4===0?'bench-card':'bench-bank'
        const legs=kind==='income'?[{account:'bench-bank',delta:amount},{account:'@income',delta:-amount}]:kind==='card-payment'?[{account:'bench-card',delta:amount},{account:'bench-bank',delta:-amount}]:[{account,delta:-amount},{account:'@spend',delta:amount}]
        for(const x of legs){if(x.account==='bench-bank')bank+=x.delta;else if(x.account==='bench-card')cc+=x.delta}
        const e={id,day,kind,label:i%97===0?'Recurring coffee order':'Synthetic item '+i,amount,own:amount,legs,category:kind==='purchase'?categories[i%categories.length]:undefined,project:i%233===0?'trip':undefined,
          income:kind==='income'?amount:0,spend:kind==='purchase'?amount:0,cashback:0,refund:0,cashIn:kind==='income'?amount:0,cashOut:kind!=='income'&&account==='bench-bank'?amount:0}
        batch.push({store:'entries',id,value:e,bucket:month,order:day.slice(-2)+':'+id},{store:'operations',id,value:{fingerprint:'synthetic-'+id}})
        applyRollup(rollups.get(month),e); count++
        if(batch.length>=1000)await flush()
      }
      if(day.endsWith('-14')&&seq%2===0){
        const index=rollups.size, id='bill-'+index
        batch.push({store:'documents',id,bucket:'statement',order:id,value:{id,type:'statement',name:'Manual test bill',card:'bench-card',start:month+'-01',close:day,due:month+'-28',total:1490_75+index*1000,minimum:499_00,paid:140_00,ledger:-1490_19,rounding:true}})
      }
    }
    await flush()
    cat.months=[...rollups.keys()]
    const doc=(value)=>({store:'documents',id:value.id,bucket:value.type,order:value.id,value})
    batch.push(doc(cat),doc({id:'bench-bank',type:'account',kind:'bank',name:'Bank',balance:bank}),doc({id:'bench-card',type:'account',kind:'card',name:'Card',balance:cc,limit:500_000_00}))
    for(const [month,roll] of rollups)batch.push({store:'months',id:month,value:roll})
    for(let i=0;i<24;i++){
      const id='plan-'+i, installments=estimatedSchedule(12,'2026-12-02',24_000_00,2_974_97,499_00)
      batch.push(doc({type:'plan',id,name:'Synthetic repayment plan '+i,debt:'bench-card',certainty:i%2?'estimated':'exact',noCost:false,subsidy:0,installments}))
    }
    for(let i=0;i<120;i++){
      const id='receipt-'+i, data=new Uint8Array(96*1024+(i%8)*16*1024);crypto.getRandomValues(data.subarray(0,65536))
      batch.push({store:'receipts',id,value:data})
      if(i%12===11)await flush()
    }
    await flush();const seedMs=performance.now()-seedStart
    await window.benchMark('seed '+count+' postings, 120 bills, 24 schedules and 120 receipts in '+Math.round(seedMs)+' ms')
    let t=performance.now()
    const first=await l.page('2026-12',50);const page1=performance.now()-t
    t=performance.now();await l.page('2026-12',50,first.next);const page2=performance.now()-t
    t=performance.now();const reports=await monthReports(l,{from:'2017-01-01',through:'2026-12-31'});const reportTime=performance.now()-t
    t=performance.now();const term=await queryEvents(l,{search:'recurring coffee',from:'2026-01-01',through:'2026-12-31'});const search=performance.now()-t
    t=performance.now();const backup=await db.backup();const backupTime=performance.now()-t
    await window.benchMark('backup ready: '+Math.round(backup.size/1024/1024)+' MiB')
    t=performance.now();const restored=await restoreVault(backup,pass,true);const restoreTime=performance.now()-t
    const restoredFirst=await new Ledger(restored).page('2026-12',50)
    const verified=JSON.stringify(first.items)===JSON.stringify(restoredFirst.items)
    restored.lock(false)
    return {count,bills:120,plans:24,receipts:120,seed_ms:seedMs,first_page_ms:page1,next_page_ms:page2,years_report_ms:reportTime,report_months:reports.length,one_year_search_first_50_ms:search,search_hits_on_page:term.items.length,backup_ms:backupTime,backup_bytes:backup.size,restore_ms:restoreTime,restored_first_page_matches:verified}
  },phrase)
  console.log('TEN YEAR BOOK',JSON.stringify(measures))
  await large.close()
}finally{await browser.close();await vite.close()}
