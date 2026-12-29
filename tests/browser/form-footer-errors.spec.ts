import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { nav } from './navigation'

test.describe.configure({mode:'parallel'})

const button=(scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})

async function sample(page:Page,width:number,height:number){
  await page.setViewportSize({width,height})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('./')
  await button(page,'Explore with sample data').click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

async function saveFromTop(form:Locator,label:string) {
  await form.evaluate(dialog=>{dialog.scrollTop=0})
  await button(form,label).click()
}

async function expectVisibleFooterError(form:Locator,message:string,buttonLabel:string){
  const alert=form.getByRole('alert')
  await expect(alert).toHaveText(message)
  const visible=await alert.evaluate(element=>{
    const bounds=element.getBoundingClientRect()
    const dialog=element.closest('dialog')!
    const dialogBounds=dialog.getBoundingClientRect()
    const x=bounds.left+bounds.width/2
    const hit=(y:number)=>element.contains(document.elementFromPoint(x,y))
    return {
      fullyInDialog:bounds.width>0&&bounds.top>=Math.max(0,dialogBounds.top)&&bounds.bottom<=Math.min(innerHeight,dialogBounds.bottom),
      unobscured:hit(bounds.top+3)&&hit(bounds.bottom-3),
    }
  })
  expect(visible).toEqual({fullyInDialog:true,unobscured:true})
  await expect(form.locator('.modal-foot').getByRole('alert')).toHaveText(message)
  const alertBox=await alert.boundingBox(),buttonBox=await button(form,buttonLabel).boundingBox()
  expect(alertBox).not.toBeNull()
  expect(buttonBox).not.toBeNull()
  expect(alertBox!.y+alertBox!.height).toBeLessThanOrEqual(buttonBox!.y)
}

test('an overlapping card statement shows the rejection beside Save on a short screen',async({page},testInfo)=>{
  await sample(page,500,620)
  await nav(page,'Credit cards')
  await button(page,'HDFC Millennia').click()
  const bill=page.getByRole('article',{name:'Latest card bill'})
  await expect(bill).toContainText('₹13,990.35')
  await button(page,'Add statement').click()
  const form=page.getByRole('dialog',{name:'Card statement',exact:true})
  await form.getByLabel('Name',{exact:true}).fill('Fictional overlapping bill')
  await form.getByLabel('Period start').fill('2026-12-01')
  await form.getByLabel('Closing date').fill('2026-12-21')
  await form.getByLabel('Due date').fill('2027-01-10')
  await form.getByLabel('Total due (₹)').fill('100.27')
  await saveFromTop(form,'Save')
  await expectVisibleFooterError(form,'This card statement overlaps an existing billing cycle or closing date.','Save')
  await expect(form.getByLabel('Total due (₹)')).toHaveValue('100.27')
  if(process.env.SPENDFOLIO_CAPTURE_POLISH==='1')await page.screenshot({path:testInfo.outputPath('statement-save-error-500.jpg'),type:'jpeg',quality:88,animations:'disabled'})
  await button(form,'Cancel').click()
  await button(page.getByRole('alertdialog',{name:'Discard this draft?'}),'Discard').click()
  await expect(form).toHaveCount(0)
  await expect(bill).toContainText('₹13,990.35')
  await expect(page.getByText('Fictional overlapping bill',{exact:true})).toHaveCount(0)
})

test('batch posting shows a rejected amount beside Save and retries atomically',async({page})=>{
  await sample(page,390,620)
  await nav(page,'Activity')
  await button(page,'Batch entry').click()
  const form=page.getByRole('dialog',{name:'Batch manual entry'})
  for(const [number,name,amount] of [[1,'First invented purchase','15.01'],[2,'Second invented purchase','0.00']] as const){
    await form.getByLabel('Description '+number).fill(name)
    await form.getByLabel('Amount '+number+' (₹)').fill(amount)
    await form.getByLabel('Account '+number,{exact:true}).selectOption('main')
    await form.getByLabel('Category '+number,{exact:true}).selectOption('food')
  }
  await saveFromTop(form,'Save batch')
  await expectVisibleFooterError(form,'Enter a positive amount.','Save batch')
  await expect(form.getByLabel('Amount 1 (₹)')).toHaveValue('15.01')
  await form.getByLabel('Amount 2 (₹)').fill('20.09')
  await button(form,'Save batch').click()
  await expect(form).toHaveCount(0)
  for(const [name,amount] of [['First invented purchase','₹15.01'],['Second invented purchase','₹20.09']]){
    const row=page.locator('.filter-panel .entry-row').filter({hasText:name})
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(amount)
  }
})

test('reward credit keeps its rule error visible without reducing the printed bill',async({page},testInfo)=>{
  await sample(page,390,620)
  await nav(page,'Credit cards')
  await button(page,'HDFC Millennia').click()
  const bill=page.getByRole('article',{name:'Latest card bill'})
  await expect(bill).toContainText('₹13,990.35')
  await button(page,'Reward program').click()
  const program=page.getByRole('dialog',{name:'Reward program',exact:true})
  await program.getByLabel('Allow conversion to issuer statement credit').check()
  await program.getByLabel('Equal to value (₹)').fill('1')
  await program.getByLabel('Minimum points to redeem').fill('30')
  await button(program,'Save').click()
  await expect(program).toHaveCount(0)
  await button(page,'Redeem to statement').click()
  const form=page.getByRole('dialog',{name:'Record reward statement credit',exact:true})
  await form.getByLabel('Points redeemed').fill('30')
  await form.getByLabel('Actual credited amount (₹)').fill('30.01')
  await form.getByLabel('Apply to statement (optional)').selectOption('dec-hdfc')
  await form.getByLabel('Amount issuer applied (₹)').fill('30.00')
  await form.getByLabel('Issuer has posted this credit and deducted the points.').check()
  await saveFromTop(form,'Record credit')
  await expectVisibleFooterError(form,'Enter the confirmed issuer credit matching the configured conversion rate.','Record credit')
  if(process.env.SPENDFOLIO_CAPTURE_POLISH==='1')await page.screenshot({path:testInfo.outputPath('reward-credit-error-phone.jpg'),type:'jpeg',quality:88,animations:'disabled'})
  await form.getByLabel('Actual credited amount (₹)').fill('30.00')
  await button(form,'Record credit').click()
  await expect(form).toHaveCount(0)
  await expect(bill).toContainText('₹13,960.35')
  await expect(bill).toContainText('₹23,990.35')
})
