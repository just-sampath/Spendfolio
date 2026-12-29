import { expect, test } from '@playwright/test'
import { IDBFactory } from 'fake-indexeddb'
import 'fake-indexeddb/auto'
import { Ledger } from '../../src/data/repository'
import { createVault } from '../../src/data/vault'
import { estimateCardEmi } from '../../src/domain/card-emi'
import { nav } from './navigation'

// Node fixture databases are shared by spec files in the same Playwright worker.
function resetFixtureDatabase(){
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true,writable:true})
}
test.beforeEach(resetFixtureDatabase)
test.afterEach(resetFixtureDatabase)

test('activity keeps issuer, time and accounting dates readable in a narrow row',async({page},testInfo)=>{
  const phrase='fictional activity row date verification vault'
  const booking='2026-12-05',issuerDay='2026-12-22',accountingDay='2026-12-21'
  const principal=90_111
  const adapter=await createVault(phrase)
  const ledger=new Ledger(adapter)
  let archive:Buffer
  try{
    await ledger.command({type:'account',id:'open-date-card',day:booking,label:'Open fictional card',opening:0,
      account:{type:'account',id:'date-card',name:'Fictional date card',kind:'card',balance:0,limit:100_000_00,cycleDay:22}})
    await ledger.command({type:'card-closing-preference',id:'date-card-rule',day:booking,label:'Select closing-day rule',card:'date-card',nextBill:true})
    await ledger.command({type:'purchase',id:'date-purchase',day:booking,time:'17:56',label:'Fictional reading stand',category:'shopping',
      shares:[],funding:[{account:'date-card',amount:principal}]})
    const quote=estimateCardEmi({offer:'regular',checkout:principal,payInFull:principal,down:0,booked:principal,aprBps:0,
      booking,basis:'monthly',gstBps:1800,feeExGst:0,offset:0},3,issuerDay)
    await ledger.command({type:'plan',id:'date-plan-command',day:booking,label:'Set up fictional plan',plan:{
      type:'plan',id:'date-plan',name:'Fictional date plan',debt:'date-card',purchase:'date-purchase',certainty:'exact',
      noCost:false,subsidy:0,installments:quote.installments,cardTerms:quote.terms,
    }})
    await ledger.command({type:'emi-convert',id:'date-conversion',day:booking,label:'Fictional conversion',plan:'date-plan'})
    await ledger.command({type:'emi-bill',id:'date-billing',day:issuerDay,time:'23:58',label:'Fictional billed installment',
      plan:'date-plan',installment:quote.installments[0].id,
      actual:{day:issuerDay,principal:30_037,interest:1_025,interestGst:185,fee:0,feeGst:0,adjustment:0}})
    expect(await ledger.entry('date-billing')).toMatchObject({day:accountingDay,issuerDay,time:'23:58',amount:31_247})
    archive=Buffer.from(await (await adapter.backup()).arrayBuffer())
  }finally{adapter.lock(false)}
  await page.clock.setFixedTime(new Date('2026-12-29T12:00:00'))
  await page.setViewportSize({width:500,height:850})
  await page.goto('./')
  await page.getByRole('button',{name:'Restore a backup',exact:true}).click()
  await page.getByLabel('Encrypted backup',{exact:true}).setInputFiles({name:'fictional-dates.spendfolio',mimeType:'application/x-spendfolio',buffer:archive})
  await page.getByLabel('Backup passphrase',{exact:true}).fill(phrase)
  await page.getByRole('button',{name:'Restore securely',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await nav(page,'Activity')
  const installment=page.getByRole('button',{name:/Fictional billed installment/})
  const purchase=page.getByRole('button',{name:/Fictional reading stand/})
  await expect(installment.getByText('₹312.47',{exact:true})).toBeVisible()
  await expect(purchase.getByText('-₹901.11',{exact:true})).toBeVisible()
  for(const viewport of [{width:500,height:850},{width:390,height:844},{width:320,height:720},{width:800,height:1280},{width:1280,height:800},{width:1920,height:1080}]){
    await page.setViewportSize(viewport)
    await page.evaluate(()=>document.fonts.ready)
    const cell=installment.locator('.row-date')
    await expect(cell).toContainText('22 Dec')
    await expect(cell).toContainText('23:58')
    await expect(cell).toContainText('Counts on 21 Dec')
    if(process.env.SPENDFOLIO_CAPTURE_FUNCTIONAL==='1'&&(viewport.width===390||viewport.width===500)){
      await installment.scrollIntoViewIfNeeded()
      await page.screenshot({path:testInfo.outputPath('activity-row-dates-'+viewport.width+'.png'),animations:'disabled'})
    }
    const layout=await cell.evaluate(element=>{
      const bounds=element.getBoundingClientRect()
      const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT)
      const clipped:string[]=[]
      for(let node=walker.nextNode();node;node=walker.nextNode()){
        const text=node.textContent?.trim()
        if(!text)continue
        const range=document.createRange()
        range.selectNodeContents(node)
        if([...range.getClientRects()].some(rect=>rect.left<bounds.left-1||rect.right>bounds.right+1))clipped.push(text)
      }
      const lineTop=(selector:string)=>element.querySelector(selector)?.getBoundingClientRect().top
      return {clipped,date:lineTop('.row-day'),time:lineTop('.row-time'),accounting:lineTop('.entry-accounting-day')}
    })
    expect(layout.clipped,'text overflows the date column at '+viewport.width+'px').toEqual([])
    expect(layout.time).toBeGreaterThan(layout.date!)
    expect(layout.accounting).toBeGreaterThan(layout.time!)
    await expect(purchase.locator('.row-date')).toContainText('17:56')
    await expect(purchase.locator('.entry-accounting-day')).toHaveCount(0)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  }
  await installment.focus()
  await page.keyboard.press('Enter')
  const details=page.getByRole('dialog',{name:'Fictional billed installment'})
  await expect(details.getByText('₹312.47',{exact:true}).first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(installment).toBeFocused()
})
