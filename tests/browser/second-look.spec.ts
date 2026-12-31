import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { nav, entryDescription } from './navigation'

async function sample(page:Page){
  await page.goto('./');await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
}
const row=(page:Page,label:string)=>page.locator('.entry-row').filter({has:page.getByText(label,{exact:true})}).first()
const account=(page:Page,name:string)=>page.locator('.record-list li').filter({has:page.getByText(name,{exact:true})})

test('a card balance typed without its minus sign is caught before it is saved',async({page})=>{
  await page.setViewportSize({width:390,height:844});await sample(page);await nav(page,'Accounts');await account(page,'HDFC Millennia').getByRole('button',{name:'Reconcile',exact:true}).click()
  const d=page.getByRole('dialog',{name:'Reconcile account'}),balance=d.getByLabel('Confirmed balance (₹)'),save=d.getByRole('button',{name:'Confirm reconciliation'})
  await d.getByLabel('Why or source of reconciliation').fill('Bank app');await balance.fill('5000')
  await expect(d.getByText('Without a minus sign, this says your bank owes you ₹5,000.00.')).toBeVisible();await save.click();await expect(d).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  await d.getByRole('button',{name:'I owe ₹5,000.00'}).click();await expect(balance).toHaveValue('-5000.00');await expect(d.getByText('You owe ₹5,000.00.',{exact:true})).toBeVisible()
  await save.click();await expect(d).toHaveCount(0);await expect(account(page,'HDFC Millennia').locator('.money')).toHaveText('-₹5,000.00')
  // A real credit is one tick away.
  await account(page,'HDFC Millennia').getByRole('button',{name:'Reconcile',exact:true}).click();await d.getByLabel('Why or source of reconciliation').fill('Overpaid');await balance.fill('200')
  await d.getByLabel('Yes, your bank owes me ₹200.00').check();await save.click();await expect(d).toHaveCount(0);await expect(account(page,'HDFC Millennia').locator('.money')).toHaveText('₹200.00')
})
test('a copy leaves the next-bill tick behind, and a correction keeps it for its own card',async({page})=>{
  await sample(page);await nav(page,'Activity');await row(page,'Coffee with friends').click();await page.getByRole('button',{name:'My bank put this on the next bill'}).click();await expect(page.getByRole('dialog')).toHaveCount(0)
  await row(page,'Coffee with friends').click();await page.getByRole('button',{name:'Duplicate',exact:true}).click();const copy=page.getByRole('dialog',{name:'Duplicate posting'})
  await expect(copy.getByLabel('Funding account')).toHaveValue('card');await expect(copy.getByLabel(/My bank put this on the next/)).toHaveCount(0);await copy.getByRole('button',{name:'Cancel'}).click();await expect(copy).toHaveCount(0)
  await row(page,'Coffee with friends').click();await page.getByRole('button',{name:'Correct posting'}).click();const fix=page.getByRole('dialog',{name:'Correct posting'})
  await expect(fix.getByLabel('My bank put this on the next HDFC Millennia bill')).toBeChecked();await fix.getByLabel('Funding account').selectOption('neo');await expect(fix.getByLabel('My bank put this on the next Axis Neo bill')).not.toBeChecked()
})
test('a changed closing date says what comes off the bill, and putting it back restores it',async({page})=>{
  await page.setViewportSize({width:390,height:844});await sample(page);await nav(page,'Credit cards')
  const bill=page.getByRole('article',{name:'Latest card bill'}),review=page.locator('.statement-list li').filter({hasText:'December statement'}).getByRole('button',{name:'Review'}),edit=page.getByRole('dialog',{name:'Edit card statement'})
  await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible();await review.click();await edit.getByLabel('Closing date').fill('2026-12-17')
  const effect=edit.getByRole('status').filter({hasText:'no longer counts towards the bill'});await expect(effect).toContainText('no longer counts towards the bill');await expect(effect).toContainText('Statement part payment · ₹10,000.00 · 16 Dec')
  await edit.getByRole('button',{name:'Save',exact:true}).click();await expect(edit).toHaveCount(0)
  await expect(bill).toContainText('This came off the bill when its dates changed.');await expect(bill.getByRole('button',{name:/Statement part payment/})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  await review.click();await edit.getByLabel('Closing date').fill('2026-12-12');await edit.getByRole('button',{name:'Save',exact:true}).click();await expect(edit).toHaveCount(0)
  await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible();await expect(bill).not.toContainText('came off the bill')
})
test('a loan instalment paid early moves the forecast on, and an extra payment leaves it',async({page})=>{
  await page.setViewportSize({width:390,height:844});await sample(page);await nav(page,'Plans & EMIs');await page.getByRole('button',{name:/Education loan/}).first().click()
  await page.getByRole('button',{name:'Update rate / forecast'}).click();let d=page.getByRole('dialog');await d.getByLabel('Annual interest rate (%)').fill('9.2');await d.getByLabel('Current EMI (₹)').fill('9000');await d.getByLabel('Effective date').fill('2026-12-20')
  await expect(d.getByLabel('Next forecast due date')).toHaveValue('2027-01-07');await d.getByRole('button',{name:'Save',exact:true}).click();await expect(d).toHaveCount(0)
  await page.getByRole('button',{name:'Record actual / part payment'}).click();d=page.getByRole('dialog');const next=d.getByLabel('Next forecast due date'),early=d.getByLabel(/due 7 Jan 2027, paid early/),extra=d.getByLabel(/An extra payment/)
  await expect(next).toHaveValue('');await expect(early).not.toBeChecked();await d.getByLabel('Principal actually paid (₹)').fill('5000');await expect(extra).toBeChecked();await expect(next).toHaveValue('2027-01-07')
  await early.check();await expect(next).toHaveValue('2027-02-07');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true)
  await d.getByLabel('Principal actually paid (₹)').fill('8310');await d.getByLabel('Interest actually paid (₹)').fill('690');await d.getByLabel('Money account').selectOption('main');await d.getByRole('button',{name:'Save',exact:true}).click();await expect(d).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Pay installment due 7 Feb 2027'})).toBeVisible();await expect(page.getByRole('button',{name:'Pay installment due 7 Jan 2027'})).toHaveCount(0)
})
test('a deleted valuation is marked in the valuation records',async({page})=>{
  await sample(page);await nav(page,'Holdings');const fund=account(page,'Index funds');await fund.getByRole('button',{name:'Valuation',exact:true}).click()
  const d=page.getByRole('dialog',{name:'New entry'});await (await entryDescription(d)).fill('Fund value');await d.locator('input[name=amount]').fill('28344000');await d.getByRole('button',{name:/^(Save ₹|Record entry)/}).click();await expect(d).toHaveCount(0)
  await fund.getByRole('button',{name:'Valuation records',exact:true}).click();const record=page.locator('.simple-list li').filter({hasText:'₹2,83,44,000.00'});await expect(record).not.toContainText('Deleted')
  await record.getByRole('button',{name:'Open posting'}).click();await page.getByRole('button',{name:'Delete',exact:true}).click();await page.getByRole('dialog',{name:'Delete this entry?'}).getByRole('button',{name:'Delete entry'}).click();await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(record).toContainText('Deleted');expect(await record.locator('strong').first().evaluate(n=>getComputedStyle(n).textDecorationLine)).toBe('line-through')
})
test('money taken back on a later day comes off its merchant too',async({page})=>{
  await sample(page);await page.getByRole('button',{name:'New entry',exact:true}).first().click();const entry=page.getByRole('dialog',{name:'New entry'})
  await (await entryDescription(entry)).fill('Desk lamp');await entry.getByLabel('Full amount (₹)').fill('100');await entry.getByLabel('Date',{exact:true}).fill('2026-12-20');await entry.getByLabel('Category',{exact:true}).selectOption('shopping');await entry.getByLabel('Funding account').selectOption('main')
  await entry.getByText('Merchant, tags & receipt').click();await entry.getByLabel('Merchant',{exact:true}).fill('Corner shop');await entry.getByRole('button',{name:'Save ₹100.00',exact:true}).click();await expect(entry).toHaveCount(0)
  await nav(page,'Activity');await row(page,'Desk lamp').click();await page.getByRole('button',{name:'Reverse',exact:true}).click();const back=page.getByRole('dialog',{name:'Reverse posting'});await back.getByLabel('Date',{exact:true}).fill('2026-12-22');await back.getByRole('button',{name:'Record reversal'}).click();await expect(back).toHaveCount(0)
  await nav(page,'Reports');await page.getByLabel('Merchant',{exact:true}).selectOption('Corner shop');await expect(page.locator('.number-band > div').filter({has:page.getByText('Personal spending',{exact:true})}).first()).toContainText('₹0.00')
})
