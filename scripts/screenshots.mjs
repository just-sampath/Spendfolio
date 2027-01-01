import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'

const port=Number(process.env.SPENDFOLIO_SHOT_PORT??4168)
const service=await preview({preview:{host:'127.0.0.1',port,strictPort:true}})
const browser=await chromium.launch({args:['--disable-dev-shm-usage'],...(process.env.SPENDFOLIO_CHROMIUM?{executablePath:process.env.SPENDFOLIO_CHROMIUM}:{})})
const baseURL='http://127.0.0.1:'+port
const dir=process.env.SPENDFOLIO_SHOT_DIR??'docs/screenshots'
await mkdir(dir,{recursive:true})
async function navigation(page,name) {
  const choices=page.locator('.desk-nav, .mobile-nav, .mobile-tools').getByRole('button',{name,exact:true}).filter({visible:true})
  if(await choices.count())await choices.first().click()
  else {
    await page.locator('.desk-nav, .mobile-tools').getByRole('button',{name:'More sections',exact:true}).filter({visible:true}).click()
    await page.getByRole('dialog',{name:'All tools'}).getByRole('button',{name,exact:true}).click()
  }
}
async function expense(page,keypad=false) {
  await page.getByRole('button',{name:'New entry',exact:true}).click()
  const d=page.getByRole('dialog',{name:'New entry'})
  await d.getByLabel('Full amount (₹)').fill('1450.50')
  await d.getByLabel('Note (optional)').fill('Coorg cafe & breakfast')
  await d.getByLabel('Category',{exact:true}).selectOption('food')
  await d.locator('select[name=fund-account]').selectOption('card')
  await d.getByRole('button',{name:'Save ₹1,450.50',exact:true}).waitFor()
  if(keypad)await d.getByRole('button',{name:'Show keypad',exact:true}).click()
  await d.locator('.entry-tape').evaluate(el=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();el.scrollTop=0})
}
const shots=[
  {key:'final-phone-today',width:360,height:800},
  {key:'final-phone-entry',width:390,height:844,action:p=>expense(p,true)},
  {key:'final-phone-entry-details',width:390,height:844,action:expense},
  {key:'final-phone-card-dark',width:430,height:930,theme:'dark',nav:'Credit cards',ready:'Statement left to pay'},
  {key:'final-tablet-portrait-accounts',width:800,height:1280,nav:'Accounts',ready:'Bank, cash and wallets'},
  {key:'final-tablet-landscape-emi',width:1280,height:800,nav:'Plans & EMIs',action:async p=>{
    await p.getByRole('button',{name:/Studio display/}).click()
    await p.getByRole('region',{name:'Linked purchase ownership'}).waitFor()
  }},
  {key:'final-laptop-insights',width:1366,height:768,nav:'Insights',action:async p=>{
    await p.getByRole('button',{name:'Cash flow',exact:true}).click()
    await p.getByText('Net liquid cash flow',{exact:true}).waitFor()
  }},
  {key:'final-desktop-today',width:1920,height:1080},
  {key:'final-desktop-entry-dark',width:1920,height:1080,theme:'dark',action:expense},
]
try{
  const targets=(process.env.SPENDFOLIO_SHOTS??'').split(',').filter(Boolean)
  for(const shot of shots.filter(s=>!targets.length||targets.includes(s.key))){
    const ctx=await browser.newContext({viewport:{width:shot.width,height:shot.height},deviceScaleFactor:1,hasTouch:shot.width<=1280,isMobile:shot.width<=430,colorScheme:shot.theme??'light',reducedMotion:'reduce',locale:'en-IN'})
    try{
      const page=await ctx.newPage()
      await page.goto(baseURL)
      await page.getByRole('button',{name:'Explore with sample data'}).click()
      await page.getByRole('heading',{name:'Today',exact:true}).waitFor()
      if(shot.nav) await navigation(page,shot.nav)
      if(shot.action) await shot.action(page)
      if(shot.ready) await page.getByText(shot.ready,{exact:true}).first().waitFor()
      await page.evaluate(()=>document.fonts.ready)
      await page.evaluate(()=>window.scrollTo(0,0))
      await page.screenshot({path:dir+'/'+shot.key+'.jpg',type:'jpeg',quality:78,animations:'disabled'})
      console.log(shot.key,shot.width,shot.height,shot.theme??'light')
    }finally{await ctx.close()}
  }
}finally{await browser.close();await new Promise(resolve=>service.httpServer.close(resolve))}
