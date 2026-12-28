import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
const service=await preview({preview:{host:'127.0.0.1',port:4168,strictPort:true}})
const browser=await chromium.launch({args:['--disable-dev-shm-usage'],...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{})})
const baseURL='http://127.0.0.1:4168'
const dir='docs/screenshots'
await mkdir(dir,{recursive:true})
async function navigation(page,name){
  if(await page.locator('.sidebar').isVisible()) await page.locator('.sidebar').getByRole('button',{name,exact:true}).click()
  else {
    await page.getByRole('navigation',{name:'Quick navigation'}).getByRole('button',{name:'More'}).click()
    await page.getByRole('dialog').getByRole('button',{name,exact:true}).click()
  }
}
const shots=[
  {key:'desktop-overview',width:1920,height:1080},
  {key:'laptop-cards',width:1440,height:900,nav:'Credit cards',ready:'Issuer rounding'},
  {key:'tablet-landscape-emi',width:1280,height:800,nav:'Plans & EMIs',action:async p=>{await p.getByRole('button',{name:/Studio display/}).click()},ready:'Exact · entered manually'},
  {key:'tablet-portrait-trip',width:800,height:1280,nav:'Trips & projects',action:async p=>{await p.getByRole('button',{name:'A week in Coorg',exact:true}).click()},ready:'Hillside homestay'},
  {key:'phone-overview',width:412,height:915},
  {key:'phone-entry',width:390,height:844,action:async p=>{
    await p.getByRole('button',{name:'New entry',exact:true}).click()
    const d=p.getByRole('dialog',{name:'New entry'})
    await d.getByLabel('Full amount (₹)').fill('1450')
    await d.getByLabel('Description').fill('Coorg cafe & breakfast')
    await d.getByLabel('Category',{exact:true}).selectOption('food')
    await d.locator('select[name=fund-account]').selectOption('card')
    await d.getByRole('button',{name:'Save ₹1,450',exact:true}).waitFor()
  }},
  {key:'desktop-entry',width:1440,height:900,action:async p=>{
    await p.getByRole('button',{name:'New entry',exact:true}).click()
    const d=p.getByRole('dialog',{name:'New entry'})
    await d.getByLabel('Full amount (₹)').fill('1540.50')
    await d.getByLabel('Description').fill('Coorg cafe & breakfast')
    await d.getByLabel('Category',{exact:true}).selectOption('food')
    await d.locator('select[name=fund-account]').selectOption('card')
    await d.getByText('Share with friends or link a trip / project',{exact:true}).click()
    await d.getByLabel('Trip or project').selectOption('coorg')
    await d.getByRole('button',{name:'Add a friend'}).click()
    await d.locator('select[name=share-person]').selectOption('mira')
    await d.getByLabel('Friend share 1').fill('525.25')
    await d.getByRole('button',{name:'Save ₹1,540.50',exact:true}).waitFor()
  }},
  {key:'phone-cards',width:390,height:844,nav:'Credit cards',ready:'Issuer rounding'},
  {key:'desktop-shared-emi',width:1440,height:900,nav:'Plans & EMIs',action:async p=>{await p.getByRole('button',{name:/Studio display/}).click();await p.getByRole('region',{name:'Linked purchase ownership'}).scrollIntoViewIfNeeded()},ready:'Friend payment pending',keepScroll:true},
  {key:'phone-shared-emi',width:390,height:844,nav:'Plans & EMIs',action:async p=>{await p.getByRole('button',{name:/Studio display/}).click();const participants=p.getByRole('region',{name:'Linked purchase ownership'});await participants.waitFor();await participants.evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-180))},ready:'Friend payment pending',keepScroll:true},
  {key:'compact-phone-activity',width:360,height:800,nav:'Activity',ready:'ATM cash withdrawal'},
  {key:'laptop-reports',width:1440,height:900,nav:'Reports',ready:'6 months with activity'},
  {key:'phone-shared-claims',width:390,height:844,nav:'Shared money',action:async p=>{await p.getByRole('button',{name:/Asha.*to receive/}).click()},ready:'Borrowed from Asha'},
  {key:'desktop-reconciliation',width:1440,height:900,nav:'Accounts',action:async p=>{
    await p.locator('.record-list li').filter({has:p.getByText('Cash on hand',{exact:true})}).getByRole('button',{name:'Reconcile',exact:true}).click()
    const d=p.getByRole('dialog',{name:'Reconcile account'});await d.getByLabel('Confirmed balance (₹)').fill('1788.15');await d.getByLabel('Why or source of reconciliation').fill('Counted cash on hand — synthetic example')
  }},
  {key:'laptop-report-drilldown',width:1440,height:900,nav:'Reports',action:async p=>{await p.getByRole('button',{name:/View journal for Food/}).click();await p.locator('.matched-summary').waitFor();await p.locator('.entry-row').first().waitFor()}},
  {key:'phone-emi-timeline',width:390,height:844,nav:'Plans & EMIs',action:async p=>{await p.getByRole('button',{name:/Studio display/}).click();await p.getByRole('table',{name:'Installment schedule'}).scrollIntoViewIfNeeded()},ready:'Exact · entered manually',keepScroll:true},
  {key:'tablet-holdings',width:800,height:1280,nav:'Holdings',ready:'Annual life premium'},

]
try{
  const targets=(process.env.SPENDFOLIO_SHOTS??'').split(',').filter(Boolean)
  for(const shot of shots.filter(s=>!targets.length||targets.includes(s.key))){
    const ctx=await browser.newContext({viewport:{width:shot.width,height:shot.height},deviceScaleFactor:1,reducedMotion:'reduce',locale:'en-IN'})
    const page=await ctx.newPage()
    await page.goto(baseURL)
    await page.getByRole('button',{name:'Explore with sample data'}).click()
    await page.getByRole('heading',{name:'Money in focus.'}).waitFor()
    if(shot.nav) await navigation(page,shot.nav)
    if(shot.action) await shot.action(page)
    if(shot.ready) await page.getByText(shot.ready,{exact:true}).first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    if(!shot.keepScroll)await page.locator('body').evaluate(()=>window.scrollTo(0,0))
    await page.screenshot({path:dir+'/'+shot.key+'.jpg',type:'jpeg',quality:83,animations:'disabled'})
    console.log(shot.key,shot.width,shot.height)
    await ctx.close()
  }
}finally{await browser.close();await new Promise(resolve=>service.httpServer.close(resolve))}
