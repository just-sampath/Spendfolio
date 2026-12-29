import {expect,test} from '@playwright/test'
import type {Locator,Page} from '@playwright/test'
import {nav} from './navigation'

type WriteGate={
  nextCommand:boolean
  file?:string
  release?:(commit:boolean)=>void
}
declare global { interface Window { editorWriteGate:WriteGate } }
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X/9sAAAAASUVORK5CYII=','base64')
const button=(scope:Page|Locator,name:string)=>scope.getByRole('button',{name,exact:true})
const entryRow=(page:Page,name:string)=>page.locator('.entry-row').filter({has:page.getByText(name,{exact:true})})
const writeError='The fictional file could not be read.'

test.beforeEach(async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await page.addInitScript(()=>{
    const gate:WriteGate={nextCommand:false}
    window.editorWriteGate=gate
    const hold=()=>new Promise<boolean>(resolve=>{gate.release=resolve})
    const read=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=async function(){
      if(this.name===gate.file){
        gate.file=undefined
        if(!await hold())throw new Error('The fictional file could not be read.')
      }
      return read.call(this)
    }
    // Delay only the synthetic command's first asynchronous step; do not
    // substitute either its result or the actual ledger commit.
    const digest=SubtleCrypto.prototype.digest
    SubtleCrypto.prototype.digest=async function(algorithm,data){
      if(gate.nextCommand){
        gate.nextCommand=false
        await hold()
      }
      return digest.call(this,algorithm,data)
    }
  })
  await page.goto('./')
  await button(page,'Explore with sample data').click()
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
})

const waitHeld=(page:Page)=>expect.poll(()=>page.evaluate(()=>!!window.editorWriteGate.release)).toBe(true)
const release=(page:Page,commit=true)=>page.evaluate(commit=>{
  const complete=window.editorWriteGate.release
  window.editorWriteGate.release=undefined
  complete?.(commit)
},commit)
const holdCommand=(page:Page)=>page.evaluate(()=>{window.editorWriteGate.nextCommand=true})
const back=(page:Page)=>page.evaluate(()=>new Promise<void>(resolve=>{
  window.addEventListener('popstate',()=>resolve(),{once:true})
  history.back()
}))
const newEntry=(page:Page)=>button(page,'New entry').filter({visible:true}).first().click()
const discard=(page:Page)=>page.getByRole('alertdialog',{name:'Discard this draft?'})
async function holdReceipt(page:Page,form:Locator,name:string){
  await page.evaluate(name=>{window.editorWriteGate.file=name},name)
  await form.locator('input[name=receipt]').setInputFiles({name,mimeType:'image/png',buffer:png})
}
async function guardPending(page:Page,form:Locator,route:string,step:'form'|'detail'='form'){
  await waitHeld(page)
  await expect(button(form,'Saving…')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(form).toBeVisible()
  await back(page)
  await expect(form).toBeVisible()
  await expect(discard(page)).toHaveCount(0)
  expect(await page.evaluate(()=>history.state)).toEqual({
    spendfolioScreen:route,...(step==='form'?{spendfolioForm:true}:{spendfolioDetail:true}),
  })
  expect(await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))).toBe(true)
}

test('Back does not discard an expense with a pending receipt and the exact purchase posts once',async({page})=>{
  await nav(page,'Activity')
  await newEntry(page)
  const form=page.getByRole('dialog',{name:'New entry',exact:true})
  await form.getByLabel('Description',{exact:true}).fill('Fictional pending purchase')
  await form.getByLabel('Full amount (₹)').fill('17.83')
  await form.getByLabel('Category',{exact:true}).selectOption('food')
  await form.getByLabel('Funding account 1',{exact:true}).selectOption('main')
  await holdReceipt(page,form,'fictional-purchase.png')
  await button(form,'Save ₹17.83').click()
  await guardPending(page,form,'activity')
  await back(page)
  await expect(discard(page)).toHaveCount(0)
  await form.locator('form').dispatchEvent('submit',{bubbles:true,cancelable:true})
  await expect(entryRow(page,'Fictional pending purchase')).toHaveCount(0)
  await release(page)
  await expect(form).toHaveCount(0)
  await expect(entryRow(page,'Fictional pending purchase')).toHaveCount(1)
  await expect(entryRow(page,'Fictional pending purchase')).toContainText('₹17.83')
  await expect.poll(()=>page.evaluate(()=>history.state)).toEqual({spendfolioScreen:'activity'})
  await back(page)
  await expect(page.getByRole('heading',{name:'Today',exact:true})).toBeVisible()
})

test('a failed attachment save releases the guard and retries without duplicating the receipt',async({page})=>{
  await nav(page,'Activity')
  await entryRow(page,'Farmers’ market').first().click()
  const detail=page.getByRole('dialog',{name:'Farmers’ market',exact:true})
  await button(detail,'Add receipt').click()
  const form=page.getByRole('dialog',{name:'Attach a receipt',exact:true})
  await holdReceipt(page,form,'fictional-attach.png')
  await button(form,'Save').click()
  await guardPending(page,form,'activity')
  await release(page,false)
  await expect(form.getByRole('alert')).toHaveText(writeError)
  await expect(button(form,'Save')).toBeEnabled()
  await expect(form.locator('input[name=receipt]')).not.toHaveValue('')
  await button(form,'Save').click()
  await expect(form).toHaveCount(0)
  await entryRow(page,'Farmers’ market').first().click()
  await expect(detail.getByText('fictional-attach.png',{exact:false})).toHaveCount(1)
  await expect(detail.locator('.entry-amount')).toContainText('₹1,245.00')
})

test('pending confirmed reward credit cannot be left by Back or duplicated',async({page})=>{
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
  await form.getByLabel('Actual credited amount (₹)').fill('30')
  await form.getByLabel('Apply to statement (optional)').selectOption('dec-hdfc')
  await form.getByLabel('Amount issuer applied (₹)').fill('30')
  await form.getByLabel('Issuer has posted this credit and deducted the points.').check()
  await holdCommand(page)
  await button(form,'Record credit').click()
  await guardPending(page,form,'cards')
  await form.locator('form').dispatchEvent('submit',{bubbles:true,cancelable:true})
  await release(page)
  await expect(form).toHaveCount(0)
  await expect(bill).toContainText('₹13,960.35')
  await expect(bill).toContainText('₹23,990.35')
})

test('a Detail write closes only its own visit and a later screen restore leaves a new draft alone',async({page})=>{
  await nav(page,'Activity')
  await entryRow(page,'Farmers’ market').first().click()
  const detail=page.getByRole('dialog',{name:'Farmers’ market',exact:true})
  await button(detail,'Delete').click()
  const question=page.getByRole('dialog',{name:'Delete this entry?',exact:true})
  await holdCommand(page)
  await button(question,'Delete entry').click()
  await guardPending(page,question,'activity','detail')
  await expect(detail).toBeVisible()
  await release(page)
  await expect(question).toHaveCount(0)
  await expect(detail).toHaveCount(0)
  await expect(entryRow(page,'Farmers’ market')).toHaveCount(0)
  await page.getByRole('button',{name:/Recently deleted/}).click()
  await holdCommand(page)
  await button(page,'Restore Farmers’ market').click()
  await waitHeld(page)
  await newEntry(page)
  const form=page.getByRole('dialog',{name:'New entry',exact:true})
  await form.getByLabel('Description',{exact:true}).fill('Fictional second draft survives')
  await form.getByLabel('Full amount (₹)').fill('45.67')
  await release(page)
  await expect(page.getByText('Entry restored',{exact:true})).toBeVisible()
  await expect(form.getByLabel('Description',{exact:true})).toHaveValue('Fictional second draft survives')
  await expect(form.getByLabel('Full amount (₹)')).toHaveValue('45.67')
  await expect(entryRow(page,'Farmers’ market')).toHaveCount(1)
  await expect(entryRow(page,'Farmers’ market')).toContainText('₹1,245.00')
  await expect(entryRow(page,'Fictional second draft survives')).toHaveCount(0)
  await back(page)
  await expect(discard(page)).toBeVisible()
  await button(discard(page),'Discard').click()
  await expect(form).toHaveCount(0)
})
