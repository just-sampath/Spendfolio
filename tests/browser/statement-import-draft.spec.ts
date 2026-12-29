import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { nav } from './navigation'

const reader = (page:Page) => page.getByRole('dialog',{name:'Import credit card PDF'})
const preview = (page:Page) => page.getByRole('dialog',{name:'Review statement PDF'})
const warning = (page:Page) => page.getByRole('alertdialog',{name:'Discard this draft?'})
const savedImports = (page:Page) => page.getByRole('button',{name:'Review import',exact:true,includeHidden:true})
const read = (page:Page) => reader(page).getByRole('button',{name:'Read PDF',exact:true}).click()
const keep = (page:Page) => warning(page).getByRole('button',{name:'Keep editing',exact:true}).click()
const discard = (page:Page) => warning(page).getByRole('button',{name:'Discard',exact:true}).click()
const checkedStatement = (page:Page) => preview(page).getByLabel('I checked this is the right card and statement.',{exact:false})
const unloadPrevented = (page:Page) => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload',{cancelable:true})))

async function cards(page:Page){
  await page.goto('./')
  await page.getByRole('button',{name:'Explore with sample data'}).click()
  await nav(page,'Credit cards')
  await expect(page.getByRole('heading',{name:'Statement imports'})).toBeVisible()
}
async function open(page:Page,name?:string){
  await page.getByRole('button',{name:'Import PDF',exact:true}).click()
  if(name) await reader(page).getByLabel('Credit card statement PDF').setInputFiles(fileURLToPath(new URL('../fixtures/statement-pdf/'+name+'.pdf',import.meta.url)))
}

test('closing a finished PDF preview keeps the checked figures until explicitly saved',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await cards(page)
  const bill=page.getByRole('article',{name:'Latest card bill'})
  const before=await bill.innerText()
  await open(page,'native')
  await read(page)
  await expect(preview(page).getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await checkedStatement(page).check()
  await page.keyboard.press('Escape')
  await expect(warning(page)).toBeVisible()
  await expect(warning(page).getByRole('button',{name:'Keep editing',exact:true})).toBeFocused()
  expect(await unloadPrevented(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(warning(page)).toHaveCount(0)
  await expect(checkedStatement(page)).toBeChecked()
  // The screen's browser history must not bypass a statement-owned close guard.
  await page.evaluate(()=>history.back())
  await expect(warning(page)).toBeVisible()
  expect(await page.evaluate(()=>history.state)).toEqual({spendfolioScreen:'cards'})
  await keep(page)
  await expect(checkedStatement(page)).toBeChecked()
  await preview(page).getByRole('button',{name:'Close dialog'}).click()
  await keep(page)
  await expect(checkedStatement(page)).toBeChecked()
  await expect(preview(page).getByRole('cell',{name:'Credit ₹20.00',exact:true})).toBeVisible()
  await expect(savedImports(page)).toHaveCount(0)
  await preview(page).getByRole('button',{name:'Save for review'}).click()
  const review=page.getByRole('dialog',{name:'Saved statement import'})
  await review.getByRole('button',{name:'Done',exact:true}).click()
  await expect(savedImports(page)).toHaveCount(1)
  await expect.poll(()=>bill.innerText()).toBe(before)
  expect(await unloadPrevented(page)).toBe(false)
})

test('a scan can finish while a discard prompt is open, and can then be discarded without a write',async({page})=>{
  test.setTimeout(120_000)
  await page.addInitScript(()=>{
    const original=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function(this:File){
      if(this.name==='scan.pdf'){
        // Hold the real synthetic PDF at the file boundary for a repeatable pending close.
        document.documentElement.dataset.testScanReadHeld='true'
        await new Promise<void>(resolve=>window.addEventListener('test-release-statement-scan',()=>resolve(),{once:true}))
      }
      return original.call(this)
    }
  })
  await cards(page)
  const bill=page.getByRole('article',{name:'Latest card bill'})
  const before=await bill.innerText()
  await open(page,'scan')
  await read(page)
  await expect(reader(page).getByRole('button',{name:'Cancel reading',exact:true})).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-test-scan-read-held','true')
  await page.keyboard.press('Escape')
  await expect(warning(page)).toBeVisible()
  expect(await unloadPrevented(page)).toBe(true)
  await page.evaluate(()=>window.dispatchEvent(new Event('test-release-statement-scan')))
  await expect(page.getByRole('heading',{name:'Review statement PDF',exact:true,includeHidden:true})).toBeAttached({timeout:65_000})
  await keep(page)
  await expect(preview(page).getByText(/1 read as scans/)).toBeVisible()
  await expect(preview(page).getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await preview(page).getByRole('button',{name:'Close dialog'}).click()
  await discard(page)
  await expect(preview(page)).toHaveCount(0)
  await expect(savedImports(page)).toHaveCount(0)
  await expect.poll(()=>bill.innerText()).toBe(before)
  expect(await unloadPrevented(page)).toBe(false)
  await open(page)
  await expect(reader(page)).toBeVisible()
  await expect(reader(page).getByRole('button',{name:'Read PDF',exact:true})).toBeDisabled()
})

test('clean imports close immediately and an unsent PDF password stays only in the open form',async({page})=>{
  await cards(page)
  await open(page)
  expect(await unloadPrevented(page)).toBe(false)
  await reader(page).getByRole('button',{name:'Close',exact:true}).click()
  await expect(reader(page)).toHaveCount(0)
  await expect(warning(page)).toHaveCount(0)
  await open(page,'protected')
  await read(page)
  const password=reader(page).getByLabel('PDF password',{exact:true})
  await password.fill('test PDF passphrase')
  await reader(page).getByRole('button',{name:'Close',exact:true}).click()
  await expect(warning(page)).toBeVisible()
  expect(await unloadPrevented(page)).toBe(true)
  await keep(page)
  await expect(password).toHaveValue('test PDF passphrase')
  await reader(page).getByRole('button',{name:'Open with password',exact:true}).click()
  await expect(preview(page).getByRole('cell',{name:'Charge ₹100.25',exact:true})).toBeVisible()
  await expect(password).toHaveCount(0)
  await preview(page).getByRole('button',{name:'Close dialog'}).click()
  await discard(page)
  await expect(savedImports(page)).toHaveCount(0)
  await expect(preview(page)).toHaveCount(0)
  expect(await unloadPrevented(page)).toBe(false)
  await open(page,'protected')
  await read(page)
  await expect(password).toHaveValue('')
})
