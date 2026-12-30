import { nav, entryDescription } from './navigation'
import { expect,test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function sample(page:Page) {
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
}

async function noOverflow(page:Page) {
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
}

test('Today prioritises actual balances, due dates and reviewing an editable template on compact viewports',async({page})=>{
  await page.setViewportSize({width:360,height:800});await sample(page)
  for(const viewport of [{width:360,height:800},{width:390,height:844},{width:430,height:915},{width:800,height:1280},{width:1280,height:800},{width:1440,height:900},{width:1920,height:1080}]) {
    await page.setViewportSize(viewport);await noOverflow(page)
    const balance=page.getByRole('region',{name:'Live balance summary'})
    await expect(balance.getByText('Available after reserves')).toBeVisible()
    const quick=await page.getByRole('region',{name:'Quick log'}).boundingBox()
    const due=await page.getByRole('heading',{name:'Coming up'}).boundingBox()
    const latest=await page.getByRole('heading',{name:'Recently logged'}).boundingBox()
    const chart=await page.getByRole('heading',{name:'Cash flow'}).boundingBox()
    expect(quick!.y).toBeLessThan(chart!.y);expect(due!.y).toBeLessThan(chart!.y);expect(latest!.y).toBeLessThan(chart!.y)
    if(viewport.width<=430) {
      const card=await page.locator('.due-card').first().boundingBox(), newest=await page.locator('.ledger-panel .entry-row').first().boundingBox()
      expect(card!.y+card!.height).toBeLessThan(viewport.height-65)
      expect(newest!.y+newest!.height).toBeLessThan(viewport.height-65)
    }
  }
  await page.setViewportSize({width:390,height:844})
  await page.getByText('Balance breakdown',{exact:true}).click();await expect(page.getByText('Friends owe you',{exact:true})).toBeVisible();await expect(page.getByText('You owe friends',{exact:true})).toBeVisible()
  await page.getByText('Balance breakdown',{exact:true}).click()
  await page.getByRole('button',{name:/Filter coffee.*₹120/}).click()
  const d=page.getByRole('dialog',{name:'New entry'})
  await expect(d.getByLabel('Description')).toHaveValue('Filter coffee');await expect(d.getByLabel('Full amount (₹)')).toHaveValue('120.00')
  await expect(d.getByRole('button',{name:'Save ₹120.00',exact:true})).toBeVisible()
  await d.getByLabel('Full amount (₹)').fill('121.35');await expect(d.getByRole('button',{name:'Save ₹121.35',exact:true})).toBeVisible()
  await (await entryDescription(d)).fill('Unsaved template edit');await d.getByRole('button',{name:'Cancel'}).click()
  await page.getByRole('alertdialog',{name:'Discard this draft?'}).getByRole('button',{name:'Discard',exact:true}).click()
  await expect(d).toHaveCount(0)
  await expect(page.getByText('Unsaved template edit',{exact:true})).toHaveCount(0)
})

test('Fast entry validates split funding and exact purchase shares; collapsed inputs remain part of the form',async({page,context})=>{
  await page.setViewportSize({width:390,height:844});await sample(page);await page.getByRole('button',{name:'New entry',exact:true}).click()
  const d=page.getByRole('dialog',{name:'New entry'}), amount=d.getByLabel('Full amount (₹)')
  await expect(amount).toHaveAttribute('inputmode','decimal')
  const pos=await amount.boundingBox();const pen=await context.newCDPSession(page)
  await pen.send('Input.dispatchMouseEvent',{type:'mousePressed',x:pos!.x+20,y:pos!.y+12,button:'left',pointerType:'pen',clickCount:1,force:.6})
  await pen.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:pos!.x+20,y:pos!.y+12,button:'left',pointerType:'pen',clickCount:1})
  await expect(amount).toBeFocused();await amount.fill('1450.25');await (await entryDescription(d)).fill('Verified partitioned expense');await d.getByLabel('Category',{exact:true}).selectOption('food')
  await d.locator('select[name=fund-account]').selectOption('card');await d.getByRole('button',{name:'Split funding'}).click()
  await d.locator('select[name=fund-account]').nth(1).selectOption('cash')
  await d.getByLabel('Funding amount 1').fill('1000');await d.getByLabel('Funding amount 2').fill('400')
  await expect(d.getByText('₹50.25 remaining to allocate')).toBeVisible()
  const save=d.getByRole('button',{name:'Save ₹1,450.25',exact:true});await save.click();await expect(d.getByRole('alert')).toHaveText('Split funding amounts must add up to the full expense.')
  await d.getByLabel('Funding amount 2').fill('450.25');await expect(d.getByText('Fully allocated · ₹1,450.25')).toBeVisible()
  const disclosure=d.getByText('Share with friends or link a trip / project',{exact:true});await disclosure.click()
  await d.getByLabel('Trip or project').selectOption('coorg');await d.getByRole('button',{name:'Add a friend'}).click();await d.locator('select[name=share-person]').selectOption('mira')
  await d.getByLabel('Friend share 1').fill('450.10');await expect(d.getByText(/Your share ₹1,000.15 · Requested repayment ₹450.10/)).toBeVisible()
  await disclosure.click();await expect(d.getByLabel('Friend share 1')).not.toBeVisible();await save.click();await expect(d).toHaveCount(0)
  await nav(page,'Activity');await expect(page.locator('.entry-row').filter({hasText:'Verified partitioned expense'})).toContainText('₹1,000.15')
})

test('Bill remaining and installment posting are independent from real linked friend balances',async({page})=>{
  await page.setViewportSize({width:390,height:844});await sample(page);await nav(page,'Credit cards')
  const bill=page.getByRole('article',{name:'Latest card bill'});await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible();await expect(bill.getByText('30 Dec 2026',{exact:true})).toBeVisible()
  await expect(page.getByRole('region',{name:'Current card position'}).getByText('Unbilled linked EMI principal')).toBeVisible()
  await bill.getByRole('button',{name:'Record payment'}).click();const d=page.getByRole('dialog');await expect(d.getByText('A card payment moves money. It is not another expense.')).toBeVisible()
  await (await entryDescription(d)).fill('Additional synthetic card payment');await d.locator('select[name=fund-account]').selectOption('main');await d.getByLabel('Funding amount 1').fill('123.45')
  await d.getByRole('button',{name:'Save ₹123.45',exact:true}).click();await expect(d).toHaveCount(0);await expect(bill.getByText('₹13,866.90',{exact:true})).toBeVisible()
  for(const viewport of [{width:390,height:844},{width:800,height:1280},{width:1280,height:800},{width:1440,height:900}]) {
    await page.setViewportSize(viewport);await nav(page,'Plans & EMIs');await page.getByRole('button',{name:/Studio display/}).click()
    const people=page.getByRole('region',{name:'Linked purchase ownership'})
    const mira=people.getByRole('listitem').filter({hasText:'Mira'}),rohan=people.getByRole('listitem').filter({hasText:'Rohan'})
    await expect(mira).toContainText('Friend payment pending');await expect(mira).toContainText('₹6,000.00');await expect(rohan.getByText('Settled',{exact:true})).toBeVisible()
    const issuer=page.getByRole('table',{name:'Installment schedule'});await expect(issuer.getByText('Paid',{exact:true})).toBeVisible();await expect(issuer.getByText('Scheduled',{exact:true}).first()).toBeVisible();await noOverflow(page)
  }
})
