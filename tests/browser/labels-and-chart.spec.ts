import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { nav, entryDescription } from './navigation'

async function sample(page:Page) {
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

const chartName='Monthly cash in and cash out'
const tableName='Monthly cash flow values'
const viewports=[
  {width:320,height:690},{width:390,height:844},{width:430,height:915},
  {width:800,height:1280},{width:1280,height:800},{width:1440,height:900},{width:1920,height:1080},
]

test.describe('Monthly chart values',()=>{
  test.use({hasTouch:true})

  test('a phone tap reveals exact accessible Today cash flow across viewports',async({page},testInfo)=>{
    await page.setViewportSize(viewports[1])
    await sample(page)
    const chart=page.getByRole('img',{name:chartName,exact:true})
    const disclosure=page.getByText('See chart values',{exact:true})
    const table=page.getByRole('table',{name:tableName,exact:true})
    await expect(chart).toBeVisible()
    await expect(table).toBeHidden()
    await expect(disclosure).toBeVisible()
    expect((await disclosure.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await disclosure.tap()
    await expect(table.getByRole('columnheader')).toHaveText(['Month','Cash in','Cash out'])
    await expect(table.getByRole('row').filter({has:page.getByRole('rowheader',{name:'July 2026',exact:true})}).getByRole('cell')).toHaveText(['₹89,500.00','₹64,696.00'])
    await expect(table.getByRole('row').filter({has:page.getByRole('rowheader',{name:'December 2026',exact:true})}).getByRole('cell')).toHaveText(['₹1,22,350.00','₹70,941.08'])
    for(const viewport of viewports){
      await page.setViewportSize(viewport)
      await expect(table).toBeVisible()
      expect(await table.evaluate(element=>element.scrollWidth<=element.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    }
    if(process.env.SPENDFOLIO_CAPTURE_FUNCTIONAL==='1'){
      await page.setViewportSize(viewports[1])
      await page.evaluate(()=>document.fonts.ready)
      await page.locator('.today-trends .chart-panel').screenshot({path:testInfo.outputPath('today-cash-flow-phone.png'),animations:'disabled'})
    }
  })

  test('Insights exposes keyboard chart values only for the current report range',async({page},testInfo)=>{
    await page.setViewportSize(viewports[5])
    await sample(page)
    await nav(page,'Reports')
    const view=page.getByRole('group',{name:'Insight view',exact:true})
    await expect(view.getByRole('button',{name:'Report builder',exact:true})).toHaveAttribute('aria-pressed','true')
    await page.getByLabel('From',{exact:true}).fill('2026-12-01')
    await page.getByLabel('Merchant',{exact:true}).selectOption('Coorg cab & tolls')
    await expect(page.getByText('1 month covered',{exact:true})).toBeVisible()
    const disclosure=page.getByText('See chart values',{exact:true})
    const table=page.getByRole('table',{name:tableName,exact:true})
    await disclosure.focus()
    await page.keyboard.press('Enter')
    await expect(disclosure).toBeFocused()
    await expect(table.getByRole('rowheader')).toHaveText(['December 2026'])
    await expect(table.getByRole('cell')).toHaveText(['₹0.00','₹3,940.00'])
    await page.keyboard.press('Space')
    await expect(table).toBeHidden()
    await view.getByRole('button',{name:'Cash flow',exact:true}).click()
    const cashOut=page.locator('.ledger-sum').getByText('₹3,940.00',{exact:true})
    await expect(cashOut.first()).toBeVisible()
    await disclosure.focus()
    await page.keyboard.press('Enter')
    await expect(table.getByRole('cell')).toHaveText(['₹0.00','₹3,940.00'])
    if(process.env.SPENDFOLIO_CAPTURE_FUNCTIONAL==='1'){
      await page.evaluate(()=>document.fonts.ready)
      await page.locator('.insights-results .chart-panel').screenshot({path:testInfo.outputPath('insights-cash-flow-desktop.png'),animations:'disabled'})
    }
  })
})

test('named control groups and numbered selectors work in a split shared purchase',async({page})=>{
  await page.setViewportSize(viewports[5])
  await sample(page)
  await nav(page,'Credit cards')
  await expect(page.getByRole('group',{name:'Choose card',exact:true}).getByRole('button',{name:'HDFC Millennia',exact:true})).toBeVisible()
  await expect(page.getByRole('group',{name:'Card activity period',exact:true}).getByRole('button',{name:'By bill',exact:true})).toBeVisible()
  await nav(page,'Trips & projects')
  await expect(page.getByRole('group',{name:'Select project',exact:true}).getByRole('button',{name:'A week in Coorg',exact:true})).toBeVisible()
  await nav(page,'Settings')
  await expect(page.getByRole('group',{name:'Appearance mode',exact:true}).getByRole('button',{name:'Dark',exact:true})).toBeVisible()
  await nav(page,'Overview')
  await page.setViewportSize(viewports[1])
  await page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first().click()
  const entry=page.getByRole('dialog',{name:'New entry',exact:true})
  await expect(entry.getByRole('group',{name:'Common entry types',exact:true}).getByRole('button',{name:'Expense',exact:true})).toBeVisible()
  await (await entryDescription(entry)).fill('Numbered sample funding and shares')
  await entry.getByLabel('Full amount (₹)',{exact:true}).fill('150.26')
  await entry.getByLabel('Category',{exact:true}).selectOption('food')
  await entry.getByRole('combobox',{name:'Funding account 1',exact:true}).selectOption('card')
  await entry.getByRole('button',{name:'Split funding',exact:true}).click()
  await entry.getByRole('combobox',{name:'Funding account 2',exact:true}).selectOption('cash')
  await entry.getByLabel('Funding amount 1',{exact:true}).fill('100.11')
  await entry.getByLabel('Funding amount 2',{exact:true}).fill('50.15')
  const shares=entry.getByText('Share with friends or link a trip / project',{exact:true})
  await shares.click()
  const addFriend=entry.getByRole('button',{name:'Add a friend',exact:true})
  await addFriend.click()
  await entry.getByRole('combobox',{name:'Friend 1',exact:true}).selectOption('mira')
  await entry.getByLabel('Friend share 1',{exact:true}).fill('30.09')
  await addFriend.click()
  await entry.getByRole('combobox',{name:'Friend 2',exact:true}).selectOption('rohan')
  await entry.getByLabel('Friend share 2',{exact:true}).fill('1.00')
  await addFriend.click()
  await entry.getByRole('combobox',{name:'Friend 3',exact:true}).selectOption('asha')
  await entry.getByLabel('Friend share 3',{exact:true}).fill('20.07')
  await entry.getByRole('button',{name:'Remove friend 2',exact:true}).click()
  await expect(entry.getByRole('combobox',{name:'Friend 2',exact:true})).toHaveValue('asha')
  await expect(entry.getByRole('combobox',{name:'Friend 3',exact:true})).toHaveCount(0)
  await expect(entry.getByText(/Your share ₹100\.10 · Requested repayment ₹50\.16/)).toBeVisible()
  await entry.getByRole('button',{name:'Save ₹150.26',exact:true}).click()
  await expect(entry).toHaveCount(0)
  await nav(page,'Activity')
  const posted=page.locator('.entry-row').filter({hasText:'Numbered sample funding and shares'})
  await expect(posted).toHaveCount(1)
  await expect(posted).toContainText('₹100.10')
})
