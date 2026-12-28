import {expect,test} from '@playwright/test'
import type {Page} from '@playwright/test'

async function openCards(page:Page){
  if(await page.locator('.sidebar').isVisible())await page.locator('.sidebar').getByRole('button',{name:'Credit cards',exact:true}).click()
  else{await page.getByRole('navigation',{name:'Quick navigation'}).getByRole('button',{name:'More'}).click();await page.getByRole('dialog').getByRole('button',{name:'Credit cards',exact:true}).click()}
}
test('recorded card bill and calendar month show independent actual amounts and dates',async({page})=>{
  test.setTimeout(150_000)
  await page.setViewportSize({width:390,height:844});await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click();await page.getByRole('heading',{name:'Money in focus.'}).waitFor()
  await expect(page.getByText('Subscription renewal',{exact:true}).first()).toBeVisible()
  await openCards(page)
  const bill=page.getByRole('article',{name:'Latest card bill'})
  await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible()
  const select=page.getByLabel('Statement or cycle')
  await select.selectOption('dec-hdfc')
  let movements=page.getByRole('list',{name:'Card statement movements'})
  await expect(movements.getByText('Hillside homestay',{exact:true})).toBeVisible()
  await expect(movements.getByText('Statement part payment',{exact:true})).toHaveCount(0)
  await select.selectOption('calendar')
  await page.getByLabel('Card calendar month').fill('2026-12')
  movements=page.getByRole('list',{name:'Card account movements'})
  await expect(movements.getByText('Hillside homestay',{exact:true})).toBeVisible()
  await expect(movements.getByText('Statement part payment',{exact:true})).toBeVisible()
  await expect(movements.getByText('Credit card cashback',{exact:true})).toBeVisible()
  await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible()
  await page.getByLabel('Card calendar month').fill('2026-11')
  await expect(page.getByText('No card movements in this calendar month',{exact:true})).toBeVisible()
  await page.getByLabel('Card calendar month').fill('2026-12')
  await expect(movements.getByText('Statement part payment',{exact:true})).toBeVisible()
  for(const viewport of [{width:360,height:800},{width:390,height:844},{width:412,height:915},{width:800,height:1280},{width:1280,height:800},{width:1440,height:900},{width:1920,height:1080}]){
    await page.setViewportSize(viewport)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
    await expect(page.getByLabel('Card calendar month')).toBeVisible()
    if(process.env.SPENDFOLIO_CAPTURE_FUNCTIONAL==='1'&&(viewport.width===390||viewport.width===1440)){
      await page.getByRole('heading',{name:'Card activity by cycle'}).evaluate(el=>el.scrollIntoView({block:'start'}));await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({path:'docs/screenshots/'+(viewport.width===390?'phone-card-calendar':'desktop-card-calendar')+'.jpg',type:'jpeg',quality:88,animations:'disabled'})
    }
  }
})
