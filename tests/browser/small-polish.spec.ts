import { expect, test } from '@playwright/test'
import { nav } from './navigation'

test.use({hasTouch:true})

test('narrow figures remain readable and archived accounts only appear when present',async({page},testInfo)=>{
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await page.setViewportSize({width:500,height:740})
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await nav(page,'Accounts')
  const band=page.locator('.number-band')
  const amounts=band.locator('.money')
  await expect(amounts).toHaveText(['₹3,34,168.92','₹7,48,440.00','-₹1,37,069.01','₹14,140.00'])
  await expect(page.getByRole('heading',{name:'Archived accounts'})).toHaveCount(0)
  await page.evaluate(()=>document.fonts.ready)
  for(const width of [390,475,476,500,699,700,800,1280,1920]){
    await page.setViewportSize({width,height:740})
    const layout=await band.evaluate(element=>({
      columns:getComputedStyle(element).gridTemplateColumns.split(' ').length,
      lines:[...element.querySelectorAll('.money')].map(amount=>{
        const range=document.createRange()
        range.selectNodeContents(amount)
        return new Set([...range.getClientRects()].map(rect=>Math.round(rect.top))).size
      }),
      pageFits:document.documentElement.scrollWidth<=innerWidth,
    }))
    expect(layout, width+'px').toEqual({columns:width<=699?2:4,lines:[1,1,1,1],pageFits:true})
    if(width===500)await page.screenshot({path:testInfo.outputPath('accounts-500.png')})
    if(width===800)await page.screenshot({path:testInfo.outputPath('accounts-800.png')})
  }
  await page.setViewportSize({width:500,height:740})
  await nav(page,'Trips & projects')
  const summary=page.locator('.summary-rail')
  await expect(summary.locator('.money')).toHaveCount(4)
  expect(await summary.evaluate(element=>getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(2)
  await nav(page,'Accounts')
  await page.getByRole('button',{name:'New account'}).click()
  const account=page.getByRole('dialog',{name:'Account'})
  await account.getByLabel('Name',{exact:true}).fill('Sample empty wallet')
  await account.getByLabel('Account type').selectOption('wallet')
  await account.getByLabel('Opening balance (₹)').fill('0')
  await account.getByRole('button',{name:'Save',exact:true}).click()
  await expect(account).toHaveCount(0)
  await page.getByRole('button',{name:'Edit Sample empty wallet'}).click()
  const edit=page.getByRole('dialog',{name:'Edit account'})
  await edit.getByLabel(/Archive account/).check()
  await edit.getByRole('button',{name:'Save',exact:true}).click()
  await expect(edit).toHaveCount(0)
  const archive=page.locator('.collection .panel').filter({has:page.getByRole('heading',{name:'Archived accounts'})})
  await expect(archive.getByText('Sample empty wallet',{exact:true})).toBeVisible()
  await expect(archive.getByText('₹0.00',{exact:true})).toBeVisible()
  await expect(amounts).toHaveText(['₹3,34,168.92','₹7,48,440.00','-₹1,37,069.01','₹14,140.00'])
})

test('Activity disclosure shows a decorative indicator and opens with touch and keyboard',async({page},testInfo)=>{
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await page.setViewportSize({width:500,height:740})
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await nav(page,'Activity')
  const summary=page.locator('.filter-options>summary')
  await expect(summary).toHaveAccessibleName('Merchant, tag, dates and report scope')
  const chevron=summary.locator('svg')
  await expect(chevron).toBeVisible()
  await expect(chevron).toHaveAttribute('aria-hidden','true')
  await expect(chevron).toHaveCSS('transform','none')
  await expect(page.getByLabel('Exact tag')).toBeHidden()
  await page.screenshot({path:testInfo.outputPath('activity-filters-closed-500.png')})
  await summary.tap()
  await expect(page.getByLabel('Exact tag')).toBeVisible()
  await expect(chevron).toHaveCSS('transform','matrix(-1, 0, 0, -1, 0, 0)')
  await page.screenshot({path:testInfo.outputPath('activity-filters-open-500.png')})
  await summary.focus()
  await summary.press('Enter')
  await expect(page.getByLabel('Exact tag')).toBeHidden()
  await expect(summary).toBeFocused()
})

for(const saved of ['light','dark'] as const){
  test('saved '+saved+' appearance is applied before the first paint, including after offline install',async({page,context,baseURL})=>{
    await page.emulateMedia({colorScheme:saved==='light'?'dark':'light'})
    await page.addInitScript(mode=>localStorage.setItem('spendfolio-ui-appearance',mode),saved)
    let releaseModule!:()=>void
    const moduleGate=new Promise<void>(resolve=>{releaseModule=resolve})
    let requestedMain=false
    await page.route('**/assets/index-*.js',async route=>{
      requestedMain=true
      await moduleGate
      await route.continue()
    })
    const external:string[]=[]
    const origin=new URL(baseURL!).origin
    page.on('request',request=>{const url=new URL(request.url());if(url.protocol.startsWith('http')&&url.origin!==origin)external.push(url.href)})
    const color=saved==='dark'?'#11181c':'#e7ebea'
    try{
      await page.goto('./',{waitUntil:'commit'})
      await expect.poll(()=>requestedMain).toBe(true)
      await page.waitForFunction(()=>performance.getEntriesByName('first-paint').length>0)
      await expect(page.locator('html')).toHaveAttribute('data-theme',saved)
      await expect(page.locator('html')).toHaveCSS('color-scheme',saved)
      await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content',color)
      await expect(page.locator('#root').getByRole('heading',{name:'Opening Spendfolio…',exact:true})).toBeVisible()
      await expect(page.getByRole('heading',{name:'Create your private book',exact:true})).toHaveCount(0)
    }finally{releaseModule()}
    await expect(page.getByRole('heading',{name:'Create your private book'})).toBeVisible()
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
    await expect.poll(()=>page.evaluate(async()=>Boolean(await caches.match(new URL('./appearance-init.js',location.href))))).toBe(true)
    await context.setOffline(true)
    try{
      await page.reload()
      await expect(page.getByRole('heading',{name:'Create your private book'})).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme',saved)
      await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content',color)
    }finally{await context.setOffline(false)}
    expect(external).toEqual([])
  })
}
