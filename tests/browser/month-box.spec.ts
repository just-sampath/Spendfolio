import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { nav } from './navigation'

async function startSample(page:Page) {
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

const partialMonths=['0002-12','0020-12','0202-12']
const selectedMonth=(page:Page)=>page.getByLabel('Select month',{exact:true})
const monthLabel=(page:Page)=>page.locator('.month-long')

test('editing a header year preserves the draft and keyboard focus',async({page})=>{
  await startSample(page)
  const month=selectedMonth(page)
  for(const partial of partialMonths){
    await month.fill(partial)
    await expect(month).toHaveValue(partial,{timeout:2_500})
    await expect(month).toBeFocused()
    await expect(monthLabel(page)).toHaveText('December 2026')
    await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  }
  await month.fill('2025-12')
  await expect(monthLabel(page)).toHaveText('December 2025')
  await expect(month).toBeFocused()
  await month.fill('0020-12')
  // A native month control can tab through its own segments before leaving.
  for(let segment=0;segment<4&&await month.evaluate(input=>input===document.activeElement);segment++)await page.keyboard.press('Tab')
  await expect(month).not.toBeFocused()
  await expect(month).toHaveValue('2025-12')

  const previous=page.getByRole('button',{name:'Previous month'})
  await previous.press('Enter')
  await expect(previous).toBeFocused()
  await expect(monthLabel(page)).toHaveText('November 2025')
  await page.keyboard.press('Enter')
  await expect(monthLabel(page)).toHaveText('October 2025')
})

test('month navigation and chart lookback respect both calendar bounds',async({page})=>{
  await startSample(page)
  const month=selectedMonth(page)
  const previous=page.getByRole('button',{name:'Previous month'})
  const next=page.getByRole('button',{name:'Next month'})
  const labels=page.locator('.bar-label')
  await month.fill('1900-01')
  await expect(previous).toBeDisabled({timeout:2_500})
  await expect(labels).toHaveText(['Jan'])
  for(const [index,ending] of ['Feb','Mar','Apr','May','Jun'].entries()){
    await next.click()
    await expect(labels).toHaveCount(index+2)
    await expect(labels.first()).toHaveText('Jan')
    await expect(labels.last()).toHaveText(ending)
  }
  await month.fill('1900-03')
  await nav(page,'Insights')
  await expect(page.getByLabel('From',{exact:true})).toHaveValue('1900-01-01')
  await expect(labels).toHaveText(['Jan','Feb','Mar'])
  await month.fill('2199-12')
  await expect(next).toBeDisabled()
  await expect(monthLabel(page)).toHaveText('December 2199')
  await expect(page.getByRole('heading',{name:'Insights',exact:true})).toBeVisible()
})

test('editing the report Through year keeps Insights available and charts the committed month until valid',async({page})=>{
  await startSample(page)
  await nav(page,'Insights')
  const through=page.getByLabel('Through',{exact:true})
  const chartEnd=page.locator('.bar-label').last()
  await page.getByLabel('From',{exact:true}).fill('2025-01-01')
  for(const partial of ['0002-11-30','0020-11-30','0202-11-30']){
    await through.fill(partial)
    await expect(through).toHaveValue(partial,{timeout:2_500})
    await expect(through).toBeFocused()
    await expect(page.getByRole('heading',{name:'Insights',exact:true})).toBeVisible()
    await expect(chartEnd).toHaveText('Dec')
    await expect(page.getByText('Income in period',{exact:true})).toHaveCount(0)
    await expect(page.getByRole('button',{name:'Export totals CSV'})).toBeDisabled()
  }
  await through.fill('2025-11-30')
  await expect(chartEnd).toHaveText('Nov')
  await expect(through).toHaveValue('2025-11-30')
})

test('editing the card calendar year keeps the draft without changing the selected month early',async({page})=>{
  await startSample(page)
  await nav(page,'Credit cards')
  await page.getByLabel('Statement or cycle',{exact:true}).selectOption('calendar')
  const calendar=page.getByLabel('Card calendar month',{exact:true})
  const movements=page.getByRole('list',{name:'Card account movements'})
  await expect(movements.getByText('Coffee with friends',{exact:true})).toBeVisible()
  for(const partial of partialMonths){
    await calendar.fill(partial)
    await expect(calendar).toHaveValue(partial,{timeout:2_500})
    await expect(calendar).toBeFocused()
    await expect(movements.getByText('Coffee with friends',{exact:true})).toBeVisible()
  }
  await calendar.fill('2025-12')
  await expect(page.getByText('No card movements in this calendar month')).toBeVisible()
  await expect(calendar).toHaveValue('2025-12')
  await expect(monthLabel(page)).toHaveText('December 2026')
})
