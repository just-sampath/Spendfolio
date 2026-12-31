import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { nav, entryDescription } from './navigation'

const phrase='sample browser vault test phrase'
async function sample(page:Page){
  await page.goto('./');await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
}
const row=(page:Page,label:string)=>page.locator('.entry-row').filter({has:page.getByText(label,{exact:true})}).first()

test('changing the entry type keeps shared fields and restores the description for that type',async({page})=>{
  await sample(page);await page.getByRole('button',{name:'New entry',exact:true}).first().click()
  const d=page.getByRole('dialog',{name:'New entry'})
  await (await entryDescription(d)).fill('Auto to station');await d.getByLabel('Full amount (₹)').fill('84.50')
  await d.getByLabel('Category',{exact:true}).selectOption('transport');await d.getByLabel('Funding account').selectOption('wallet')
  await d.getByLabel('Note (optional)').fill('Two of us');await d.getByText('Merchant, tags & receipt').click();await d.getByLabel('Merchant',{exact:true}).fill('City autos')
  await d.getByRole('button',{name:'Income',exact:true}).click()
  await expect(d.getByLabel('Description',{exact:true})).toBeHidden()
  await expect(await entryDescription(d)).toHaveValue('')
  await expect(d.getByLabel('Amount (₹)')).toHaveValue('84.50');await expect(d.getByLabel('Merchant',{exact:true})).toHaveValue('City autos');await expect(d.getByLabel('Note (optional)')).toHaveValue('Two of us')
  await d.getByText('More entry types',{exact:true}).click();await d.getByRole('button',{name:'Card payment',exact:true}).click()
  await expect(d.getByLabel('Funding amount 1')).toHaveValue('84.50');await expect(d.getByLabel('Note (optional)')).toHaveValue('Two of us')
  await d.getByRole('button',{name:'Expense',exact:true}).click()
  await expect(d.getByLabel('Description',{exact:true})).toBeVisible()
  await expect(d.getByLabel('Description',{exact:true})).toHaveValue('Auto to station');await expect(d.getByLabel('Full amount (₹)')).toHaveValue('84.50')
  await expect(d.getByLabel('Category',{exact:true})).toHaveValue('transport');await expect(d.getByLabel('Funding account')).toHaveValue('wallet');await expect(d.getByLabel('Note (optional)')).toHaveValue('Two of us')
  await d.getByRole('button',{name:'Save ₹84.50',exact:true}).click();await expect(d).toHaveCount(0)
  await expect(row(page,'Auto to station')).toContainText('₹84.50')
})
test('a deleted entry leaves the book, waits at the end of Activity and comes back whole',async({page})=>{
  await page.setViewportSize({width:390,height:844});await sample(page);await nav(page,'Activity')
  await row(page,'Farmers’ market').click();await page.getByRole('button',{name:'Delete',exact:true}).click()
  const ask=page.getByRole('dialog',{name:'Delete this entry?'});await expect(ask).toContainText('₹1,245.00 goes back to the accounts that paid. You can restore the entry for 30 days, from the end of Activity.')
  await ask.getByRole('button',{name:'Delete entry'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(row(page,'Farmers’ market')).toHaveCount(0)
  await page.getByRole('button',{name:/Recently deleted.*You can still restore it.*1 entry/}).click()
  const kept=page.getByRole('list',{name:'Recently deleted entries'});await expect(kept).toContainText('Farmers’ market');await expect(kept).toContainText('Kept until 21 Jan')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy()
  await kept.getByRole('button',{name:'Restore Farmers’ market'}).click();await expect(row(page,'Farmers’ market')).toContainText('₹1,245.00')
})
test('a corrected entry is struck through and marked, and no longer offers changes',async({page})=>{
  await sample(page);await nav(page,'Activity');await row(page,'Farmers’ market').click();await page.getByRole('button',{name:'Correct posting'}).click()
  const d=page.getByRole('dialog',{name:'Correct posting'});await (await entryDescription(d)).fill('Farmers’ market, two bags');await d.getByLabel('Full amount (₹)').fill('1545');await d.getByLabel('Time',{exact:true}).fill('18:20');await d.getByRole('button',{name:'Save correction'}).click();await expect(d).toHaveCount(0)
  const old=row(page,'Farmers’ market');await expect(old).toContainText('Corrected');expect(await old.locator('.row-title strong').evaluate(n=>getComputedStyle(n).textDecorationLine)).toBe('line-through')
  await old.click();await expect(page.getByText('A corrected entry replaced this one.',{exact:false})).toBeVisible()
  for(const name of ['Correct posting','Reverse','Delete','Refund'])await expect(page.getByRole('button',{name,exact:true})).toHaveCount(0)
})
test('a closing-day payment, a changed total and a withdrawn statement all follow the bill',async({page})=>{
  await sample(page);await nav(page,'Credit cards')
  const bill=page.getByRole('article',{name:'Latest card bill'});await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible()
  await bill.getByRole('button',{name:'Record payment'}).click()
  const d=page.getByRole('dialog',{name:'New entry'});await (await entryDescription(d)).fill('Closing day payment');await d.getByLabel('Date',{exact:true}).fill('2026-12-12')
  await d.getByLabel('Funding account').selectOption('main');await d.getByLabel('Funding amount 1').fill('990.35');await d.getByRole('button',{name:'Save ₹990.35',exact:true}).click();await expect(d).toHaveCount(0)
  await expect(bill.getByText('₹13,000.00',{exact:true})).toBeVisible();const cycle=page.getByRole('list',{name:'Card statement movements'})
  await page.getByLabel('Statement or cycle').selectOption('unbilled');await cycle.getByRole('button',{name:/Closing day payment/}).click();await page.getByRole('button',{name:'Do not count it towards this bill'}).click()
  await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible();await expect(bill).toContainText('A payment on the closing day is not counted towards this bill yet.')
  // Important bill evidence must remain legible on the deep-green balance surface.
  const notice=bill.locator('.closing-payments').filter({hasText:'not counted towards this bill yet'})
  const contrast=await notice.evaluate(element=>{
    const luminance=(value:string)=>{
      const channels=value.match(/[0-9.]+/g)!.slice(0,3).map(raw=>{
        const n=Number(raw)/255
        return n<=.04045?n/12.92:((n+.055)/1.055)**2.4
      })
      return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722
    }
    const style=getComputedStyle(element)
    const bg=luminance(style.backgroundColor)
    const ratio=(color:string)=>{
      const fg=luminance(color)
      return (Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)
    }
    return Math.min(ratio(style.color),ratio(getComputedStyle(element.querySelector('button')!).color))
  })
  expect(contrast).toBeGreaterThanOrEqual(4.5)
  await bill.getByRole('button',{name:/Closing day payment/}).click();await page.getByRole('button',{name:'Count it towards this bill'}).click();await expect(bill.getByText('₹13,000.00',{exact:true})).toBeVisible()
  const history=page.locator('.statement-list li').filter({hasText:'December statement'})
  await history.getByRole('button',{name:'Review'}).click();const edit=page.getByRole('dialog',{name:'Edit card statement'});await edit.getByLabel('Total due (₹)').fill('24000.35');await edit.getByRole('button',{name:'Save',exact:true}).click();await expect(edit).toHaveCount(0)
  await expect(bill.getByText('₹13,010.00',{exact:true})).toBeVisible()
  await history.getByRole('button',{name:'Review'}).click();await edit.getByRole('button',{name:'Withdraw this statement'}).click()
  await page.getByRole('dialog',{name:'Withdraw this statement?'}).getByRole('button',{name:'Withdraw statement'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(bill.getByText('No bill yet')).toBeVisible()
})
test('a closing-day payment left off its bill is still off it after a delete and restore',async({page})=>{
  await sample(page);await nav(page,'Credit cards');const bill=page.getByRole('article',{name:'Latest card bill'})
  await bill.getByRole('button',{name:'Record payment'}).click();const d=page.getByRole('dialog',{name:'New entry'});await (await entryDescription(d)).fill('Closing day payment');await d.getByLabel('Date',{exact:true}).fill('2026-12-12')
  await d.getByLabel('Funding account').selectOption('main');await d.getByLabel('Funding amount 1').fill('990.35');await d.getByRole('button',{name:'Save ₹990.35',exact:true}).click();await expect(d).toHaveCount(0)
  await page.getByLabel('Statement or cycle').selectOption('unbilled');await page.getByRole('list',{name:'Card statement movements'}).getByRole('button',{name:/Closing day payment/}).click();await page.getByRole('button',{name:'Do not count it towards this bill'}).click()
  await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible();await bill.getByRole('button',{name:/Closing day payment/}).click();await page.getByRole('button',{name:'Delete',exact:true}).click()
  await page.getByRole('dialog',{name:'Delete this entry?'}).getByRole('button',{name:'Delete entry'}).click();await expect(page.getByRole('dialog')).toHaveCount(0);await expect(bill).not.toContainText('A payment on the closing day')
  await nav(page,'Activity');const deleted=page.getByRole('button',{name:/Recently deleted/});await deleted.click();await page.getByRole('button',{name:'Restore Closing day payment'}).click();await expect(deleted).toContainText('0 entries')
  await nav(page,'Credit cards');await expect(bill).toContainText('A payment on the closing day is not counted towards this bill yet.');await expect(bill.getByText('₹13,990.35',{exact:true})).toBeVisible()
})
test('a charge can move to the next bill and back without changing its date',async({page})=>{
  await sample(page);await nav(page,'Activity');await row(page,'Coffee with friends').click();await page.getByRole('button',{name:'My bank put this on the next bill'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0);await expect(row(page,'Coffee with friends')).toContainText('17 Dec');await row(page,'Coffee with friends').click()
  await expect(page.getByText('On the next HDFC Millennia bill, though it is dated 17 Dec.')).toBeVisible();await page.getByRole('button',{name:'Put it back on the bill of its date'}).click();await expect(page.getByRole('dialog')).toHaveCount(0)
})
test('an unconverted card EMI quote can change its instalments and be cancelled',async({page})=>{
  await sample(page);await nav(page,'Activity');await row(page,'Dinner at Tamarind').click();await page.getByRole('button',{name:'Link EMI'}).click()
  const d=page.getByRole('dialog',{name:'Repayment plan'});await d.getByLabel('Name',{exact:true}).fill('Dinner EMI');await d.getByLabel('Card or loan').selectOption('card');await d.getByLabel('Indian credit-card EMI with issuer statement postings').check()
  await d.getByLabel('Credit-card offer').selectOption('zero');await d.getByLabel('Eligible checkout amount (₹)').fill('1840');await d.getByLabel('Actual pay-in-full alternative (₹)').fill('1840')
  await d.getByLabel('Due',{exact:true}).fill('2027-01-12');await d.getByLabel('Principal ₹').fill('1840');await d.getByRole('button',{name:'Save',exact:true}).click();await expect(d).toHaveCount(0)
  await nav(page,'Plans & EMIs');await page.getByRole('button',{name:/Dinner EMI/}).click();await page.getByRole('button',{name:'Change instalments'}).click()
  const change=page.getByRole('dialog',{name:'Change remaining instalments'});await change.getByRole('button',{name:'Add an instalment'}).click()
  await change.getByLabel('Remaining principal (₹)').nth(0).fill('920');await change.getByLabel('Remaining principal (₹)').nth(1).fill('920');await change.getByRole('button',{name:'Save',exact:true}).click();await expect(change).toHaveCount(0)
  await expect(page.getByText('2 rows',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Cancel this quote'}).click()
  await page.getByRole('dialog',{name:'Cancel this quote?'}).getByRole('button',{name:'Cancel quote'}).click();await expect(page.getByRole('button',{name:/Dinner EMI/})).toHaveCount(0)
})
test('project cost counts an advance paid before its start date',async({page})=>{
  await sample(page);await nav(page,'Trips & projects');await page.getByRole('button',{name:'Home studio',exact:true}).click()
  const cost=page.locator('.summary-rail>div').filter({hasText:'Your cost'}).locator('.money');await expect(cost).toHaveText('₹18,429.74')
  await page.getByRole('button',{name:'Add project expense'}).click();const d=page.getByRole('dialog',{name:'New entry'});await (await entryDescription(d)).fill('Desk advance');await d.getByLabel('Full amount (₹)').fill('100.50')
  await d.getByLabel('Date',{exact:true}).fill('2026-09-20');await d.getByLabel('Category',{exact:true}).selectOption('shopping');await d.getByLabel('Funding account').selectOption('main');await d.getByRole('button',{name:'Save ₹100.50',exact:true}).click();await expect(d).toHaveCount(0)
  await expect(cost).toHaveText('₹18,530.24')
})
test('a budget can be removed',async({page})=>{
  await sample(page);await nav(page,'Budgets & reserves');await page.getByRole('button',{name:'Edit Travel budget',exact:true}).click()
  await page.getByRole('button',{name:'Remove this budget'}).click();await page.getByRole('dialog',{name:'Remove this budget?'}).getByRole('button',{name:'Remove budget'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByRole('button',{name:'Edit Travel budget',exact:true})).toHaveCount(0)
})
test('row icons stay visible in dark mode',async({page})=>{
  await page.emulateMedia({colorScheme:'dark'});await sample(page);await nav(page,'Activity');await expect(row(page,'ATM cash withdrawal')).toBeVisible()
  const contrast=await page.locator('.entry-row .entry-icon').evaluateAll(icons=>icons.map(icon=>{
    const style=getComputedStyle(icon),light=(colour:string)=>{const [r,g,b]=(colour.match(/[\d.]+/g)??[]).map(Number).map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b}
    const [a,b]=[light(style.color),light(style.backgroundColor)].sort((x,y)=>y-x);return (a+.05)/(b+.05)
  }))
  expect(contrast.length).toBeGreaterThan(10);expect(Math.min(...contrast)).toBeGreaterThanOrEqual(3)
})
test('the first tap after a long sleep locks the vault and does nothing else',async({page})=>{
  await page.clock.install();await page.goto('./');await page.getByLabel('Vault passphrase',{exact:true}).fill(phrase);await page.getByLabel('Confirm passphrase').fill(phrase)
  await page.getByRole('button',{name:'Create private vault'}).click();await expect(page.getByRole('heading',{name:'Today'})).toBeVisible()
  await page.clock.setSystemTime(Date.now()+2*60*60_000);await page.getByRole('button',{name:'New entry',exact:true}).click()
  await expect(page.getByRole('button',{name:'Unlock vault'})).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0)
})
