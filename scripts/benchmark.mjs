import { createServer } from 'vite'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeBenchmarkFixture } from './benchmark-fixture.mjs'
import { chromium } from 'playwright'
const browser=await chromium.launch({args:['--disable-dev-shm-usage'],...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{})})
let fixturePath
const port=Number(process.env.SPENDFOLIO_BENCH_PORT??4175)
const origin='http://127.0.0.1:'+port
const vite=await createServer({server:{host:'127.0.0.1',port,strictPort:true,hmr:false},plugins:[{
 name:'synthetic-fixture-loopback',
 configureServer(server){server.middlewares.use('/__bench-fixture',(_request,response)=>{
   if(!fixturePath){response.statusCode=404;response.end();return}
   response.setHeader('Content-Type','application/x-spendfolio')
   const file=createReadStream(fixturePath)
   response.once('close',()=>file.destroy())
   file.on('error',()=>response.destroy())
   file.pipe(response)
 })}
}]})
await vite.listen()
const phrase='reproducible synthetic benchmark only'
try{
  const small=await browser.newContext(),p=await small.newPage()
  await p.goto(origin+'/')
  const normal=await p.evaluate(async(pass)=>{
    const {Ledger}=await import('/src/data/repository.ts'),{createVault}=await import('/src/data/vault.ts')
    const db=await createVault(pass),l=new Ledger(db)
    await l.command({id:'setup',label:'Everyday',day:'2023-12-01',type:'account',account:{id:'bench-bank',type:'account',name:'Everyday',kind:'bank',balance:0},opening:300_000_00})
    await l.command({id:'setup-card',label:'Rewards credit card',day:'2023-12-01',type:'account',account:{id:'bench-card',type:'account',name:'Rewards credit card',kind:'card',balance:0,limit:100_000_00},opening:0})
    const populated=performance.now()
    const stats=[]
    for(let i=0;i<360;i++){
      const day='2023-12-'+String(1+(i%28)).padStart(2,'0')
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
  const temp=await mkdtemp(join(tmpdir(),'spendfolio-bench-'))
  const file=join(temp,'synthetic.spendfolio')
  try {
    const counts=makeBenchmarkFixture(file,phrase,Number(process.env.SPENDFOLIO_BENCH_YEARS??10))
    console.log('SEALED FIXTURE',JSON.stringify({...counts,bytes:(await stat(file)).size}))
    await page.exposeFunction('benchMark',m=>console.log('BENCHMARK',m))
    fixturePath=file
    await page.goto(origin+'/')
    await page.evaluate(async()=>{
      const response=await fetch('/__bench-fixture')
      const handle=await (await navigator.storage.getDirectory()).getFileHandle('synthetic.spendfolio',{create:true})
      await response.body.pipeTo(await handle.createWritable())
    })
    console.log('FIXTURE READY IN CHROMIUM')
    const measures=await page.evaluate(async({pass,years})=>{
      const {Ledger}=await import('/src/data/repository.ts')
      const {restoreVault}=await import('/src/data/vault.ts')
      const {queryEvents,monthReports}=await import('/src/data/queries.ts')
      const file=await (await (await navigator.storage.getDirectory()).getFileHandle('synthetic.spendfolio')).getFile()
      let last=0,t=performance.now()
      const db=await restoreVault(file,pass,false,n=>{
        if(n-last>=32_000){last=n;void window.benchMark('authenticated and staged '+n+' records')}
      },{onPhase:phase=>window.benchMark(phase)})
      const restoreMs=performance.now()-t, l=new Ledger(db);await window.benchMark('restore committed')
      await (await navigator.storage.getDirectory()).removeEntry('synthetic.spendfolio')
      t=performance.now()
      const first=await l.page('2023-12',50);const page1=performance.now()-t
      t=performance.now();await l.page('2023-12',50,first.next);const page2=performance.now()-t
      t=performance.now();const reports=await monthReports(l,{from:(2024-years)+'-01-01',through:'2023-12-31'});const reportTime=performance.now()-t
      t=performance.now();const term=await queryEvents(l,{search:'recurring coffee',from:'2023-01-01',through:'2023-12-31'});const search=performance.now()-t
      t=performance.now();const indexed=await queryEvents(l,{account:'bank',category:'food',from:'2023-01-01',through:'2023-12-31'});const indexedTime=performance.now()-t
      t=performance.now();const backup=await db.backup();const backupTime=performance.now()-t
      const revision=await db.revision(),existing=await db.get('operations','bench-0000054')
      await l.command(existing.command)
      const retryVerified=await db.revision()===revision
      const before=(await l.accounts()).map(a=>[a.id,a.balance]).sort()
      t=performance.now()
      const restored=await restoreVault(backup,pass,true,undefined,{onPhase:p=>window.benchMark('current export roundtrip '+p)})
      const roundtripMs=performance.now()-t,nextLedger=new Ledger(restored)
      const after=(await nextLedger.accounts()).map(a=>[a.id,a.balance]).sort()
      const verified=first.items.length===50&&reports.length===years*12&&term.items.length>=50&&Boolean(await nextLedger.receipt('receipt-1'))&&retryVerified&&JSON.stringify(before)===JSON.stringify(after)
      restored.lock(false);db.lock(false)
      return {first_page_ms:page1,next_page_ms:page2,years_report_ms:reportTime,report_months:reports.length,one_year_search_first_50_ms:search,search_hits_on_page:term.items.length,selective_account_category_first_50_ms:indexedTime,selective_hits_on_page:indexed.items.length,backup_ms:backupTime,backup_bytes:backup.size,restore_ms:restoreMs,current_export_roundtrip_restore_ms:roundtripMs,stable_retry_verified:retryVerified,restored_data_verified:verified}
    },{pass:phrase,years:counts.years})
    console.log('LARGE ENCRYPTED BOOK',JSON.stringify({...counts,...measures}));if(!measures.restored_data_verified)throw new Error('Restored data failed scale verification.')
  }finally{await large.close();await rm(temp,{recursive:true,force:true})}
}finally{await browser.close();await vite.close()}
