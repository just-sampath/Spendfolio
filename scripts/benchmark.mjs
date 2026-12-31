import { createServer } from 'vite'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeBenchmarkFixture } from './benchmark-fixture.mjs'
import { chromium } from 'playwright'
const browser=await chromium.launch({args:['--disable-dev-shm-usage'],...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{})})
const port=Number(process.env.SPENDFOLIO_BENCH_PORT??4175)
const origin='http://127.0.0.1:'+port
const vite=await createServer({server:{host:'127.0.0.1',port,strictPort:true,hmr:false}})
await vite.listen()
const phrase='reproducible synthetic benchmark only'
try{
  const small=await browser.newContext(),p=await small.newPage()
  await p.goto(origin+'/')
  const normal=await p.evaluate(async(pass)=>{
    const {Ledger}=await import('/src/data/core/repository.ts'),{createVault}=await import('/src/data/core/vault.ts')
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
    const bytes=(await stat(file)).size
    console.log('SEALED FIXTURE',JSON.stringify({...counts,bytes}))
    await page.exposeFunction('benchMark',m=>console.log('BENCHMARK',m))
    await page.goto(origin+'/')
    // Use the real restore picker and a disk-backed File. Keep its source
    // unchanged until Chromium closes; no OPFS copy or in-page deletion.
    await page.getByRole('button',{name:'Restore a backup',exact:true}).click()
    const source=page.getByLabel('Encrypted backup',{exact:true})
    await source.setInputFiles(file)
    console.log('DISK-BACKED FIXTURE SELECTED IN CHROMIUM')
    const measures=await source.evaluate(async(input,{pass,years,bytes})=>{
      const {Ledger}=await import('/src/data/core/repository.ts')
      const {restoreVault}=await import('/src/data/core/vault.ts')
      const {queryEvents,monthReports}=await import('/src/data/core/queries.ts')
      const file=input.files?.item(0)
      if(!file||file.size!==bytes)throw new Error('Chromium did not select the complete synthetic archive.')
      let last=0,t=performance.now()
      const db=await restoreVault(file,pass,false,n=>{
        if(n-last>=32_000){last=n;void window.benchMark('authenticated and staged '+n+' records')}
      },{onPhase:phase=>window.benchMark(phase)})
      const restoreMs=performance.now()-t, l=new Ledger(db);await window.benchMark('restore committed; checking restored reads')
      t=performance.now()
      const first=await l.page('2023-12',50);const page1=performance.now()-t
      t=performance.now();const second=await l.page('2023-12',50,first.next);const page2=performance.now()-t
      t=performance.now();const reports=await monthReports(l,{from:(2024-years)+'-01-01',through:'2023-12-31'});const reportTime=performance.now()-t
      t=performance.now();const term=await queryEvents(l,{search:'recurring coffee',from:'2023-01-01',through:'2023-12-31'});const search=performance.now()-t
      t=performance.now();const indexed=await queryEvents(l,{account:'bank',category:'food',from:'2023-01-01',through:'2023-12-31'});const indexedTime=performance.now()-t
      await window.benchMark('restored reads complete; exporting')
      t=performance.now();const backup=await db.backup();const backupTime=performance.now()-t
      await window.benchMark('export prepared; verifying retry and starting round trip')
      const revision=await db.revision(),existing=await db.get('operations','bench-0000054')
      if(!existing?.command)throw new Error('The synthetic retry record did not survive restore.')
      await l.command(existing.command)
      const retryVerified=await db.revision()===revision
      const before=(await l.accounts()).map(a=>[a.id,a.balance]).sort()
      t=performance.now()
      const restored=await restoreVault(backup,pass,true,undefined,{onPhase:p=>window.benchMark('current export roundtrip '+p)})
      const roundtripMs=performance.now()-t,nextLedger=new Ledger(restored)
      const after=(await nextLedger.accounts()).map(a=>[a.id,a.balance]).sort()
      const distinctPages=first.items.length===50&&second.items.length===50&&new Set([...first.items,...second.items].map(e=>e.id)).size===100
      const selectiveHits=indexed.items.length===50&&indexed.items.every(e=>e.category==='food'&&e.legs.some(leg=>leg.account==='bank'))
      const verified=distinctPages&&reports.length===years*12&&term.items.length===50&&selectiveHits&&Boolean(await nextLedger.receipt('receipt-1'))&&retryVerified&&await restored.revision()===revision&&JSON.stringify(before)===JSON.stringify(after)
      restored.lock(false);db.lock(false)
      return {first_page_ms:page1,next_page_ms:page2,pagination_verified:distinctPages,years_report_ms:reportTime,report_months:reports.length,one_year_search_first_50_ms:search,search_hits_on_page:term.items.length,selective_account_category_first_50_ms:indexedTime,selective_hits_on_page:indexed.items.length,backup_ms:backupTime,backup_bytes:backup.size,restore_ms:restoreMs,current_export_roundtrip_restore_ms:roundtripMs,stable_retry_verified:retryVerified,restored_data_verified:verified}
    },{pass:phrase,years:counts.years,bytes})
    console.log('LARGE ENCRYPTED BOOK',JSON.stringify({...counts,...measures}));if(!measures.restored_data_verified)throw new Error('Restored data failed scale verification.')
  }finally{await large.close();await rm(temp,{recursive:true,force:true})}
}finally{await browser.close();await vite.close()}
