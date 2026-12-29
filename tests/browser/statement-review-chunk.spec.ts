import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { nav } from './navigation'

test.use({serviceWorkers:'block'})

const syntheticPdf=fileURLToPath(new URL('../fixtures/statement-pdf/reconciliation.pdf',import.meta.url))
const passphrase='fictional statement download test vault passphrase'
const cardName='Fictional recovery card'
const review=(page:Page)=>page.getByRole('dialog',{name:'Saved statement import'})

async function unlock(page:Page,create=false){
  await page.getByLabel('Vault passphrase',{exact:true}).fill(passphrase)
  if(create)await page.getByLabel('Confirm passphrase').fill(passphrase)
  await page.getByRole('button',{name:create?'Create private vault':'Unlock vault',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
}

// Read only the synthetic vault's public revision metadata, never its contents.
async function revision(page:Page){
  return page.evaluate(()=>new Promise<number>((resolve,reject)=>{
    const request=indexedDB.open('spendfolio-money-book')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const database=request.result
      const state=database.transaction('meta','readonly').objectStore('meta').get('active')
      state.onerror=()=>{database.close();reject(state.error)}
      state.onsuccess=()=>{
        database.close()
        if(typeof state.result?.revision==='number')resolve(state.result.revision)
        else reject(new Error('Missing synthetic vault revision'))
      }
    }
  }))
}

async function openAnalyticsReview(page:Page){
  await nav(page,'Card analytics')
  await page.getByLabel('Select month',{exact:true}).fill('2026-11')
  await page.getByText('Staged source',{exact:true}).click()
  await page.getByRole('button',{name:'Open statement review',exact:true}).click()
}

for(const entryPoint of ['PDF import','Card analytics'] as const){
  test(entryPoint+' reloads after a failed statement review download without changing the saved evidence or ledger',async({page})=>{
    let blocked=0,documents=0
    let blockChunk=entryPoint==='PDF import'
    page.on('request',request=>{if(request.resourceType()==='document')documents++})
    await page.route(/\/assets\/statement-reconciliation-[\w-]+\.js$/,async route=>{
      if(blockChunk){blocked++;await route.abort('failed')}
      else await route.continue()
    })
    await page.setViewportSize(entryPoint==='PDF import'?{width:390,height:820}:{width:1440,height:900})
    await page.clock.setFixedTime(new Date('2026-12-22T12:00:00+05:30'))
    await page.goto('./')
    await unlock(page,true)
    await nav(page,'Credit cards')
    await page.getByRole('button',{name:'New card',exact:true}).click()
    const account=page.getByRole('dialog',{name:'Account'})
    await account.getByLabel('Name',{exact:true}).fill(cardName)
    await account.getByLabel('Account type').selectOption('card')
    await account.getByLabel('Opening balance (₹)').fill('-234.50')
    await account.getByLabel('Opening balance date').fill('2026-10-31')
    await account.getByLabel('Time',{exact:true}).fill('12:00')
    await account.getByLabel('Credit limit (₹)').fill('25000')
    await account.getByRole('button',{name:'Save',exact:true}).click()
    await expect(account).toHaveCount(0)
    const position=page.getByRole('region',{name:'Current card position'})
    await expect(position).toContainText('₹234.50')
    const beforeStaging=await revision(page)
    await page.getByRole('button',{name:'Import PDF',exact:true}).click()
    await page.getByLabel('Credit card statement PDF').setInputFiles(syntheticPdf)
    await page.getByRole('button',{name:'Read PDF',exact:true}).click()
    const preview=page.getByRole('dialog',{name:'Review statement PDF'})
    await preview.getByLabel('I checked this is the right card and statement.',{exact:false}).check()
    await preview.getByRole('button',{name:'Save for review',exact:true}).click()
    if(entryPoint==='Card analytics'){
      // Stage once, then start from a fresh page so the review module isn't cached.
      await expect(review(page).getByRole('heading',{name:'Confirm billing dates'})).toBeVisible()
      await review(page).getByRole('button',{name:'Done',exact:true}).click()
      await page.reload()
      await unlock(page)
      blockChunk=true
      await openAnalyticsReview(page)
    }
    const failure=page.getByRole('region',{name:'This screen couldn’t open',exact:true})
    await expect(failure).toBeVisible()
    expect(blocked).toBeGreaterThan(0)
    await expect(failure).toContainText('Trying again reloads the app. Unsaved text will be lost.')
    await expect(page.getByRole('navigation',{name:entryPoint==='PDF import'?'Quick navigation':'Main navigation'})).toBeVisible()
    const failedRevision=await revision(page)
    expect(failedRevision).toBe(beforeStaging+1) // only the original non-posting evidence command
    const previousDocuments=documents

    blockChunk=false
    await failure.getByRole('button',{name:'Try again',exact:true}).click()
    await unlock(page)
    expect(documents).toBe(previousDocuments+1)
    await nav(page,'Credit cards')
    await expect(position).toContainText('₹234.50')
    const saved=page.getByRole('button',{name:'Review import',exact:true})
    await expect(saved).toHaveCount(1)
    if(entryPoint==='Card analytics')await openAnalyticsReview(page)
    else await saved.click()
    await expect(review(page).getByRole('heading',{name:'Confirm billing dates'})).toBeVisible()
    await expect(review(page).locator('.review-meters > div').filter({hasText:'Printed total due'}).locator('dd')).toHaveText('₹645.37')
    expect(await revision(page)).toBe(failedRevision)
  })
}
