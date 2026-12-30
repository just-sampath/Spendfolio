import { entryDescription } from './navigation'
import {expect,test} from '@playwright/test'

test('themed discard protects drafts through cancel, escape, replacement and browser back; clean closes and saves never prompt',async({page})=>{
  test.setTimeout(180_000)
  await page.setViewportSize({width:390,height:844});await page.goto('./');await page.getByRole('button',{name:'Explore with sample data'}).click()
  const add=page.getByRole('button',{name:'New entry',exact:true}).first(), d=page.getByRole('dialog',{name:'New entry'})
  const warning=page.getByRole('alertdialog',{name:'Discard this draft?'})
  let native=0
  page.on('dialog',async dialog=>{native++;await dialog.dismiss()})
  const keep=async()=>{await expect(warning).toBeVisible();await warning.getByRole('button',{name:'Keep editing'}).click();await expect(warning).toHaveCount(0)}
  const discard=async()=>{await expect(warning).toBeVisible();await warning.getByRole('button',{name:'Discard',exact:true}).click();await expect(warning).toHaveCount(0)}
  await add.click();await d.getByRole('button',{name:'Cancel'}).click();await expect(d).toHaveCount(0);await expect(warning).toHaveCount(0)
  await add.click();await (await entryDescription(d)).fill('Keep draft');await d.getByRole('button',{name:'Cancel'}).click()
  await expect(warning.getByRole('button',{name:'Keep editing'})).toBeFocused()
  if(process.env.SPENDFOLIO_CAPTURE_POLISH==='1'){
    await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
    await page.screenshot({path:'docs/screenshots/install-review-phone-discard.jpg',type:'jpeg',quality:86,animations:'disabled'})
  }
  await keep();await expect(d.getByLabel('Description')).toHaveValue('Keep draft')
  await d.getByLabel('Full amount (₹)').fill('450')
  await page.keyboard.press('Escape');await expect(warning).toBeVisible()
  await page.keyboard.press('Escape');await expect(warning).toHaveCount(0);await expect(d).toBeVisible()
  await page.keyboard.press('Escape');await keep()
  await expect(d.getByLabel('Full amount (₹)')).toHaveValue('450')
  await expect(d.getByLabel('Description')).toHaveValue('Keep draft')
  // Model a browser that has already closed the dialog despite an unpreventable request.
  await d.evaluate(node=>{(node as HTMLDialogElement).close()})
  await keep()
  await expect(d.getByLabel('Full amount (₹)')).toHaveValue('450')
  await expect(d.getByLabel('Description')).toHaveValue('Keep draft')
  await d.getByRole('button',{name:'Filter coffee',exact:true}).click();await keep();await expect(d.getByLabel('Description')).toHaveValue('Keep draft')
  await page.evaluate(()=>history.back());await keep();await expect(d.getByLabel('Description')).toHaveValue('Keep draft');await expect.poll(()=>page.evaluate(()=>history.state?.spendfolioForm)).toBe(true)
  await page.evaluate(()=>history.back());await discard();await expect(d).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>!!history.state?.spendfolioForm)).toBe(false)
  await add.click();await (await entryDescription(d)).fill('Replace draft');await d.getByRole('button',{name:'Filter coffee',exact:true}).click()
  await discard();await expect(d.getByLabel('Description')).toHaveValue('Filter coffee')
  await d.getByRole('button',{name:'Close dialog'}).click();await expect(d).toHaveCount(0);await expect(warning).toHaveCount(0)
  await add.click();await (await entryDescription(d)).fill('Confirmed save');await d.getByLabel('Full amount (₹)').fill('10');await d.getByLabel('Category',{exact:true}).selectOption('food');await d.getByLabel('Funding account').selectOption('main');await d.getByRole('button',{name:'Save ₹10.00',exact:true}).click();await expect(d).toHaveCount(0);await expect(warning).toHaveCount(0)
  await add.click();await (await entryDescription(d)).fill('Revert me');await (await entryDescription(d)).fill('');await d.getByRole('button',{name:'Close dialog'}).click();await expect(d).toHaveCount(0);await expect(warning).toHaveCount(0)
  await page.getByRole('navigation',{name:'Quick navigation'}).getByRole('button',{name:'Activity'}).click()
  await page.locator('.entry-row').filter({hasText:'Farmers’ market'}).first().click()
  await page.getByRole('button',{name:'Edit details'}).click()
  const edit=page.getByRole('dialog',{name:'Edit entry details'})
  await expect(edit.getByLabel('Description')).toHaveValue('Farmers’ market');await (await entryDescription(edit)).fill('Do not save this')
  await edit.getByRole('button',{name:'Cancel'}).click();await keep();await expect(edit.getByLabel('Description')).toHaveValue('Do not save this')
  await edit.getByRole('button',{name:'Cancel'}).click();await discard();await expect(edit).toHaveCount(0)
  await expect(page.locator('.entry-row').filter({hasText:'Farmers’ market'}).first()).toBeVisible();await expect(page.getByText('Do not save this',{exact:true})).toHaveCount(0)
  expect(native).toBe(0)
})
