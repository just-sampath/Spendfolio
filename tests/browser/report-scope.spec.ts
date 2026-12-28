import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'
test('report account and income/spend/reimbursement controls, precise net, CSV and merchant selection',async({page})=>{
 test.setTimeout(150_000)
 await page.setViewportSize({width:390,height:844})
 await page.goto('./')
 await page.getByRole('button',{name:'Explore with sample data'}).click()
 await page.getByRole('navigation',{name:'Quick navigation'}).getByRole('button',{name:'More'}).click()
 await page.getByRole('dialog').getByRole('button',{name:'Reports',exact:true}).click()
 const scope=page.getByRole('group',{name:'Accounts (none selected = all)'})
 await scope.getByLabel('Axis Everyday',{exact:true}).check()
 await scope.getByLabel('Cash on hand',{exact:true}).check()
 await page.getByLabel('Merchant',{exact:true}).selectOption('Coorg cab & tolls')
 const exportButton=page.getByRole('button',{name:'Export totals CSV'})
 await expect(exportButton).toBeEnabled()
 const exported=page.waitForEvent('download')
 await exportButton.click()
 const file=await exported
 const content=await readFile((await file.path())!,'utf8')
 expect(content).toContain('Net income less personal spending INR')
 expect(content).toContain('2026-12,0.00,1000.00,0.00,0.00,-1000.00')
 await expect(page.getByText('Net income less personal spending',{exact:true}).first()).toBeVisible()
 if(process.env.SPENDFOLIO_CAPTURE_FUNCTIONAL==='1'){await page.getByRole('heading',{name:'Report scope'}).evaluate(el=>el.scrollIntoView({block:'start'}));await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:'docs/screenshots/report-account-filter.jpg',type:'jpeg',quality:88,animations:'disabled'})}
 for(const viewport of [{width:360,height:800},{width:412,height:915},{width:800,height:1280},{width:1280,height:800},{width:1440,height:900},{width:1920,height:1080}]){await page.setViewportSize(viewport);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);await expect(scope).toBeVisible()}
 await page.setViewportSize({width:390,height:844})
 await page.getByRole('navigation',{name:'Quick navigation'}).getByRole('button',{name:'Activity',exact:true}).click()
 await page.getByText('Merchant, tag, dates and report scope',{exact:true}).click()
 await page.getByLabel('Merchant',{exact:true}).selectOption('Coorg cab & tolls')
 await expect(page.locator('.entry-row')).toHaveCount(1)
 await expect(page.locator('.entry-row')).toContainText('Coorg cab & tolls')
})
