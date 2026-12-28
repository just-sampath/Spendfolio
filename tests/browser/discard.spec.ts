import {expect,test} from '@playwright/test'

test('dirty entry requires confirmation for cancel, escape, template replacement and browser back; save never prompts',async({page})=>{
  test.setTimeout(180_000)
  await page.setViewportSize({width:390,height:844});await page.goto('./');await page.getByRole('button',{name:'Explore with sample data'}).click()
  const add=page.getByRole('button',{name:'New entry',exact:true}).first(), d=page.getByRole('dialog',{name:'New entry'})
  let confirms=0,accept=false
  page.on('dialog',async dialog=>{confirms++;expect(dialog.type()).toBe('confirm');expect(dialog.message()).toMatch(/Discard/);await (accept?dialog.accept():dialog.dismiss())})
  await add.click();await d.getByRole('button',{name:'Cancel'}).click();await expect(d).toHaveCount(0);expect(confirms).toBe(0)
  await add.click();await d.getByLabel('Description').fill('Keep draft');await d.getByRole('button',{name:'Cancel'}).click();await expect(d.getByLabel('Description')).toHaveValue('Keep draft');expect(confirms).toBe(1)
  await page.keyboard.press('Escape');await expect(d).toBeVisible();expect(confirms).toBe(2)
  await d.getByRole('button',{name:'Filter coffee',exact:true}).click();await expect(d.getByLabel('Description')).toHaveValue('Keep draft');expect(confirms).toBe(3)
  await page.evaluate(()=>history.back());await expect.poll(()=>confirms).toBe(4);await expect(d).toBeVisible();await expect(d.getByLabel('Description')).toHaveValue('Keep draft');await expect.poll(()=>page.evaluate(()=>history.state?.spendfolioForm)).toBe(true)
  accept=true;await page.evaluate(()=>history.back());await expect(d).toHaveCount(0);expect(confirms).toBe(5)
  await add.click();await d.getByLabel('Description').fill('Confirmed save');await d.getByLabel('Full amount (₹)').fill('10');await d.getByLabel('Category',{exact:true}).selectOption('food');await d.getByLabel('Funding account').selectOption('main');await d.getByRole('button',{name:'Save ₹10.00',exact:true}).click();await expect(d).toHaveCount(0);expect(confirms).toBe(5)
  await add.click();await d.getByLabel('Description').fill('Revert me');await d.getByLabel('Description').fill('');await d.getByRole('button',{name:'Close dialog'}).click();await expect(d).toHaveCount(0);expect(confirms).toBe(5)
  await page.getByRole('navigation',{name:'Quick navigation'}).getByRole('button',{name:'Activity'}).click()
  await page.locator('.entry-row').filter({hasText:'Farmers’ market'}).first().click()
  await page.getByRole('button',{name:'Edit details'}).click()
  const edit=page.getByRole('dialog',{name:'Edit entry details'})
  await expect(edit.getByLabel('Description')).toHaveValue('Farmers’ market');await edit.getByLabel('Description').fill('Do not save this');accept=false
  await edit.getByRole('button',{name:'Cancel'}).click();await expect(edit.getByLabel('Description')).toHaveValue('Do not save this');expect(confirms).toBe(6)
  accept=true;await edit.getByRole('button',{name:'Cancel'}).click();await expect(edit).toHaveCount(0);expect(confirms).toBe(7)
  await expect(page.locator('.entry-row').filter({hasText:'Farmers’ market'}).first()).toBeVisible();await expect(page.getByText('Do not save this',{exact:true})).toHaveCount(0)
})
