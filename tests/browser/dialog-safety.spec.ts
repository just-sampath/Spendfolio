import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { nav } from './navigation'

async function openSample(page:Page){
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}
const draftWarning=(page:Page)=>page.getByRole('alertdialog',{name:'Discard this draft?'})
// Headless Chromium cannot drive the OS chooser. Both dismissal and reselecting
// unchanged files emit this bubbling, non-cancelable event on the input.
async function cancelChooser(picker:Locator){
  await picker.evaluate(input=>{
    input.dispatchEvent(new Event('cancel',{bubbles:true,cancelable:false}))
    return new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  })
}

test('Escape closes only the nested Delete question without deleting the entry',async({page})=>{
  await openSample(page)
  await nav(page,'Activity')
  const row=page.locator('main .entry-row').filter({hasText:'Farmers’ market'}).first()
  await row.focus()
  await page.keyboard.press('Enter')
  const details=page.getByRole('dialog',{name:'Farmers’ market',exact:true})
  const remove=details.getByRole('button',{name:'Delete',exact:true})
  await remove.focus()
  await page.keyboard.press('Enter')
  const question=page.getByRole('dialog',{name:'Delete this entry?'})
  await expect(question).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(question).toHaveCount(0)
  await expect(details).toBeVisible()
  await expect(remove).toBeFocused()
  await expect(details.getByText('Account movements',{exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await expect(row).toBeFocused()
  await expect(row).not.toHaveClass(/voided/)
})

test('closing entry details returns keyboard focus to the third Activity row',async({page})=>{
  await openSample(page)
  await nav(page,'Activity')
  const row=page.locator('main .entry-row').nth(2)
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('dialog.detail-modal[open]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog.detail-modal')).toHaveCount(0)
  await expect(row).toBeFocused()
})

test('closing the receipt picker leaves a clean entry and a typed amount alone',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await openSample(page)
  await page.getByRole('button',{name:'New entry',exact:true}).filter({visible:true}).first().click()
  const entry=page.getByRole('dialog',{name:'New entry',exact:true})
  await entry.getByText('Merchant, tags & receipt',{exact:true}).click()
  const picker=entry.locator('input[type=file]')
  await cancelChooser(picker)
  await expect(entry).toBeVisible()
  await expect(draftWarning(page)).toHaveCount(0)
  await entry.getByLabel('Full amount (₹)').fill('450')
  await cancelChooser(picker)
  await expect(entry).toBeVisible()
  await expect(draftWarning(page)).toHaveCount(0)
  await expect(entry.getByLabel('Full amount (₹)')).toHaveValue('450')
  await entry.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(draftWarning(page)).toBeVisible()
})

test('closing the attachment picker leaves the receipt form open',async({page})=>{
  await openSample(page)
  await nav(page,'Activity')
  await page.locator('main .entry-row').filter({hasText:'Farmers’ market'}).first().click()
  const details=page.getByRole('dialog',{name:'Farmers’ market',exact:true})
  await details.getByRole('button',{name:'Add receipt',exact:true}).click()
  const attachment=page.getByRole('dialog',{name:'Attach a receipt'})
  await cancelChooser(attachment.getByLabel('Receipt file'))
  await expect(attachment).toBeVisible()
  await expect(attachment.getByRole('button',{name:'Save',exact:true})).toBeVisible()
  await attachment.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(attachment).toHaveCount(0)
})

test('closing the backup picker does not dismiss restore or clear its draft',async({page})=>{
  await page.goto('./')
  const passphrase='entirely fictional dialog test passphrase'
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  await page.getByLabel('Confirm passphrase',{exact:true}).fill(passphrase)
  await page.getByRole('button',{name:'Create private vault'}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
  await nav(page,'Settings')
  await page.getByRole('button',{name:'Restore',exact:true}).click()
  const restore=page.getByRole('dialog',{name:'Restore encrypted backup'})
  await restore.getByLabel('Backup passphrase').fill(passphrase)
  await cancelChooser(restore.getByLabel('Backup file'))
  await expect(restore).toBeVisible()
  await expect(restore.getByLabel('Backup passphrase')).toHaveValue(passphrase)
  await restore.getByRole('button',{name:'Close dialog'}).click()
  await expect(restore).toHaveCount(0)
})

test('phone-width dialogs and backdrops contain overscroll',async({page})=>{
  await page.setViewportSize({width:390,height:620})
  await openSample(page)
  await nav(page,'Activity')
  await page.locator('main .entry-row').nth(2).click()
  const dialog=page.locator('dialog.detail-modal[open]')
  await expect(dialog).toBeVisible()
  const style=await dialog.evaluate(node=>{
    const backdrop=getComputedStyle(node,'::backdrop')
    return [getComputedStyle(node).overscrollBehavior,backdrop.overflow,backdrop.overscrollBehavior]
  })
  expect(style).toEqual(['contain','hidden','contain'])
})
