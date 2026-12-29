import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { installV1RepaymentVault, v1RepaymentVault } from '../support/v1-repayment-vault'
import { hdfcFixture } from '../support/hdfc-fixture'
import { nav } from './navigation'

const after='Fictional After-close',closing='Fictional Closing-day'
const button=(scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})
const dialog=(page:Page,name:string)=>page.getByRole('dialog',{name,exact:true})
const latest=(page:Page)=>page.getByRole('article',{name:'Latest card bill'})
const metric=(scope:Locator,name:string)=>scope.getByText(name,{exact:true}).locator('..')
async function unlock(page:Page,phrase:string) {
  await page.getByLabel('Vault passphrase',{exact:true}).fill(phrase)
  await button(page,'Unlock vault').click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}
async function bills(page:Page){
  await nav(page,'Credit cards')
  for(const name of [after,closing]){
    await button(page,name).click()
    await expect(latest(page)).toContainText('₹500.00 paid · ₹0.00 issuer credit of ₹1,000.00')
    await expect(latest(page).getByText('₹500.00',{exact:true}).first()).toBeVisible()
    const current=page.getByRole('region',{name:'Current card position'})
    await expect(metric(current,'Minimum left')).toContainText('₹50.00')
    await expect(metric(current,'Posted card payable')).toContainText('₹500.00')
    await expect(page.locator('.statement-list:not(.import-staged-list)')).toContainText('Recorded on close: ₹1,000.00')
    await expect(page.locator('.statement-list:not(.import-staged-list)')).toContainText('Ledger total matches')
  }
}
async function witness(page:Page){
  return page.evaluate(async()=>{
    const open=indexedDB.open('spendfolio-money-book')
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)})
    try{
      const tx=db.transaction(['meta','entries','operations'])
      const result=<T,>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
      const [active,entries,operations]=await Promise.all([result(tx.objectStore('meta').get('active')),
        result(tx.objectStore('entries').getAll()),result(tx.objectStore('operations').getAll())])
      const digestRows=async(rows:{pk:string;data:ArrayBuffer}[])=>{
        const bytes=new TextEncoder().encode(JSON.stringify(rows.map(r=>[r.pk,btoa(String.fromCharCode(...new Uint8Array(r.data)))])))
        return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))]
      }
      return {v:db.version,g:active.generation,rev:active.revision,repaymentProjection:active.repaymentProjection,
        entries:await digestRows(entries),operations:await digestRows(operations)}
    }finally{db.close()}
  })
}
test('existing V1 bill projections repair on offline unlock, not on a restore, throughout Cards, Review and Analytics',async({page,context},testInfo)=>{
  test.setTimeout(135_000)
  await page.setViewportSize({width:1280,height:850})
  const fixture=await v1RepaymentVault()
  await page.route('**/test-install-v1',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Fictional V1 test fixture</title>'}))
  await page.goto('./test-install-v1')
  await page.evaluate(installV1RepaymentVault,fixture)
  const before=await witness(page)
  expect(before.v).toBe(2)
  expect(before.repaymentProjection).toBeUndefined()
  await page.goto('./')
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller))
  await context.setOffline(true)
  await unlock(page,fixture.phrase)
  const repaired=await witness(page)
  expect(repaired).toEqual({...before,v:3,repaymentProjection:1})
  await bills(page)

  await button(page,'Card analytics').click()
  for(const [name,month] of [[after,'2026-12'],[closing,'2026-11']]){
    await page.getByLabel('Cards',{exact:true}).selectOption({label:name})
    await page.getByLabel('Select month',{exact:true}).fill(month)
    await page.getByLabel('Select month',{exact:true}).press('Tab')
    const card=page.getByRole('article',{name,exact:true})
    await expect(card.getByRole('group',{name:'Paid',exact:true})).toContainText('₹500.00')
    await expect(card.getByRole('group',{name:'Left to pay',exact:true})).toContainText('₹500.00')
    await expect(metric(card,'Minimum left to pay')).toContainText('₹50.00')
    await expect(page.getByRole('group',{name:'Card payments',exact:true})).toContainText('₹500.00')
  }
  await page.reload();await unlock(page,fixture.phrase)
  expect(await witness(page)).toEqual(repaired)

  // Review the original issuer total without creating a second copy of the
  // existing bill. The closing-day repayment is after the printed balance.
  await nav(page,'Credit cards');await button(page,closing).click()
  const file=hdfcFixture('fictional-v1-november','01/11/2026','30/11/2026','14/12/2026',
    [['05/11/2026 12:00','FICTIONAL OFFICE SUPPLIES','INR 1,000.00 DR']],'1,000.00','1,000.00','0.00',{minimum:'550.00'})
  await button(page,'Import PDF').click()
  await page.getByLabel('Credit card statement PDF').setInputFiles(file)
  await button(page,'Read PDF').click()
  const preview=dialog(page,'Review statement PDF')
  await expect(preview.getByRole('cell',{name:'Charge ₹1,000.00'})).toBeVisible()
  await preview.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
  await button(preview,'Save for review').click()
  const review=dialog(page,'Saved statement import')
  await expect(review.getByRole('heading',{name:'Review transactions'})).toBeVisible()
  await button(review,'Review billing dates').click()
  await review.getByLabel('I checked the card and these billing dates',{exact:false}).check()
  await button(review,'Confirm cycle').click()
  // Click directly after confirmation, as someone using the keyboard or
  // touch can. The row action is locked until the committed revision is ready.
  const comparison=review.locator('.validate-comparison').filter({hasText:'FICTIONAL OFFICE SUPPLIES'})
  await expect(comparison.getByText('Matched',{exact:true})).toBeVisible()
  await comparison.getByRole('button',{name:/^Review row 1:.*FICTIONAL OFFICE SUPPLIES/}).click()
  await expect(review.getByText('Billing cycle confirmed',{exact:true})).toBeVisible()
  await review.getByRole('radio',{name:/FICTIONAL OFFICE SUPPLIES/}).check()
  await review.getByLabel('I checked that this ledger movement',{exact:false}).check()
  await button(review,'Link selected movement').click()
  await review.getByLabel('Attach this existing bill without changing its amounts or payments.').check()
  await button(review,'Attach existing bill').click()
  await expect(review.getByText('Reconciled',{exact:true})).toBeVisible()
  await expect(metric(review,'Payments counted on this bill')).toContainText('₹500.00')
  await expect(metric(review,'Left to pay')).toContainText('₹500.00')
  await button(review,'Done').click()
  expect((await witness(page)).entries).toEqual(repaired.entries)

  await nav(page,'Vault')
  const [archive]=await Promise.all([page.waitForEvent('download'),button(page,'Export encrypted backup').click()])
  const saved=testInfo.outputPath('fictional-v1-upgraded.spendfolio')
  await archive.saveAs(saved)
  await button(page,'Restore').click()
  const restore=dialog(page,'Restore encrypted backup')
  await restore.getByLabel('Backup file').setInputFiles(saved)
  await restore.getByLabel('Backup passphrase').fill(fixture.phrase)
  await restore.getByLabel('Replace the current vault after verification').check()
  await button(restore,'Verify & restore').click()
  await expect(restore).toHaveCount(0)
  await page.reload();await unlock(page,fixture.phrase);await bills(page)
  await button(page,'Review import').click()
  await expect(review.getByText('Reconciled',{exact:true})).toBeVisible()
  await expect(metric(review,'Left to pay')).toContainText('₹500.00')
})
